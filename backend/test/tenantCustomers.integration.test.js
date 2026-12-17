'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const testUri = process.env.SAAS_CUSTOMERS_TEST_MONGO_URI;

test('Clientes, seguimientos y consentimientos separados por negocio', { skip: !testUri, timeout: 180_000 }, async t => {
  assert.match(testUri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/saas_customers_test_[a-zA-Z0-9_]+(?:\?|$)/);
  const match = /^(mongodb:\/\/[^/]+)\/([^?]+)(\?.*)?$/.exec(testUri);
  const prefix = `${match[2]}_${process.pid}_${Date.now()}`;
  const uri = suffix => `${match[1]}/${prefix}_${suffix}${match[3] || ''}`;
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true',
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
  const gateway = createSaasGateway({ config: { enabled: true, catalogEnabled: true, customersEnabled: true, secret, serviceUrl: `http://127.0.0.1:${serviceServer.address().port}` } });
  const app = express(); app.use(gateway.boundary); app.use(express.json()); app.use('/api/saas', gateway.router);
  coreServer = await listen(app);
  async function request(actor, tenant, resource, method = 'GET', input) {
    const response = await fetch(`http://127.0.0.1:${coreServer.address().port}/api/saas/tenants/${tenant.id}/customers${resource}`, {
      method, headers: { authorization: `Bearer ${actor.token}`, ...(input !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(input !== undefined ? { body: JSON.stringify(input) } : {}) });
    const text = await response.text(); let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  }
  function expectStatus(response, status) { assert.equal(response.status, status, JSON.stringify(response.data)); return response.data; }
  const Customer = require('../models/Customer');
  const FollowUp = require('../models/CustomerFollowUp');
  const CustomerAudit = require('../models/CustomerAuditEvent');
  const Subscriber = require('../models/Subscriber');
  const Consent = require('../models/NewsletterConsentEvent');
  const Preferences = require('../models/TenantCustomerPreferences');
  let mainA, mainB, customerA, customerB, followA;
  const input = { fullName: 'Cliente de prueba', email: 'compartido@example.test', phone: '3001234567', documentType: 'CC', documentNumber: '12345678', address: 'Dirección de prueba', notes: 'Información privada', source: 'admin' };

  await t.test('preparación explícita y directorio de responsables propios', async () => {
    assert.equal(expectStatus(await request(actorA, tenantA, '/context'), 200).customersReady, true);
    mainA = expectStatus(await request(actorA, tenantA, '/initialize', 'POST', {}), 201).mainBranch;
    mainB = expectStatus(await request(actorB, tenantB, '/initialize', 'POST', {}), 201).mainBranch;
    assert.notEqual(mainA, mainB);
    const directory = expectStatus(await request(actorA, tenantA, '/follow-ups/meta/assignees'), 200);
    assert(!JSON.stringify(directory).includes(actorB.id));
    assert.equal(directory.assignees.find(row => row.id === actorA.id)?.role, 'owner');
    const memberDirectory = expectStatus(await request(member, tenantA, '/follow-ups/meta/assignees'), 200);
    assert(!JSON.stringify(memberDirectory).includes(actorB.id));
    const self = memberDirectory.assignees.find(row => row.id === member.id);
    assert.equal(self.role, 'member');
    assert(self.branchIds.every(id => id === mainA));
  });
  await t.test('correo, documento y teléfono pueden repetirse entre negocios', async () => {
    customerA = expectStatus(await request(actorA, tenantA, '/records', 'POST', input), 201).customer;
    customerB = expectStatus(await request(actorB, tenantB, '/records', 'POST', input), 201).customer;
    assert.notEqual(customerA.id, customerB.id);
    await runWithTenant(contextB, () => Customer.updateOne({ _id: customerB.id }, { $set: { customerCode: customerA.customerCode } }));
    assert.equal((await runWithTenant(contextB, () => Customer.findById(customerB.id).lean())).customerCode, customerA.customerCode);
    assert.equal(customerA.email, input.email); assert.equal(customerB.email, input.email);
    expectStatus(await request(actorA, tenantA, '/records', 'POST', input), 409);
    assert.equal(await runWithTenant(contextA, () => Customer.countDocuments()), 1);
    assert.equal(await runWithTenant(contextB, () => Customer.countDocuments()), 1);
  });
  await t.test('listar, buscar, consultar y editar clientes no cruza negocios', async () => {
    const list = expectStatus(await request(actorA, tenantA, '/records'), 200);
    assert.deepEqual(list.customers.map(row => row.id), [customerA.id]);
    expectStatus(await request(actorA, tenantA, `/records/${customerB.id}`), 404);
    expectStatus(await request(actorA, tenantA, `/records/${customerB.id}`, 'PUT', { ...input, fullName: 'Intento ajeno' }), 404);
    expectStatus(await request(actorA, tenantB, '/records'), 403);
    expectStatus(await request(actorA, tenantA, `/records/${customerA.id}`, 'PUT', { ...input, fullName: 'Nombre actualizado A' }), 200);
    assert.equal((await runWithTenant(contextB, () => Customer.findById(customerB.id).lean())).fullName, input.fullName);
  });
  await t.test('miembro de consulta no hereda escritura ni información sensible global', async () => {
    const context = expectStatus(await request(member, tenantA, '/context'), 200);
    assert.equal(context.profile.adminRole, 'member');
    assert(!context.profile.permissions.includes('customers:sensitive'));
    const list = expectStatus(await request(member, tenantA, '/records'), 200);
    assert(list.customers.length === 1);
    assert.notEqual(list.customers[0].email, input.email);
    expectStatus(await request(member, tenantA, '/records', 'POST', { ...input, email: 'denied@example.test' }), 403);
    expectStatus(await request(member, tenantA, `/records/${customerA.id}`, 'PUT', input), 403);
    expectStatus(await request(member, tenantA, `/records/${customerA.id}/export`), 403);
    expectStatus(await request(member, tenantA, `/records/${customerA.id}/consent`, 'POST', { status: 'withdrawn' }), 403);
  });
  await t.test('sede y responsables de otro negocio no se pueden asignar', async () => {
    expectStatus(await request(actorA, tenantA, '/records', 'POST', { fullName: 'Sede ajena', phone: '3009999999', branchId: mainB }), 403);
    expectStatus(await request(actorA, tenantA, '/records', 'POST', { fullName: 'Responsable ajeno', phone: '3009999999', crmOwnerAdmin: actorB.id }), 403);
    expectStatus(await request(actorA, tenantA, `/follow-ups/${customerA.id}`, 'POST', { type: 'note', note: 'Responsable ajeno', assignedToAdmin: actorB.id }), 403);
    expectStatus(await request(actorA, tenantA, '/records?branchId=' + mainB), 403);
  });
  await t.test('crear, consultar y cerrar seguimientos afecta solo al cliente propio', async () => {
    followA = expectStatus(await request(actorA, tenantA, `/follow-ups/${customerA.id}`, 'POST', { type: 'note', note: 'Seguimiento del negocio A', status: 'pending', assignedToAdmin: actorA.id }), 201).followUp;
    const queue = expectStatus(await request(actorA, tenantA, '/follow-ups/queue'), 200);
    assert(queue.followUps.some(row => row.id === followA.id));
    assert(!JSON.stringify(expectStatus(await request(actorB, tenantB, '/follow-ups/queue'), 200)).includes(followA.id));
    expectStatus(await request(actorB, tenantB, `/follow-ups/${customerA.id}/${followA.id}`, 'PUT', { note: 'No autorizado' }), 404);
    expectStatus(await request(member, tenantA, `/follow-ups/${customerA.id}/${followA.id}`, 'DELETE'), 403);
    expectStatus(await request(actorA, tenantA, `/follow-ups/${customerA.id}/${followA.id}`, 'PUT', { type: 'note', note: 'Seguimiento completado A', status: 'done' }), 400);
    expectStatus(await request(actorA, tenantA, `/follow-ups/${customerA.id}/${followA.id}/result`, 'POST', { outcome: 'resolved', outcomeNote: 'Contacto registrado en A' }), 200);
    assert.equal(await runWithTenant(contextB, () => FollowUp.countDocuments()), 0);
  });
  await t.test('segmentos guardados se separan por negocio y por usuario', async () => {
    await registryModels.Membership.create({ tenantId: tenantB.id, userId: actorA.id, role: 'admin' });
    const segment = expectStatus(await request(actorA, tenantA, '/records/segments/saved', 'POST', { name: 'Mis clientes', filters: { source: 'admin' } }), 201).segment;
    assert.equal(expectStatus(await request(actorA, tenantB, '/records/segments/saved'), 200).segments.length, 0);
    assert.equal(expectStatus(await request(member, tenantA, '/records/segments/saved'), 200).segments.length, 0);
    expectStatus(await request(actorA, tenantB, `/records/segments/saved/${segment.id}`, 'DELETE'), 404);
    expectStatus(await request(actorA, tenantB, '/records/segments/saved', 'POST', { name: 'Mis clientes', filters: { source: 'web' } }), 201);
    assert.equal((await AdminUser.findById(actorA.id).lean()).customerSavedSegments.length, 0);
    assert.equal(await runWithTenant(contextA, () => Preferences.countDocuments()), 1);
    assert.equal(await runWithTenant(contextB, () => Preferences.countDocuments()), 1);
  });
  await t.test('la ficha 360 mantiene cerradas las áreas comerciales pendientes', async () => {
    const data = expectStatus(await request(actorA, tenantA, `/records/${customerA.id}/360`), 200);
    assert.equal(data.access.orders, false); assert.equal(data.access.payments, false); assert.equal(data.access.billing, false);
    expectStatus(await request(actorA, tenantA, `/records/${customerB.id}/360`), 404);
  });
  await t.test('otorgar y retirar consentimiento conserva suscripciones y evidencias propias', async () => {
    for (const [actor, tenant, customer] of [[actorA, tenantA, customerA], [actorB, tenantB, customerB]]) {
      expectStatus(await request(actor, tenant, `/records/${customer.id}/consent`, 'POST', { status: 'granted', source: 'paper', proofReference: 'Prueba documental', emailMarketing: true }), 200);
    }
    assert.equal(await runWithTenant(contextA, () => Subscriber.countDocuments()), 1);
    assert.equal(await runWithTenant(contextB, () => Subscriber.countDocuments()), 1);
    const subB = await runWithTenant(contextB, () => Subscriber.findOne().lean());
    expectStatus(await request(actorA, tenantA, `/records/${customerA.id}/consent`, 'POST', { status: 'withdrawn', source: 'admin', proofReference: 'Retiro A' }), 200);
    assert.equal((await runWithTenant(contextA, () => Subscriber.findOne().lean())).status, 'withdrawn');
    assert.equal((await runWithTenant(contextB, () => Subscriber.findOne().lean())).status, 'granted');
    expectStatus(await request(actorA, tenantA, `/records/subscriptions/${subB._id}`), 404);
    expectStatus(await request(member, tenantA, '/records/subscriptions'), 403);
    assert.equal(await runWithTenant(contextA, () => Consent.countDocuments()), 2);
    assert.equal(await runWithTenant(contextB, () => Consent.countDocuments()), 1);
    assert.equal((await catalogIndexPlan()).unsafeUnique.length, 0);
  });
  await t.test('auditoría y exportación corresponden únicamente al negocio del cliente', async () => {
    expectStatus(await request(actorA, tenantA, `/records/${customerA.id}/audit`), 200);
    const exported = expectStatus(await request(actorA, tenantA, `/records/${customerA.id}/export`), 200);
    assert(!JSON.stringify(exported).includes(customerB.id));
    expectStatus(await request(actorA, tenantA, `/records/${customerB.id}/audit`), 404);
    expectStatus(await request(actorA, tenantA, `/records/${customerB.id}/export`), 404);
    const events = await runWithTenant(contextA, () => CustomerAudit.find({ customer: customerA.id }).sort({ createdAt: 1, _id: 1 }).lean());
    assert(events.length > 3);
    assert(require('../services/customerPrivacyService').verifyCustomerAuditChain(events));
    assert(!require('../services/customerPrivacyService').verifyCustomerAuditChain(events.map(row => ({ ...row, tenantId: tenantB.id }))));
    await assert.rejects(runWithTenant(contextA, () => CustomerAudit.updateOne({ _id: events[0]._id }, { $set: { action: 'Alterar' } })), { code: 'CUSTOMER_AUDIT_IMMUTABLE' });
    await assert.rejects(runWithTenant(contextA, () => CustomerAudit.bulkWrite([{ updateOne: { filter: { _id: events[0]._id }, update: { $set: { action: 'Alterar' } } } }])), { code: 'CUSTOMER_AUDIT_IMMUTABLE' });
  });
  await t.test('los enlaces de pedidos y los filtros de carritos respetan el negocio aunque coincida el correo', async () => {
    const Order = require('../models/Order'), Cart = require('../models/Cart');
    const old = new Date('2000-01-01T00:00:00Z');
    const rows = await Order.collection.insertMany([
      { tenantId: tenantA.id, orderNumber: 'PEDIDO-A', customer: { customerId: new mongoose.Types.ObjectId(customerA.id), email: input.email }, status: 'paid', source: 'web', total: 15000, payment: { status: 'paid' }, createdAt: old },
      { tenantId: tenantB.id, orderNumber: 'PEDIDO-B', customer: { customerId: new mongoose.Types.ObjectId(customerB.id), email: input.email }, status: 'paid', source: 'web', total: 900000, payment: { status: 'paid' }, createdAt: old },
    ]);
    const detail = expectStatus(await request(actorA, tenantA, `/records/${customerA.id}`), 200);
    assert(!JSON.stringify(detail).includes('PEDIDO-B'));
    assert(JSON.stringify(detail).includes('PEDIDO-A'));
    assert.equal(detail.customer.stats.totalSpent, 15000);
    await Cart.collection.insertOne({ tenantId: tenantB.id, sessionId: 'CARRITO-B', userEmail: input.email, items: [{ qty: 1 }], lastCustomerActivityAt: old, updatedAt: old });
    assert.equal(expectStatus(await request(actorA, tenantA, '/records?segment=abandoned-cart'), 200).customers.length, 0);
    assert.equal(expectStatus(await request(actorB, tenantB, '/records?segment=abandoned-cart'), 200).customers.length, 1);
    assert(Object.keys(rows.insertedIds).length === 2);
  });
  await t.test('un fallo de evidencia revierte el consentimiento completo', async () => {
    const original = Consent.create;
    Consent.create = async () => { throw new Error('Fallo simulado de evidencia'); };
    try { expectStatus(await request(actorB, tenantB, `/records/${customerB.id}/consent`, 'POST', { status: 'withdrawn', source: 'admin', proofReference: 'No confirmar' }), 500); }
    finally { Consent.create = original; }
    assert.equal((await runWithTenant(contextB, () => Subscriber.findOne().lean())).status, 'granted');
    assert.equal((await runWithTenant(contextB, () => Customer.findById(customerB.id).lean())).acceptsMarketing, true);
    assert.equal(await runWithTenant(contextB, () => Consent.countDocuments()), 1);
  });
  await t.test('anonimizar respeta la conservación y no altera al cliente de otro negocio', async () => {
    await Customer.collection.updateOne({ _id: new mongoose.Types.ObjectId(customerA.id) }, { $set: { retentionHoldUntil: new Date('2100-01-01T00:00:00Z') } });
    expectStatus(await request(actorA, tenantA, `/records/${customerA.id}/anonymize`, 'POST', { confirmation: `ANONIMIZAR ${customerA.customerCode}` }), 409);
    expectStatus(await request(actorA, tenantA, `/records/${customerB.id}/anonymize`, 'POST', { confirmation: `ANONIMIZAR ${customerB.customerCode}` }), 404);
    const old = new Date('2000-01-01T00:00:00Z');
    await Customer.collection.updateOne({ _id: new mongoose.Types.ObjectId(customerA.id) }, { $set: { createdAt: old }, $unset: { retentionHoldUntil: '' } });
    expectStatus(await request(actorA, tenantA, `/records/${customerA.id}/anonymize`, 'POST', { confirmation: `ANONIMIZAR ${customerA.customerCode}` }), 200);
    assert.equal((await runWithTenant(contextB, () => Customer.findById(customerB.id).lean())).email, input.email);
    assert.equal((await runWithTenant(contextB, () => Subscriber.findOne().lean())).status, 'granted');
  });
  await t.test('revocar pertenencia se aplica sin caché y el plan rechaza datos heredados', async () => {
    await registryModels.Membership.updateOne({ tenantId: tenantA.id, userId: member.id }, { $set: { status: 'suspended' } });
    expectStatus(await request(member, tenantA, '/records'), 403);
    const old = await Customer.collection.insertOne({ fullName: 'Sin asignar' });
    assert((await catalogIndexPlan()).unscoped.some(row => row.collection === Customer.collection.name));
    await assert.rejects(applyCatalogIndexes(), /CATALOG_MIGRATION_REVIEW_REQUIRED/);
    await Customer.collection.deleteOne({ _id: old.insertedId });
    assert.equal((await catalogIndexPlan()).ready, true);
  });

  await t.test('el backend real inicia Clientes y bloquea las rutas globales y los demás módulos', async () => {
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
      const response = await fetch(`${root}/api/saas/tenants/${tenantB.id}/customers/records`, { headers: { authorization: `Bearer ${actorB.token}` } });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      assert.deepEqual((await response.json()).customers.map(row => row.id), [customerB.id]);
      for (const route of ['/api/admin/customers', '/api/admin/customer-follow-ups/queue', '/api/newsletter', '/api/orders', '/api/payments']) assert.equal((await fetch(`${root}${route}`)).status, 503, route);
      assert(!output.includes('Limpieza automática diaria iniciada'));
      assert.equal((await catalogIndexPlan()).ready, true);
    } finally {
      child.kill('SIGTERM'); const deadline = setTimeout(() => child.kill('SIGKILL'), 5000);
      try { assert.equal(await exited, 0, output); } finally { clearTimeout(deadline); }
    }
  });
});
