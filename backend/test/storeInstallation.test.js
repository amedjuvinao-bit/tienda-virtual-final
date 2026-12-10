'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseInstallationArguments, validateInstallationTarget } = require('../services/installation/config');
const { buildFreshStoreSettings, buildTechnicalGeography } = require('../services/installation/defaults');
const { buildDefaultSettings } = require('../services/siteSettingsDocumentService');
const { assertStoreInstallationReady } = require('../services/installation/startupGuard');
const { ensureCatalogPages } = require('../services/pages/catalogPages');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { installationModels } = require('../services/installation/modelRegistry');

const identity = { storeId: 'tienda-nueva', databaseName: 'tienda_nueva' };
const uri = 'mongodb://127.0.0.1:27017/tienda_nueva';

test('el registro del instalador incluye todos los modelos sin abrir una conexión', () => {
  const models = installationModels(mongoose);
  const directory = path.resolve(__dirname, '../models');
  const expected = fs.readdirSync(directory)
    .filter(name => /^[A-Z].*\.js$/.test(name))
    .map(filename => require(path.join(directory, filename)));
  for (const model of expected) assert(models.includes(model), model.modelName);
  assert.equal(models.length, new Set(models.map(model => model.modelName)).size);
  assert.equal(mongoose.connection.readyState, 0);
});

test('el comando consulta por defecto y exige un destino explícito', () => {
  assert.equal(parseInstallationArguments(['--store=tienda-nueva', '--database=tienda_nueva']).mode, 'plan');
  assert.equal(parseInstallationArguments(['--apply'], { STORE_INSTANCE_ID: identity.storeId, STORE_DATABASE_NAME: identity.databaseName }).mode, 'apply');
  for (const args of [[], ['--apply', '--verify'], ['--delete'], ['--store=x'], ['--apply=true'], ['--database=one', '--database=two']]) {
    assert.throws(() => parseInstallationArguments(args));
  }
});

test('rechaza bases implícitas, administrativas y conexiones contradictorias', () => {
  assert.deepEqual(validateInstallationTarget({ ...identity, mongoUri: uri, environment: { MONGO_URI: uri } }), identity);
  for (const mongoUri of ['mongodb://localhost:27017', 'mongodb://localhost:27017/otra', 'mongodb://localhost:27017/?authSource=tienda_nueva']) {
    assert.throws(() => validateInstallationTarget({ ...identity, mongoUri }), { code: 'DATABASE_MISMATCH' });
  }
  assert.throws(() => validateInstallationTarget({ ...identity, mongoUri: uri, environment: { MONGODB_URI: uri + '_otra' } }), { code: 'AMBIGUOUS_DATABASE' });
  assert.throws(() => validateInstallationTarget({ storeId: identity.storeId, databaseName: 'admin', mongoUri: 'mongodb://localhost/admin' }), { code: 'INVALID_DATABASE' });
});

test('los datos iniciales están vacíos y sus cambios no modifican los valores heredados', () => {
  const legacy = buildDefaultSettings();
  const clean = buildFreshStoreSettings();
  assert.equal(clean.store.name, '');
  assert.deepEqual(clean.menus, { header: [], footer: [], social: [] });
  assert.equal(clean.theme.contentProfile, 'clean');
  assert(clean.theme.sections.every(section => !section.enabled && !section.config.products.length && !section.config.posts.length && !section.config.slides.length));
  assert.equal(clean.theme.footer.enabled, false);
  assert.equal(clean.theme.global.payments.active, false);
  assert.equal(clean.billing.dian.enabled, false);
  assert(!/rosa.?boutique|rosaboutique|LOGO1|SeccionCategoria|SeccionComplementos/i.test(JSON.stringify(clean)));
  assert.deepEqual(buildDefaultSettings(), legacy);
  assert.equal(legacy.theme.contentProfile, undefined);
  const SiteSettings = require('../models/SiteSettings');
  assert.equal(new SiteSettings(clean).toObject().theme.contentProfile, 'clean');
});

test('el catálogo técnico contiene geografía sin categorías comerciales', () => {
  const geo = buildTechnicalGeography();
  assert(geo.countries.some(item => item.code === 'CO'));
  assert(geo.regions.length >= 32);
  assert(geo.cities.length > 1000);
  assert.equal(new Set(geo.cities.map(item => `${item.countryCode}|${item.regionCode}|${item.code}`)).size, geo.cities.length);
});

test('una tienda limpia no crea páginas comerciales al consultar catálogos', async () => {
  await ensureCatalogPages({ findOne: () => assert.fail('No debe crear páginas del negocio anterior') }, { contentProfile: 'clean' });
});

test('el arranque heredado conserva su comportamiento sin consultar la instalación', async () => {
  await assertStoreInstallationReady({ db: { collection: () => assert.fail('No debe tocar la tienda existente') } }, {});
});

test('el arranque de una tienda nueva requiere instalación finalizada y coincidente', async () => {
  const environment = { STORE_INSTANCE_MODE: 'fresh', STORE_INSTANCE_ID: identity.storeId, STORE_DATABASE_NAME: identity.databaseName };
  const connection = record => ({ name: identity.databaseName, db: { collection: () => ({ findOne: async () => record }) } });
  for (const record of [null, { status: 'running' }, { ...identity, status: 'completed', version: 2 }]) {
    await assert.rejects(assertStoreInstallationReady(connection(record), environment), { code: 'INSTALLATION_REQUIRED' });
  }
  await assertStoreInstallationReady(connection({ ...identity, status: 'completed', version: 1 }), environment);
  await assert.rejects(assertStoreInstallationReady({ name: 'otra' }, environment), { code: 'DATABASE_MISMATCH' });
  await assert.rejects(assertStoreInstallationReady({}, { ...environment, ALLOW_LEGACY_ADMIN_AUTH: 'true' }), { code: 'LEGACY_AUTH_NOT_ALLOWED' });
  await assert.rejects(assertStoreInstallationReady({}, { ...environment, BACKUP_DB_NAME: 'otra_base' }), { code: 'BACKUP_DATABASE_MISMATCH' });
});
