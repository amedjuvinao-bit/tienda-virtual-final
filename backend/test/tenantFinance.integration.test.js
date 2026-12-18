'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const testUri = process.env.SAAS_FINANCE_TEST_MONGO_URI;

test('Pagos y consulta fiscal separados por negocio', { skip: !testUri, timeout: 180_000 }, async t => {
  assert.match(testUri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/saas_finance_test_[a-zA-Z0-9_]+(?:\?|$)/);
  const match = /^(mongodb:\/\/[^/]+)\/([^?]+)(\?.*)?$/.exec(testUri);
  const prefix = `${match[2]}_${process.pid}_${Date.now()}`;
  const uri = suffix => `${match[1]}/${prefix}_${suffix}${match[3] || ''}`;
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true', SAAS_ORDERS_ENABLED: 'true', SAAS_FINANCE_ENABLED: 'true', PAYMENT_ENCRYPTION_KEY: randomBytes(48).toString('hex'),
    JWT_SECRET: randomBytes(48).toString('hex'), ADMIN_2FA_REQUIRED_ROLES: 'none', LEGACY_ADMIN_AUTH_ENABLED: 'false', MONGO_URI: uri('commerce') });
  const mongoose = require('mongoose');
  mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
  const express = require('express');
  const { createRegistryModels } = require('../../services/saas/src/models');
  const { createRegistryService } = require('../../services/saas/src/registryService');
  const { applyRegistryIndexes } = require('../../services/saas/src/indexes');
  const { createSaasApp } = require('../../services/saas/src/app');
  const { createSaasGateway } = require('../saas/createSaasGateway');
  const { catalogIndexPlan, applyCatalogIndexes } = require('../saas/catalog/catalogIndexes');
  const { runWithTenant } = require('../saas/catalog/tenantPersistence');
  const { createTenantContext } = require('../../shared/saas/tenantContext.cjs');
  const Product = require('../models/Product');
  const Stock = require('../models/InventoryStock');
  const Movement = require('../models/InventoryMovement');
  const Audit = require('../models/TenantCatalogAuditLog');
  const State = require('../models/TenantCatalogState');
  const Branch = require('../models/Branch');
  const AdminUser = require('../models/AdminUser');
  const { startAdminSession } = require('../security/adminSessionService');
  await mongoose.connect(uri('commerce'), { autoIndex: false, autoCreate: false });
  const registryConnection = await mongoose.createConnection(uri('registry'), { autoIndex: false, autoCreate: false }).asPromise();
  const registryModels = createRegistryModels(registryConnection);
  const registry = createRegistryService({ connection: registryConnection, ...registryModels });
  let serviceServer, coreServer;
  t.after(async () => {
    for (const server of [coreServer, serviceServer]) if (server) await new Promise(resolve => server.close(resolve));
    const audits = require('../middleware/adminAccessGate');
    for (let attempt = 0; audits.pendingAuditCount() && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    await mongoose.connection.dropDatabase();
    await registryConnection.dropDatabase(); await registryConnection.close();
    await mongoose.disconnect();
  });
  await applyRegistryIndexes(registryModels);
  assert.equal((await catalogIndexPlan()).ready, false);
  await applyCatalogIndexes();
  assert.equal((await catalogIndexPlan()).ready, true);

  async function identity(username, role = 'owner') {
    const user = new AdminUser({ username, email: `${username}@example.test`, role, active: true, status: 'active', emailVerified: true });
    await user.setPassword(`Pass-${randomUUID()}-9!`, { mustChangePassword: false }); await user.save();
    let token;
    await startAdminSession({ req: { headers: { 'user-agent': 'Tenant catalog test' }, ip: '127.0.0.1' },
      res: { cookie(name, value) { if (name.endsWith('admin_access')) token = value; } },
      tokenPayload: { role: 'admin', authType: 'db', adminUserId: String(user._id), username, tokenVersion: user.tokenVersion },
      adminUserId: user._id, username, tokenVersion: user.tokenVersion });
    return { id: String(user._id), token };
  }
  const actorA = await identity('catalog-owner-a', 'manager'), actorB = await identity('catalog-owner-b'), member = await identity('catalog-member');
  const tenantA = (await registry.registerTenant(actorA.id, { name: 'Negocio A', slug: 'catalog-a' })).tenant;
  const tenantB = (await registry.registerTenant(actorB.id, { name: 'Negocio B', slug: 'catalog-b' })).tenant;
  await registryModels.Membership.create({ tenantId: tenantA.id, userId: member.id, role: 'member' });
  async function ctx(actor, tenant) {
    const result = await registry.getTenantContext(actor.id, tenant.id);
    return createTenantContext({ tenantId: tenant.id, userId: actor.id, membershipId: result.membership.id, role: result.membership.role });
  }
  const contextA = await ctx(actorA, tenantA), contextB = await ctx(actorB, tenantB);
  const secret = randomBytes(48).toString('hex');
  async function listen(app) { return new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); }); }
  serviceServer = await listen(createSaasApp({ registry, secret }));
  const gateway = createSaasGateway({ config: { enabled: true, catalogEnabled: true, customersEnabled: true, ordersEnabled: true, financeEnabled: true, secret, serviceUrl: `http://127.0.0.1:${serviceServer.address().port}` } });
  const app = express(); app.use(gateway.boundary); app.use(express.json()); app.use('/api/saas', gateway.router);
  coreServer = await listen(app);
  async function request(actor, tenant, resource, method = 'GET', input, headers = {}, namespace = 'finance') {
    const response = await fetch(`http://127.0.0.1:${coreServer.address().port}/api/saas/tenants/${tenant.id}/${namespace}${resource}`, {
      method, headers: { authorization: `Bearer ${actor.token}`, ...(input !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(input !== undefined ? { body: JSON.stringify(input) } : {}) });
    const text = await response.text(); let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  }
  function expectStatus(response, status) { assert.equal(response.status, status, JSON.stringify(response.data)); return response.data; }
  const Order = require('../models/Order');
  const Invoice = require('../models/ElectronicInvoice');
  const Attempt = require('../models/PaymentAttempt');
  const Settings = require('../models/SiteSettings');
  const Mail = require('../models/MailSettings');
  const scoped = (context, work) => runWithTenant(context, work);
  const orderA = new mongoose.Types.ObjectId(), orderB = new mongoose.Types.ObjectId();
  const invoiceA = new mongoose.Types.ObjectId(), invoiceB = new mongoose.Types.ObjectId();
  const now = new Date();
  const secretA = 'sandbox-private-negocio-A', secretB = 'sandbox-private-negocio-B';
  const draft = (secret, revision = 0) => ({ revision, settings: { provider: 'wompi', active: false, mode: 'sandbox', enableWebhook: false,
    credentials: { wompi: { publicKey: 'pub_test_example', privateKey: secret, integrityKey: secret + '-integrity', webhookSecret: secret + '-webhook' },
      payu: { apiKey: secret + '-payu', signatureSecret: secret + '-signature' }, manual: { accountNumber: secret + '-account' } } } });
  const ownSettings = context => scoped(context, () => Settings.findOne().lean());
  await t.test('contexto e inicialización; rol global no concede autoridad comercial', async () => {
    const context = expectStatus(await request(actorA, tenantA, '/context'), 200);
    assert.equal(context.financeReady, true); assert.equal(context.commercialReady, false); assert.equal(context.capabilities.emission, false);
    expectStatus(await request(actorA, tenantA, '/billing/summary'), 409);
    expectStatus(await request(actorA, tenantA, '/initialize', 'POST', {}), 201);
    expectStatus(await request(actorB, tenantB, '/initialize', 'POST', {}), 201);
    for (const path of ['/payment-settings', '/payment-attempts', '/billing/documents', '/billing/reports/export']) expectStatus(await request(member, tenantA, path), 403);
    expectStatus(await request(actorA, tenantB, '/payment-settings'), 403);
  });
  await t.test('borradores independientes, cifrados, sin secretos en respuesta', async () => {
    for (const [actor, tenant, secret] of [[actorA, tenantA, secretA], [actorB, tenantB, secretB]]) {
      const saved = expectStatus(await request(actor, tenant, '/payment-settings', 'PUT', draft(secret)), 200);
      assert.equal(saved.revision, 1); assert.equal(saved.settings.credentials.wompi.privateKey, '');
      assert.equal(saved.credentialStatus.wompi.privateKey, true);
      assert(!JSON.stringify(saved).includes(secret));
    }
    const a = await ownSettings(contextA), b = await ownSettings(contextB);
    assert.match(a.theme.global.payments.credentials.wompi.privateKey, /^tenant-payment:v1:/);
    assert(!JSON.stringify(a).includes(secretA)); assert(!JSON.stringify(b).includes(secretB));
    const blank = draft('', 1); blank.settings.credentials = {};
    expectStatus(await request(actorA, tenantA, '/payment-settings', 'PUT', blank), 200);
    const { decrypt } = require('../saas/finance/paymentCredentialStorage');
    const stored = (await ownSettings(contextA)).theme.global.payments.credentials.wompi;
    assert.equal(await scoped(contextA, () => decrypt(stored.privateKey, 'wompi.privateKey')), secretA);
    assert.equal((await ownSettings(contextB)).paymentSettingsRevision, 1);
    await assert.rejects(scoped(contextB, () => decrypt(stored.privateKey, 'wompi.privateKey')), { code: 'PAYMENT_CREDENTIAL_UNREADABLE' });
    await assert.rejects(scoped(contextA, () => decrypt(stored.privateKey, 'wompi.integrityKey')), { code: 'PAYMENT_CREDENTIAL_UNREADABLE' });
    const injected = draft(stored.privateKey, 2);
    expectStatus(await request(actorA, tenantA, '/payment-settings', 'PUT', injected), 400);
  });
  await t.test('control de versión concurrente y falta de clave no producen escrituras parciales', async () => {
    const results = await Promise.all([request(actorA, tenantA, '/payment-settings', 'PUT', draft(secretA, 2)), request(actorA, tenantA, '/payment-settings', 'PUT', draft(secretA, 2))]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    const previous = process.env.PAYMENT_ENCRYPTION_KEY; delete process.env.PAYMENT_ENCRYPTION_KEY;
    try { expectStatus(await request(actorA, tenantA, '/payment-settings', 'PUT', draft('replacement', 3)), 503); }
    finally { process.env.PAYMENT_ENCRYPTION_KEY = previous; }
    assert.equal((await ownSettings(contextA)).paymentSettingsRevision, 3);
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.JWT_SECRET;
    try { expectStatus(await request(actorA, tenantA, '/payment-settings', 'PUT', draft('replacement', 3)), 503); }
    finally { process.env.PAYMENT_ENCRYPTION_KEY = previous; }
    expectStatus(await request(actorA, tenantA, '/payment-settings', 'PUT', draft(secretA, 1)), 409);
  });
  await t.test('rechaza activación, producción, webhooks y sustitución del negocio', async () => {
    for (const change of [{ active: true }, { mode: 'production' }, { enableWebhook: true }]) {
      const payload = draft('', 3); Object.assign(payload.settings, change);
      expectStatus(await request(actorA, tenantA, '/payment-settings', 'PUT', payload), 409);
    }
    expectStatus(await request(actorA, tenantA, '/payment-settings', 'PUT', { ...draft('', 3), tenantId: tenantB.id }), 403);
    assert.equal((await ownSettings(contextA)).paymentSettingsRevision, 3);
  });
  // Fixtures deliberately include broken cross-business references and raw provider
  // payloads to exercise the actual lookup and DTO boundaries, not mocks.
  await Order.collection.insertMany([
    { _id: orderA, tenantId: tenantA.id, orderNumber: 'ORD-SAME', source: 'manual', status: 'paid', total: 100, payment: { provider: 'manual', status: 'paid' }, createdAt: now },
    { _id: orderB, tenantId: tenantB.id, orderNumber: 'ORD-SAME', source: 'web-foreign-B', status: 'paid', total: 999999, payment: { provider: 'foreign-B', status: 'paid' }, createdAt: now },
  ]);
  await Invoice.collection.insertMany([
    { _id: invoiceA, tenantId: tenantA.id, orderId: orderA, orderNumber: 'FACTURA-A', invoiceNumber: 'INV-A', status: 'validated', generatedAt: now, acceptedAt: now, createdAt: now,
      customer: { businessName: 'Comprador A' }, totals: { total: 100 }, fiscalInfo: { technicalKey: 'provider-secret' }, providerErrors: { password: 'provider-secret' },
      provider: { name: 'factus', isValidated: true, number: 'INV-A', pdfUrl: 'https://provider.test/secret' },
      creditNotes: [{ provider: { number: 'NC-A', isValidated: true }, number: 'NC-A', status: 'validated', validatedAt: now, createdAt: now, totalAmount: 10 }] },
    { _id: invoiceB, tenantId: tenantB.id, orderId: orderB, orderNumber: 'FACTURA-B', invoiceNumber: 'INV-B', status: 'validated', generatedAt: now, acceptedAt: now, createdAt: now, totals: { total: 999999 } },
  ]);
  await t.test('los mismos identificadores de proveedor se pueden repetir entre negocios', async () => {
    for (const [context, order, amount] of [[contextA, orderA, 10000], [contextB, orderB, 99999900]]) {
      await scoped(context, () => Attempt.create({ provider: 'wompi', reference: 'SAME-REFERENCE', order, orderNumber: 'ORD-SAME', amountInCents: amount, currency: 'COP', state: 'issued', merchantFingerprint: 'hidden-fingerprint' }));
    }
    await scoped(contextA, () => Attempt.create({ provider: 'wompi', reference: 'BROKEN', order: orderB, orderNumber: 'SHOULD-NOT-APPEAR', amountInCents: 1, currency: 'COP' }));
    const a = expectStatus(await request(actorA, tenantA, '/payment-attempts'), 200).data;
    assert.equal(a.total, 1); assert.equal(a.rows[0].amountInCents, 10000); assert.equal(a.rows[0].orderId, String(orderA));
    assert(!JSON.stringify(a).includes('hidden-fingerprint')); assert(!JSON.stringify(a).includes('SAME-REFERENCE'));
    assert.equal(expectStatus(await request(actorB, tenantB, '/payment-attempts'), 200).data.total, 1);
    assert.equal(expectStatus(await request(actorA, tenantA, `/payment-attempts?orderId=${orderB}`), 200).data.total, 0);
    for (const path of ['?state=invalid', '?limit=5000', '?page=0', '?orderId=bad']) expectStatus(await request(actorA, tenantA, '/payment-attempts' + path), 400);
    await assert.rejects(Attempt.findOne().exec());
  });
  await t.test('resumen, documentos y notas propios sin configuración global de correo ni datos del proveedor', async () => {
    const original = Mail.findOne; Mail.findOne = () => { throw new Error('GLOBAL_MAIL_MUST_NOT_BE_READ'); };
    try {
      const summary = expectStatus(await request(actorA, tenantA, '/billing/summary'), 200).data;
      assert.equal(summary.emitted, 1); assert.equal(summary.creditNotes, 1);
      const docs = expectStatus(await request(actorA, tenantA, '/billing/documents'), 200).data;
      assert.equal(docs.total, 1); assert.equal(docs.rows[0].invoiceNumber, 'INV-A');
      assert(!JSON.stringify(docs).includes('provider-secret')); assert(!JSON.stringify(docs).includes('INV-B')); assert(!JSON.stringify(docs).includes('provider.test'));
      assert.equal(docs.mailConfiguration.configured, false);
      const notes = expectStatus(await request(actorA, tenantA, '/billing/credit-notes'), 200).data;
      assert.equal(notes.total, 1); assert.equal(notes.rows[0].noteNumber, 'NC-A');
      assert(!JSON.stringify(notes).includes('provider-secret'));
    } finally { Mail.findOne = original; }
  });
  const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(now);
  const period = `from=${localDay}&to=${localDay}`;
  await t.test('reporte y CSV mantienen el negocio en ambos lados de la unión', async () => {
    const data = expectStatus(await request(actorA, tenantA, '/billing/reports?' + period), 200).data;
    assert.equal(data.metrics.invoiced, 100); assert.equal(data.metrics.credited, 10); assert.equal(data.metrics.net, 90);
    const csv = expectStatus(await request(actorA, tenantA, '/billing/reports/export?' + period), 200);
    assert.equal(typeof csv, 'string'); assert(csv.includes('INV-A')); assert(csv.includes('NC-A')); assert(!csv.includes('INV-B')); assert(!csv.includes('foreign-B'));
    // An owned invoice cannot borrow amounts, payment method or channel from B.
    const poisoned = new mongoose.Types.ObjectId();
    await Invoice.collection.insertOne({ _id: poisoned, tenantId: tenantA.id, orderId: orderB, orderNumber: 'BROKEN-A', status: 'validated', generatedAt: now, acceptedAt: now, createdAt: now });
    try {
      const report = expectStatus(await request(actorA, tenantA, '/billing/reports?' + period), 200).data;
      assert.equal(report.metrics.invoiced, 100); assert(report.rows.some(row => row.orderNumber === 'BROKEN-A')); assert(!JSON.stringify(report).includes('foreign-B'));
    } finally { await Invoice.collection.deleteOne({ _id: poisoned }); }
    expectStatus(await request(actorA, tenantA, '/billing/reports?from=2026-99-99'), 400);
  });
  await t.test('ninguna ruta fiscal o de pago puede iniciar efectos externos', async () => {
    const calls = []; const original = global.fetch;
    global.fetch = (...args) => { calls.push(String(args[0])); return original(...args); };
    try {
      for (const [path, method] of [['/billing/orders/' + orderA + '/generate', 'POST'], ['/billing/documents/' + invoiceA + '/sync', 'POST'],
        ['/billing/documents/' + invoiceA + '/email', 'POST'], ['/billing/credit-notes/' + invoiceA, 'POST'], ['/billing/documents/' + invoiceA + '/pdf', 'GET'],
        ['/wompi/webhook', 'POST'], ['/payment-attempts', 'POST'], ['/billing/settings', 'PUT']]) {
        expectStatus(await request(actorA, tenantA, path, method, method === 'GET' ? undefined : {}), 503);
      }
      assert(calls.every(url => url.startsWith('http://127.0.0.1:')));
    } finally { global.fetch = original; }
    assert.equal(await scoped(contextA, () => Attempt.countDocuments({})), 2);
    assert.equal((await ownSettings(contextA)).theme.global.payments.active, false);
  });
  await t.test('un mismo operador puede consultar dos negocios sin compartir configuración ni resultados', async () => {
    await registryModels.Membership.create({ tenantId: tenantB.id, userId: actorA.id, role: 'admin' });
    const responses = await Promise.all(Array.from({ length: 10 }, (_, index) => request(actorA, index % 2 ? tenantA : tenantB, '/payment-attempts')));
    responses.forEach((response, index) => {
      const data = expectStatus(response, 200).data;
      assert.equal(data.rows[0].amountInCents, index % 2 ? 10000 : 99999900);
    });
    assert.equal(expectStatus(await request(actorA, tenantB, '/payment-settings'), 200).revision, 1);
    assert.equal(expectStatus(await request(actorA, tenantA, '/payment-settings'), 200).revision, 3);
    const authority = require('../services/paymentConfigurationAuthorityService').createPaymentConfigurationAuthority({ env: { PAYU_SIGNATURE_SECRET: 'global-fallback-must-not-appear' } });
    // A has a stored PayU secret; the runtime is closed. B's missing signature
    // credential must stay missing instead of inheriting a shared environment.
    await scoped(contextB, () => Settings.updateOne({}, { $unset: { 'theme.global.payments.credentials.payu.signatureSecret': 1 } }));
    const config = await scoped(contextB, () => authority.getActivePaymentsConfig());
    assert.equal(config.credentials.payu.signatureSecret, '');
  });
  await t.test('Clientes 360 integra pagos y facturas propios sin enlaces fiscales o áreas globales', async () => {
    const Customer = require('../models/Customer');
    const customer = await scoped(contextA, () => Customer.create({ fullName: 'Cliente financiero A', email: 'finances@example.test' }));
    await scoped(contextA, () => Order.updateOne({ _id: orderA }, { $set: { 'customer.customerId': String(customer._id), 'customer.email': 'finances@example.test' } }));
    await scoped(contextB, () => Order.updateOne({ _id: orderB }, { $set: { 'customer.email': 'finances@example.test' } }));
    await scoped(contextA, () => Invoice.updateOne({ _id: invoiceA }, { $set: { pdfUrl: 'https://provider.test/private-document' } }));
    const originals = ['OrderRefund', 'OrderReturn', 'ShippingOperation', 'StoreCredit', 'StoreCreditUsage'].map(name => {
      const model = require(`../models/${name}`), find = model.find;
      model.find = () => { throw new Error('GLOBAL_AREA_MUST_NOT_BE_READ'); }; return { model, find };
    });
    try {
      const data = expectStatus(await request(actorA, tenantA, `/records/${customer._id}/360`, 'GET', undefined, {}, 'customers'), 200);
      assert.equal(data.access.payments, true); assert.equal(data.access.billing, true);
      for (const area of ['returns', 'shipping', 'storeCredit']) assert.equal(data.access[area], false);
      assert(!JSON.stringify(data).includes('INV-B')); assert(!JSON.stringify(data).includes('private-document')); assert(!JSON.stringify(data).includes(String(orderB)));
      assert(JSON.stringify(data).includes('INV-A'));
    } finally { for (const { model, find } of originals) model.find = find; }
  });
  await t.test('índices físicos incluyen el negocio y datos sin asignación impiden una activación automática', async () => {
    const indexes = await Attempt.collection.listIndexes().toArray();
    assert(indexes.some(index => index.unique && index.key.tenantId === 1 && index.key.provider === 1 && index.key.reference === 1));
    const old = await Attempt.collection.insertOne({ provider: 'wompi', reference: 'LEGACY', order: new mongoose.Types.ObjectId(), active: false });
    try {
      assert((await catalogIndexPlan()).unscoped.some(row => row.collection === 'payment_attempts'));
      await assert.rejects(applyCatalogIndexes(), /CATALOG_MIGRATION_REVIEW_REQUIRED/);
    } finally { await Attempt.collection.deleteOne({ _id: old.insertedId }); }
    await assert.rejects(scoped(contextA, () => Attempt.aggregate([{ $lookup: { from: 'adminusers', pipeline: [], as: 'extra' } }])), { code: 'TENANT_LOOKUP_UNSUPPORTED' });
    assert.equal((await catalogIndexPlan()).ready, true);
  });
  await t.test('auditoría aislada sin claves y permisos revocados vigentes en cada petición', async () => {
    const gate = require('../middleware/adminAccessGate');
    for (let i = 0; gate.pendingAuditCount() && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
    const auditsA = await scoped(contextA, () => Audit.find().lean());
    assert(auditsA.length > 0); assert(!JSON.stringify(auditsA).includes(secretA)); assert(!JSON.stringify(auditsA).includes(secretB));
    assert(auditsA.every(row => row.tenantId === tenantA.id));
    await registryModels.Membership.updateOne({ tenantId: tenantA.id, userId: actorA.id }, { $set: { status: 'suspended' } });
    expectStatus(await request(actorA, tenantA, '/payment-settings'), 403);
    expectStatus(await request(actorA, tenantA, '/billing/reports?' + period), 403);
    assert.equal((await catalogIndexPlan()).ready, true);
  });
  await t.test('el backend real inicia las consultas financieras y bloquea las rutas globales y los demás módulos', async () => {
    const { spawn } = require('node:child_process'); const path = require('node:path'); const net = require('node:net');
    const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
    const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
    const child = spawn(process.execPath, ['backend/index.js'], { cwd: path.resolve(__dirname, '../..'),
      env: { ...process.env, PORT: String(port), SAAS_SERVICE_URL: `http://127.0.0.1:${serviceServer.address().port}`, SAAS_SERVICE_SECRET: secret,
        MONGODB_URI: '', MONGO_URL: '', DATABASE_URL: '', STORE_INSTANCE_MODE: 'legacy' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
    const exited = new Promise(resolve => child.once('exit', resolve)), root = `http://127.0.0.1:${port}`;
    try {
      let ready = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null) assert.fail(`Arranque fallido: ${output}`);
        try { ready = (await fetch(`${root}/healthz`, { signal: AbortSignal.timeout(300) })).status === 200; } catch {}
        if (ready) break; await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(ready, true, output);
      const response = await fetch(`${root}/api/saas/tenants/${tenantB.id}/finance/payment-attempts`, { headers: { authorization: `Bearer ${actorB.token}` } });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      assert.equal((await response.json()).data.rows[0].orderId, String(orderB));
      for (const route of ['/api/admin/customers', '/api/admin/customer-follow-ups/queue', '/api/newsletter', '/api/orders', '/api/payments']) assert.equal((await fetch(`${root}${route}`)).status, 503, route);
      assert(!output.includes('Limpieza automática diaria iniciada'));
      assert.equal((await catalogIndexPlan()).ready, true);
    } finally {
      child.kill('SIGTERM'); const deadline = setTimeout(() => child.kill('SIGKILL'), 5000);
      try { assert.equal(await exited, 0, output); } finally { clearTimeout(deadline); }
    }
  });
});
