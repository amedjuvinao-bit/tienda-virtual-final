'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const mongoose = require('mongoose');
const { installationModels, missingInstallationIndexes } = require('../services/installation/modelRegistry');
const { installStore } = require('../services/installation/installStore');
const { assertStoreInstallationReady, INSTALLATION_COLLECTION } = require('../services/installation/startupGuard');
const { getStoreSetup, saveStoreSetup } = require('../services/storeSetupService');

const testUri = process.env.STORE_INSTALLATION_TEST_MONGO_URI;

test('instalación independiente sobre MongoDB desechable', { skip: !testUri, timeout: 240000 }, async t => {
  // Destructive cleanup is confined to generated databases on a local test server.
  assert.match(testUri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/store_installation_test_[a-zA-Z0-9_]+(?:\?|$)/);
  const match = /^(mongodb:\/\/[^/]+)\/([^?]+)(\?.*)?$/.exec(testUri);
  const prefix = `${match[2]}_${process.pid}`;
  const environment = { ADMIN_OWNER_USERNAME: 'nuevo-owner', ADMIN_OWNER_EMAIL: 'owner@tienda.example', ADMIN_OWNER_PASSWORD: 'Inicial-Test-123!' };
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  const models = installationModels(mongoose);
  const get = name => models.find(model => model.modelName === name);
  let currentUri;
  async function inDatabase(suffix, callback) {
    const databaseName = `${prefix}_${suffix}`;
    currentUri = `${match[1]}/${databaseName}${match[3] || ''}`;
    await mongoose.connect(currentUri, { autoIndex: false, autoCreate: false });
    const options = { connection: mongoose.connection, models, storeId: 'tienda-nueva', databaseName, mode: 'apply', environment };
    try { await callback(options); }
    finally { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
  }
  async function snapshot() {
    const collections = await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray();
    const data = {};
    for (const { name } of collections.sort((a, b) => a.name.localeCompare(b.name))) {
      data[name] = await mongoose.connection.db.collection(name).find().sort({ _id: 1 }).toArray();
    }
    return JSON.stringify(data);
  }

  await t.test('consulta vacía sin escrituras, instalación completa e índices físicos', () => inDatabase('clean', async options => {
    const plan = await installStore({ ...options, mode: 'plan' });
    assert.equal(plan.status, 'empty');
    assert.deepEqual(await mongoose.connection.db.listCollections().toArray(), []);
    const result = await installStore(options);
    assert.equal(result.ready, true);
    assert.deepEqual(await missingInstallationIndexes(models), []);
    const owner = await get('AdminUser').findOne().select('+passwordHash');
    assert.equal(owner.mustChangePassword, true);
    assert.equal(owner.emailVerified, false);
    assert.notEqual(owner.passwordHash, environment.ADMIN_OWNER_PASSWORD);
    assert.equal(await owner.comparePassword(environment.ADMIN_OWNER_PASSWORD), true);
    assert.equal((await get('Branch').findOne()).settings.allowElectronicInvoice, false);
    const allowed = new Set(['AdminRole', 'AdminUser', 'Branch', 'SiteSettings', 'Country', 'Region', 'City']);
    for (const model of models) if (!allowed.has(model.modelName)) assert.equal(await model.countDocuments(), 0, model.modelName);
    assert.equal(await get('AdminUser').countDocuments(), 1);
    assert.equal(await get('Branch').countDocuments(), 1);
    // MongoDB rejects $ne in partial indexes. The corrected definitions must
    // allow empty optional values and still enforce real slug/barcode identity.
    const products = get('Product').collection;
    await products.insertMany([{ slug: '', barcode: '' }, { slug: '', barcode: '' }]);
    await products.insertOne({ slug: 'producto-real', barcode: 'CODIGO-REAL' });
    await assert.rejects(products.insertOne({ slug: 'producto-real', barcode: 'OTRO-CODIGO' }), error => error.code === 11000);
    await assert.rejects(products.insertOne({ slug: 'otro-producto', barcode: 'CODIGO-REAL' }), error => error.code === 11000);
    await products.deleteMany({});
    const taxonomies = get('ProductTaxonomy').collection;
    await taxonomies.insertMany([{ kind: 'category', slug: '', archivedAt: null }, { kind: 'category', slug: '', archivedAt: null }]);
    await taxonomies.insertOne({ kind: 'category', slug: 'categoria-real', archivedAt: null });
    await assert.rejects(taxonomies.insertOne({ kind: 'category', slug: 'categoria-real', archivedAt: null }), error => error.code === 11000);
    await taxonomies.deleteMany({});
    await assert.rejects(get('Branch').create({ name: 'Otra sede', code: 'OTRA', isMain: true }), error => error.code === 11000);
    await assertStoreInstallationReady(mongoose.connection, { STORE_INSTANCE_MODE: 'fresh', STORE_INSTANCE_ID: options.storeId, STORE_DATABASE_NAME: options.databaseName });

    // Editing the new store and repeating the installer must preserve every byte.
    await get('SiteSettings').updateOne({}, { $set: { 'store.name': 'Mi tienda', 'theme.colors.primary': '#123456' } });
    owner.active = false;
    owner.status = 'inactive';
    await owner.setPassword('Nueva-Clave-987!', { mustChangePassword: false });
    await owner.save();
    const before = await snapshot();
    assert.equal((await installStore({ ...options, environment: {} })).ready, true);
    assert.equal(await snapshot(), before);

    const childEnvironment = { ...process.env, MONGO_URI: currentUri, MONGODB_URI: '', MONGO_URL: '', DATABASE_URL: '', MONGODB_ATLAS_URI: '' };
    const cli = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/installStore.js'), `--store=${options.storeId}`, `--database=${options.databaseName}`, '--verify'], { env: childEnvironment, encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(JSON.parse(cli.stdout).ready, true);
    assert(!cli.stdout.includes(environment.ADMIN_OWNER_EMAIL));
    assert(!cli.stdout.includes(environment.ADMIN_OWNER_PASSWORD));

    // Public page reads must not silently create the previous store's business pages.
    const router = require('../routes/pages');
    const route = router.stack.find(layer => layer.route?.path === '/' && layer.route.methods.get);
    let pages;
    await route.route.stack[0].handle({}, { json: data => { pages = data; }, status: () => ({ json: error => assert.fail(JSON.stringify(error)) }) });
    assert(pages.some(page => page.slug === 'checkout'));
    assert(!pages.some(page => ['vestidos', 'jeans', 'bautizos', 'nosotros', 'contacto'].includes(page.slug)));
  }));

  await t.test('rechaza datos existentes en cualquier colección sin modificarlos', () => inDatabase('occupied', async options => {
    await mongoose.connection.db.collection('archivo_heredado').insertOne({ dato: 'conservar' });
    const before = await snapshot();
    await assert.rejects(installStore(options), { code: 'DATABASE_NOT_EMPTY' });
    assert.equal(await snapshot(), before);
  }));

  await t.test('dos instalaciones simultáneas crean un solo propietario', () => inDatabase('race', async options => {
    const results = await Promise.allSettled([installStore(options), installStore(options)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.code, 'INSTALLATION_LOCKED');
    assert.equal(await get('AdminUser').countDocuments(), 1);
  }));

  await t.test('un fallo revierte los datos y permite repetir sin duplicados', () => inDatabase('retry', async options => {
    const original = get('City').insertMany;
    get('City').insertMany = async () => { throw new Error('Fallo simulado de escritura'); };
    try { await assert.rejects(installStore(options), /Fallo simulado/); }
    finally { get('City').insertMany = original; }
    for (const model of models) assert.equal(await model.countDocuments(), 0, model.modelName);
    assert.equal((await mongoose.connection.db.collection(INSTALLATION_COLLECTION).findOne()).status, 'failed');
    assert.equal((await installStore(options)).ready, true);
    assert.equal(await get('AdminUser').countDocuments(), 1);
  }));

  await t.test('el asistente conserva datos, consulta sin escrituras y protege avance concurrente', () => inDatabase('setup', async options => {
    await installStore(options);
    const before = await snapshot();
    const initial = await getStoreSetup();
    assert.equal(initial.completed, 0);
    assert.equal(initial.storefrontStatus, 'preparing');
    assert.equal(await snapshot(), before);
    const original = await get('SiteSettings').findOne().lean();
    await saveStoreSetup({ currentStep: 'apariencia', revision: 0 });
    assert.equal((await getStoreSetup()).currentStep, 'apariencia');
    assert.equal((await get('SiteSettings').findOne().lean()).storeSetup, undefined);
    const results = await Promise.allSettled([
      saveStoreSetup({ currentStep: 'catalogo', revision: 1 }),
      saveStoreSetup({ currentStep: 'correo', revision: 1 }),
    ]);
    assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(results.find(item => item.status === 'rejected').reason.status, 409);
    const progress = await getStoreSetup();
    assert.equal(progress.revision, 2);
    assert.equal(progress.completed, 0);
    const latest = await get('SiteSettings').findOne().lean();
    assert.deepEqual(latest, original);
    const afterProgress = await snapshot();
    assert.equal((await installStore({ ...options, environment: {} })).ready, true);
    assert.equal(await snapshot(), afterProgress);
    const category = new mongoose.Types.ObjectId();
    await get('ProductTaxonomy').collection.insertOne({ _id: category, kind: 'category', name: 'Prueba', slug: 'prueba', active: true, archivedAt: null });
    await get('Product').collection.insertOne({ title: 'Producto de prueba', active: true, visible: false, archivedAt: null, categoryRefs: [category] });
    assert.equal((await getStoreSetup()).steps.find(item => item.id === 'catalogo').status, 'pending');
    await get('Product').collection.updateOne({}, { $set: { visible: true } });
    assert.equal((await getStoreSetup()).steps.find(item => item.id === 'catalogo').status, 'complete');
    await get('ProductTaxonomy').collection.updateOne({}, { $set: { active: false } });
    assert.equal((await getStoreSetup()).steps.find(item => item.id === 'catalogo').status, 'pending');
  }));

  await t.test('otra tienda o una base distinta no pueden reutilizar la instalación', () => inDatabase('identity', async options => {
    await installStore(options);
    const before = await snapshot();
    await assert.rejects(installStore({ ...options, storeId: 'otra-tienda' }), { code: 'DIFFERENT_INSTALLATION' });
    await assert.rejects(installStore({ ...options, databaseName: 'otra_base' }), { code: 'DATABASE_MISMATCH' });
    assert.equal(await snapshot(), before);
  }));
});
