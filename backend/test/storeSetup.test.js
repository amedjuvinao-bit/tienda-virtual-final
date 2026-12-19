'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildFreshStoreSettings } = require('../services/installation/defaults');
const { buildSetupResponse, getStoreSetup, saveStoreSetup, validateProgress, openStore } = require('../services/storeSetupService');
const { configurationFingerprint } = require('../services/mailSettingsService');
const { buildPublicSiteSettings, buildAdminSiteSettings } = require('../lib/siteSettingsSecurity');
const gate = require('../middleware/storePreparationGate');
const SiteSettings = require('../models/SiteSettings');
const requirePermission = require('../middleware/requirePermission');
const { findAdminRoutePermission } = require('../security/adminRoutePermissionMap');

function configured() {
  const settings = buildFreshStoreSettings();
  settings.store = { name: 'Mi tienda', email: 'tienda@example.com', phone: '+573001234567', address: 'Calle 10 # 20-30', city: 'Santa Marta', cityCode: '47001', department: 'Magdalena', departmentCode: '47', country: 'CO', timezone: 'America/Bogota', locale: 'es-CO' };
  settings.appearanceRevision = 1;
  settings.shippingRatesRevision = 1;
  settings.theme.global.envios = { active: true, mode: 'fixed', fixedPrice: 10000 };
  settings.theme.global.payments = { active: true, provider: 'manual', credentials: { manual: { accountHolder: 'Mi tienda', bankName: 'Banco', accountNumber: 'PRIVATE-ACCOUNT', paymentInstructions: 'Instrucciones' } } };
  const mail = { enabled: true, fromEmail: 'tienda@example.com', smtpHost: 'smtp.example.com', smtpPort: 465, smtpUser: 'usuario-privado', hasSmtpPassword: true, lastTestStatus: 'success' };
  mail.lastTestFingerprint = configurationFingerprint(mail);
  return { settings, mail };
}
const chain = value => ({ select() { return this; }, session() { return this; }, async lean() { return value; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });

test('la instalación vacía tiene seis pasos pendientes y no modifica configuraciones', () => {
  const settings = buildFreshStoreSettings();
  const before = JSON.stringify(settings);
  const result = buildSetupResponse(settings, null);
  assert.equal(result.completed, 0);
  assert.equal(result.total, 6);
  assert.equal(result.storefrontStatus, 'preparing');
  assert(result.steps.every(item => item.status === 'pending'));
  assert.equal(JSON.stringify(settings), before);
});

test('completar configuración conserva preparación y solo devuelve comprobaciones seguras', () => {
  const { settings, mail } = configured();
  const result = buildSetupResponse(settings, mail, { categories: 1, products: 1 });
  assert.equal(result.completed, 6);
  assert.equal(result.configurationComplete, true);
  assert.equal(result.storefrontStatus, 'preparing');
  assert(!/PRIVATE-ACCOUNT|usuario-privado|smtp.example.com|tienda@example.com|credentials|lastTestFingerprint/.test(JSON.stringify(result)));
  settings.theme.global.payments.mode = 'sandbox';
  settings.theme.global.payments.provider = 'wompi';
  settings.theme.global.payments.credentials.wompi = { publicKey: 'pub_test', privateKey: 'secret', integrityKey: 'secret' };
  const sandbox = buildSetupResponse(settings, mail, { categories: 1, products: 1 });
  assert.equal(sandbox.steps.find(item => item.id === 'pagos').status, 'testing');
  assert.equal(sandbox.completed, 5);
  assert.equal(sandbox.configurationComplete, false);
});

test('cambiar correo o quitar productos invalida el paso previamente completo', () => {
  const { settings, mail } = configured();
  mail.smtpHost = 'otro.example.com';
  const result = buildSetupResponse(settings, mail, { products: 0, categories: 1 });
  assert.equal(result.steps.find(item => item.id === 'correo').status, 'pending');
  assert.equal(result.steps.find(item => item.id === 'catalogo').status, 'pending');
});

test('la tienda existente no consulta otros modelos ni recibe el nuevo estado', async () => {
  const fail = () => assert.fail('No debe consultar ni escribir en la tienda heredada');
  const result = await getStoreSetup({ Settings: { findOne: () => chain({ store: { name: 'Tienda existente' } }) }, Mail: { findOne: fail }, Taxonomy: { find: fail }, Products: { countDocuments: fail } });
  assert.deepEqual(result, { ok: true, enabled: false });
  assert.equal(buildPublicSiteSettings({ store: { name: 'Existente' } }).storefrontStatus, undefined);
});

test('consulta únicamente categorías activas y productos públicos sin crear documentos', async () => {
  const { settings, mail } = configured();
  const result = await getStoreSetup({
    Settings: { findOne: () => chain(settings) }, Mail: { findOne: () => chain(mail) },
    Taxonomy: { find: filter => { assert.deepEqual(filter, { kind: 'category', active: true, archivedAt: null }); return chain([{ _id: 'categoria' }]); } },
    Products: { countDocuments: async filter => { assert.deepEqual(filter, { categoryRefs: { $in: ['categoria'] }, active: true, visible: { $ne: false }, archivedAt: null }); return 1; } },
  });
  assert.equal(result.configurationComplete, true);
});

test('el avance exige revisión y rechaza operadores, estado de apertura y datos del negocio', () => {
  for (const input of [null, [], {}, { currentStep: 'otro', revision: 0 }, { currentStep: 'empresa', revision: '0' }, { currentStep: 'empresa', revision: -1 }, { currentStep: 'empresa', revision: 0, status: 'open' }, { currentStep: { $ne: null }, revision: 0 }, { currentStep: 'empresa', revision: 0, store: {} }]) {
    assert.throws(() => validateProgress(input));
  }
  assert.deepEqual(validateProgress({ currentStep: 'catalogo', revision: 2 }), { currentStep: 'catalogo', revision: 2 });
});

test('guarda únicamente navegación y detecta un avance concurrente', async () => {
  let writes = 0;
  const Settings = { findOneAndUpdate(filter, update, options) {
    assert.equal(filter['theme.contentProfile'], 'clean');
    assert.equal(options.upsert, undefined);
    assert.equal(options.timestamps, false);
    assert.deepEqual(update, { $set: { 'storeSetup.currentStep': 'catalogo' }, $inc: { 'storeSetup.revision': 1 } });
    assert(filter.$or);
    return chain(writes++ === 0 ? { storeSetup: { currentStep: 'catalogo', revision: 1 } } : null);
  } };
  assert.deepEqual(await saveStoreSetup({ currentStep: 'catalogo', revision: 0 }, { Settings }), { ok: true, currentStep: 'catalogo', revision: 1 });
  await assert.rejects(saveStoreSetup({ currentStep: 'catalogo', revision: 0 }, { Settings }), { status: 409 });
});

test('el progreso privado nunca se incluye en respuestas de configuración', () => {
  const settings = { ...buildFreshStoreSettings(), storeSetup: { currentStep: 'correo', revision: 4 } };
  assert.equal(buildAdminSiteSettings(settings).storeSetup, undefined);
  const result = buildPublicSiteSettings(settings);
  assert.equal(result.storeSetup, undefined);
  assert.equal(result.storefrontStatus, 'preparing');
});

test('la preparación bloquea órdenes y pagos directos; permite administración, webhooks y lecturas', async () => {
  const previous = process.env.STORE_INSTANCE_MODE;
  const original = SiteSettings.findOne;
  SiteSettings.findOne = () => chain(buildFreshStoreSettings());
  try {
    process.env.STORE_INSTANCE_MODE = 'fresh';
    for (const path of ['/api/orders', '/api/orders/', '/api/payments/wompi/checkout-data', '/api/payments/payu/checkout-data']) {
      const res = { set() {}, status(code) { assert.equal(code, 503); return this; }, json(body) { assert.equal(body.error, 'STORE_PREPARING'); } };
      await gate({ method: 'POST', path }, res, () => assert.fail('No debe iniciar compras'));
    }
    for (const path of ['/api/admin/store-setup', '/api/products', '/api/payments/wompi/webhook', '/api/payments/admin/wompi/test-merchant']) {
      let allowed = false;
      await gate({ method: 'POST', path }, {}, () => { allowed = true; });
      assert(allowed);
    }
    let allowed = false;
    await gate({ method: 'GET', path: '/api/orders' }, {}, () => { allowed = true; });
    assert(allowed);
    process.env.STORE_INSTANCE_MODE = 'legacy';
    await gate({ method: 'POST', path: '/api/orders' }, {}, () => {});
  } finally { SiteSettings.findOne = original; if (previous === undefined) delete process.env.STORE_INSTANCE_MODE; else process.env.STORE_INSTANCE_MODE = previous; }
});

test('la protección del asistente admite solo al propietario y registra ambas rutas', async () => {
  const middleware = requirePermission.ownerOnly();
  let allowed = false;
  await middleware({ adminUser: 'owner', adminRole: 'owner', adminAuthType: 'db' }, {}, () => { allowed = true; });
  assert(allowed);
  for (const role of ['admin', 'editor']) {
    let status;
    await middleware({ adminUser: 'usuario', adminRole: role, adminAuthType: 'db' }, { status(value) { status = value; return this; }, json() {} }, () => assert.fail('Solo propietario'));
    assert.equal(status, 403);
  }
  assert.equal(findAdminRoutePermission('POST', '/api/admin/store-setup/open').audit, true);
  for (const method of ['GET', 'PUT']) assert(findAdminRoutePermission(method, '/api/admin/store-setup'));
});

function openingDependencies(settings, mail, { products = 1, categories = 1, conflict = false } = {}) {
  const session = {};
  const writes = [];
  return {
    actor: 'owner-fixture', writes,
    Settings: {
      db: { transaction: async callback => callback(session) },
      findOne: () => chain(settings),
      findOneAndUpdate(filter, update, options) {
        assert.equal(options.session, session);
        assert.equal(options.timestamps, false);
        assert.equal(filter['theme.contentProfile'], 'clean');
        writes.push(update);
        if (conflict) return chain(null);
        settings.storeSetup = { ...settings.storeSetup, publicationStatus: 'open', revision: (settings.storeSetup?.revision || 0) + 1 };
        return chain(settings);
      },
    },
    Mail: { findOne: () => chain(mail) },
    Taxonomy: { find: () => chain(Array.from({ length: categories }, () => ({ _id: 'category' }))) },
    Products: { countDocuments: () => chain(products) },
  };
}

test('abrir exige confirmación explícita, propietario identificado y revisión válida', async () => {
  const dependencies = openingDependencies(...Object.values(configured()));
  for (const input of [null, [], {}, { confirmOpen: false, revision: 0 }, { confirmOpen: true, revision: '0' }, { confirmOpen: true, revision: 0, status: 'open' }]) {
    await assert.rejects(openStore(input, dependencies), { status: 400 });
  }
  await assert.rejects(openStore({ confirmOpen: true, revision: 0 }, { ...dependencies, actor: null }), { status: 400 });
  assert.equal(dependencies.writes.length, 0);
});

test('no abre tiendas incompletas, heredadas, con pagos sandbox o revisión desactualizada', async () => {
  const input = { confirmOpen: true, revision: 0 };
  const { settings, mail } = configured();
  for (const dependencies of [openingDependencies(buildFreshStoreSettings(), null), openingDependencies(settings, mail, { products: 0 })]) {
    await assert.rejects(openStore(input, dependencies), { status: 422 });
    assert.equal(dependencies.writes.length, 0);
  }
  await assert.rejects(openStore(input, openingDependencies({}, null)), { status: 409 });
  settings.storeSetup = { revision: 3 };
  await assert.rejects(openStore(input, openingDependencies(settings, mail)), { status: 409 });
  settings.storeSetup.revision = 0;
  settings.theme.global.payments = { active: true, provider: 'wompi', mode: 'sandbox', credentials: { wompi: { publicKey: 'pub_test', privateKey: 'secret', integrityKey: 'secret' } } };
  await assert.rejects(openStore(input, openingDependencies(settings, mail)), { status: 422 });
});

test('apertura confirmada persiste estado privado y permite repetir sin otra escritura', async () => {
  const { settings, mail } = configured();
  const dependencies = openingDependencies(settings, mail);
  const result = await openStore({ confirmOpen: true, revision: 0 }, dependencies);
  assert.equal(result.storefrontStatus, 'open');
  assert.equal(result.revision, 1);
  assert.equal(dependencies.writes[0].$set['storeSetup.openedBy'], 'owner-fixture');
  assert(dependencies.writes[0].$set['storeSetup.openedAt'] instanceof Date);
  assert.equal(buildPublicSiteSettings(settings).storefrontStatus, 'open');
  assert.equal(buildPublicSiteSettings(settings).storeSetup, undefined);
  assert.equal(buildAdminSiteSettings(settings).storeSetup, undefined);
  assert(!JSON.stringify(result).includes('owner-fixture'));
  await openStore({ confirmOpen: true, revision: 1 }, dependencies);
  assert.equal(dependencies.writes.length, 1);
  const conflict = openingDependencies(configured().settings, mail, { conflict: true });
  await assert.rejects(openStore({ confirmOpen: true, revision: 0 }, conflict), { status: 409 });
});

test('compras comprueban apertura persistida y fallan cerradas si la consulta falla', async () => {
  const previous = process.env.STORE_INSTANCE_MODE;
  const original = SiteSettings.findOne;
  try {
    process.env.STORE_INSTANCE_MODE = 'fresh';
    const settings = buildFreshStoreSettings();
    settings.storeSetup = { publicationStatus: 'open' };
    SiteSettings.findOne = () => chain(settings);
    let allowed = false;
    await gate({ method: 'POST', path: '/api/orders' }, {}, () => { allowed = true; });
    assert(allowed);
    SiteSettings.findOne = () => { throw new Error('Sin conexión'); };
    let status;
    await gate({ method: 'POST', path: '/api/orders' }, { set() {}, status(code) { status = code; return this; }, json() {} }, () => assert.fail('Consulta fallida'));
    assert.equal(status, 503);
    SiteSettings.findOne = () => assert.fail('No consulta tiendas existentes');
    process.env.STORE_INSTANCE_MODE = 'legacy';
    await gate({ method: 'POST', path: '/api/orders' }, {}, () => {});
  } finally {
    SiteSettings.findOne = original;
    if (previous === undefined) delete process.env.STORE_INSTANCE_MODE; else process.env.STORE_INSTANCE_MODE = previous;
  }
});
