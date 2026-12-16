'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createRegistryModels } = require('../src/models');
const { createRegistryService } = require('../src/registryService');
const { createSaasApp } = require('../src/app');
const { missingRegistryIndexes, applyRegistryIndexes, assertRegistryReady } = require('../src/indexes');
const { issueServiceRequest } = require('../../../shared/saas/serviceRequest.cjs');
const { createTenantContext, tenantFilter, tenantDocument, tenantUpdate, tenantPipeline, tenantIndex } = require('../../../shared/saas/tenantContext.cjs');

const testUri = process.env.SAAS_TEST_MONGO_URI;

test('registro y aislamiento SaaS con dos servicios HTTP, sesiones reales y MongoDB transaccional', { skip: !testUri, timeout: 120_000 }, async t => {
  // Never connect this destructive test to Atlas or a non-test database.
  assert.match(testUri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/saas_test_[a-zA-Z0-9_]+(?:\?|$)/);
  const match = /^(mongodb:\/\/[^/]+)\/([^?]+)(\?.*)?$/.exec(testUri);
  const suffix = `${process.pid}_${Date.now()}`;
  const registryUri = `${match[1]}/${match[2]}_registry_${suffix}${match[3] || ''}`;
  const identityUri = `${match[1]}/${match[2]}_identity_${suffix}${match[3] || ''}`;
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  process.env.ADMIN_2FA_REQUIRED_ROLES = 'none';
  process.env.LEGACY_ADMIN_AUTH_ENABLED = 'false';

  const requireBackend = createRequire(path.resolve(__dirname, '../../../backend/package.json'));
  const backendMongoose = requireBackend('mongoose');
  const AdminUser = require('../../../backend/models/AdminUser');
  const AdminSession = require('../../../backend/models/AdminSession');
  const { startAdminSession } = require('../../../backend/security/adminSessionService');
  const { createSaasGateway } = require('../../../backend/saas/createSaasGateway');
  const connection = await mongoose.createConnection(registryUri, { autoIndex: false, autoCreate: false }).asPromise();
  await backendMongoose.connect(identityUri, { autoIndex: false, autoCreate: false });
  const models = createRegistryModels(connection);
  const registry = createRegistryService({ connection, ...models });
  const secret = randomBytes(48).toString('hex');
  let serviceServer, gatewayServer;
  t.after(async () => {
    for (const server of [gatewayServer, serviceServer]) if (server) await new Promise(resolve => server.close(resolve));
    await connection.dropDatabase();
    await connection.close();
    await backendMongoose.connection.dropDatabase();
    await backendMongoose.disconnect();
  });

  await t.test('el plan de índices es de solo lectura y los índices requeridos se verifican físicamente', async () => {
    assert((await missingRegistryIndexes(models)).length > 0);
    assert.deepEqual(await connection.db.listCollections().toArray(), []);
    await assert.rejects(assertRegistryReady(connection, models), /Faltan índices/);
    await applyRegistryIndexes(models);
    assert.deepEqual(await missingRegistryIndexes(models), []);
    await assertRegistryReady(connection, models);
    await models.Tenant.collection.createIndex({ name: 1 }, { name: 'preserve_existing_index' });
    await applyRegistryIndexes(models);
    assert((await models.Tenant.collection.listIndexes().toArray()).some(index => index.name === 'preserve_existing_index'));
  });

  async function createIdentity(username) {
    const user = new AdminUser({ username, firstName: 'Prueba', lastName: username, email: `${username}@example.test`,
      role: 'owner', active: true, status: 'active', emailVerified: true, mustChangePassword: false });
    await user.setPassword(`Password-${randomUUID()}-9!`, { mustChangePassword: false });
    await user.save();
    let token;
    const { session } = await startAdminSession({ req: { headers: { 'user-agent': 'SaaS integration test' }, ip: '127.0.0.1' },
      res: { cookie(name, value) { if (name.endsWith('admin_access')) token = value; } },
      tokenPayload: { role: 'admin', authType: 'db', adminUserId: String(user._id), username, tokenVersion: user.tokenVersion },
      adminUserId: user._id, username, tokenVersion: user.tokenVersion });
    return { id: String(user._id), token, session };
  }
  const actorA = await createIdentity('owner-a');
  const actorB = await createIdentity('owner-b');
  const member = await createIdentity('member-c');
  const service = createSaasApp({ registry, secret, isReady: () => connection.readyState === 1 });
  serviceServer = await new Promise(resolve => { const listener = service.listen(0, '127.0.0.1', () => resolve(listener)); });
  const serviceUrl = `http://127.0.0.1:${serviceServer.address().port}`;
  const gateway = createSaasGateway({ config: { enabled: true, serviceUrl, secret } });
  const app = express();
  app.use(gateway.boundary);
  app.use(express.json());
  app.use('/api/saas', gateway.router);
  app.use((req, res) => res.status(500).json({ error: 'LEGACY_ROUTE_REACHED' }));
  gatewayServer = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const gatewayUrl = `http://127.0.0.1:${gatewayServer.address().port}`;

  async function request(actor, route, { method = 'GET', input, headers = {} } = {}) {
    const response = await fetch(`${gatewayUrl}/api/saas${route}`, { method,
      headers: { ...(actor ? { authorization: `Bearer ${actor.token}` } : {}), ...(input ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(input ? { body: JSON.stringify(input) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  let tenantA, tenantB;
  await t.test('crea cada negocio y su propietario en una sola transacción', async () => {
    const a = await request(actorA, '/tenants', { method: 'POST', input: { name: 'Negocio A', slug: 'negocio-a' } });
    const b = await request(actorB, '/tenants', { method: 'POST', input: { name: 'Negocio B', slug: 'negocio-b' } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal(b.status, 201, JSON.stringify(b.body));
    tenantA = a.body.tenant.id; tenantB = b.body.tenant.id;
    assert.notEqual(tenantA, tenantB);
    assert.equal(a.body.tenant.status, 'preparing');
    assert.equal(await models.Membership.countDocuments({ tenantId: tenantA, userId: actorA.id, role: 'owner' }), 1);
    assert.equal(await models.Membership.countDocuments({ tenantId: tenantB, userId: actorB.id, role: 'owner' }), 1);
  });

  await t.test('el propietario global de A no puede leer B ni su lista de usuarios; las cabeceras no otorgan acceso', async () => {
    assert.equal((await request(actorA, `/tenants/${tenantB}/context`, { headers: { 'x-tenant-id': tenantB, 'x-admin-role': 'superadmin' } })).status, 403);
    assert.equal((await request(actorA, `/tenants/${tenantB}/memberships`)).status, 403);
    assert.equal((await request(actorB, `/tenants/${tenantA}/context`)).status, 403);
    assert.equal((await request(actorA, `/tenants/${randomUUID()}/context`)).status, 403);
    const list = await request(actorA, '/tenants');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.tenants.map(item => item.id), [tenantA]);
  });

  await t.test('un usuario puede pertenecer a dos negocios y conserva un rol diferente en cada uno', async () => {
    await models.Membership.create([{ tenantId: tenantA, userId: member.id, role: 'member' }, { tenantId: tenantB, userId: member.id, role: 'admin' }]);
    const a = await request(member, `/tenants/${tenantA}/context`);
    const b = await request(member, `/tenants/${tenantB}/context`);
    assert.equal(a.body.membership.role, 'member');
    assert.equal(b.body.membership.role, 'admin');
    assert.equal(a.body.commercialReady, false);
    assert.equal((await request(member, '/tenants')).body.tenants.length, 2);
    assert.equal((await request(member, `/tenants/${tenantA}/memberships`)).status, 403);
    assert.equal((await request(actorA, `/tenants/${tenantA}/memberships`)).body.memberships.length, 2);
  });

  await t.test('suspender una pertenencia o un negocio revoca acceso en la siguiente solicitud', async () => {
    await models.Membership.updateOne({ tenantId: tenantA, userId: member.id }, { $set: { status: 'suspended' } });
    assert.equal((await request(member, `/tenants/${tenantA}/context`)).status, 403);
    assert.equal((await request(member, `/tenants/${tenantB}/context`)).status, 200);
    await models.Tenant.updateOne({ _id: tenantB }, { $set: { status: 'suspended' } });
    assert.equal((await request(actorB, `/tenants/${tenantB}/context`)).status, 403);
    assert.equal((await request(actorB, '/tenants')).body.tenants.length, 0);
    await models.Tenant.updateOne({ _id: tenantB }, { $set: { status: 'active' } });
  });

  await t.test('reintentos concurrentes crean exactamente un negocio y una pertenencia de propietario', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => request(actorA, '/tenants', { method: 'POST', input: { name: 'Negocio concurrente', slug: 'negocio-race' } })));
    assert.equal(results.filter(item => item.status === 201).length, 1, JSON.stringify(results));
    assert(results.every(item => [200, 201].includes(item.status)), JSON.stringify(results));
    const id = results[0].body.tenant.id;
    assert(results.every(item => item.body.tenant.id === id));
    assert.equal(await models.Tenant.countDocuments({ slug: 'negocio-race' }), 1);
    assert.equal(await models.Membership.countDocuments({ tenantId: id, role: 'owner' }), 1);
    assert.equal((await request(actorB, '/tenants', { method: 'POST', input: { name: 'Negocio concurrente', slug: 'negocio-race' } })).status, 409);
  });

  await t.test('un fallo al crear la pertenencia revierte el negocio y permite reintentar', async () => {
    const original = models.Membership.create;
    models.Membership.create = async () => { throw new Error('Fallo simulado'); };
    try { assert.equal((await request(actorA, '/tenants', { method: 'POST', input: { name: 'Con fallo', slug: 'negocio-retry' } })).status, 503); }
    finally { models.Membership.create = original; }
    assert.equal(await models.Tenant.countDocuments({ slug: 'negocio-retry' }), 0);
    assert.equal((await request(actorA, '/tenants', { method: 'POST', input: { name: 'Con fallo', slug: 'negocio-retry' } })).status, 201);
  });

  await t.test('el contenido del navegador no puede elegir propietario, rol ni estado del negocio', async () => {
    for (const extra of [{ ownerUserId: actorB.id }, { tenantId: tenantB }, { role: 'owner' }, { status: 'active' }]) {
      assert.equal((await request(actorA, '/tenants', { method: 'POST', input: { name: 'Inyección', slug: 'negocio-injection', ...extra } })).status, 400);
    }
    assert.equal(await models.Tenant.countDocuments({ slug: 'negocio-injection' }), 0);
  });

  await t.test('los índices físicos permiten repetir un usuario entre negocios y rechazan duplicados dentro de uno', async () => {
    await assert.rejects(models.Membership.create({ tenantId: tenantA, userId: actorA.id, role: 'member' }), error => error.code === 11000);
    await assert.rejects(models.Membership.create({ tenantId: tenantA, userId: actorB.id, role: 'owner' }), error => error.code === 11000);
    await assert.rejects(models.Tenant.create({ name: 'Duplicado', slug: 'negocio-a', ownerUserId: actorB.id }), error => error.code === 11000);
  });

  await t.test('consulta, actualización, agregado y código repetido se aíslan en una colección compartida real', async () => {
    const schema = new mongoose.Schema({ tenantId: { type: String, required: true, immutable: true }, sku: String, quantity: Number });
    const index = tenantIndex({ sku: 1 }, { unique: true }); schema.index(index.key, index.options);
    const Item = connection.model('TenantIsolationItem', schema);
    await Item.createIndexes();
    const [ownerA, ownerB] = await Promise.all([models.Membership.findOne({ tenantId: tenantA, userId: actorA.id }), models.Membership.findOne({ tenantId: tenantB, userId: actorB.id })]);
    const contextA = createTenantContext({ tenantId: tenantA, userId: actorA.id, membershipId: ownerA._id, role: 'owner' });
    const contextB = createTenantContext({ tenantId: tenantB, userId: actorB.id, membershipId: ownerB._id, role: 'owner' });
    const a = await Item.create(tenantDocument(contextA, { sku: 'SKU-1', quantity: 3 }));
    const b = await Item.create(tenantDocument(contextB, { sku: 'SKU-1', quantity: 8 }));
    assert.equal(await Item.countDocuments(tenantFilter(contextA)), 1);
    assert.equal(await Item.findOne(tenantFilter(contextA, { _id: b._id })), null);
    assert.equal((await Item.updateOne(tenantFilter(contextA, { _id: b._id }), tenantUpdate(contextA, { $inc: { quantity: 10 } }))).matchedCount, 0);
    assert.equal((await Item.findById(b._id)).quantity, 8);
    assert.equal((await Item.findOne(tenantFilter(contextA, { _id: a._id }))).quantity, 3);
    assert.deepEqual(await Item.aggregate(tenantPipeline(contextA, [{ $group: { _id: null, quantity: { $sum: '$quantity' } } }, { $project: { _id: 0, quantity: 1 } }])), [{ quantity: 3 }]);
    await assert.rejects(Item.create(tenantDocument(contextA, { sku: 'SKU-1', quantity: 1 })), error => error.code === 11000);
  });

  await t.test('los procesos reales arrancan separados y el servidor comercial bloquea rutas y tareas globales en modo SaaS', async () => {
    async function freePort() {
      const socket = net.createServer();
      await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
      const port = socket.address().port;
      await new Promise(resolve => socket.close(resolve));
      return port;
    }
    async function runProcess(file, environment, callback) {
      const child = spawn(process.execPath, [file], { cwd: path.resolve(__dirname, '../../..'),
        env: { ...process.env, ...environment }, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      child.stdout.on('data', data => { output += data; });
      child.stderr.on('data', data => { output += data; });
      const exited = new Promise(resolve => child.once('exit', resolve));
      const url = `http://127.0.0.1:${environment.PORT}`;
      try {
        let ready = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          if (child.exitCode !== null) assert.fail(`El proceso terminó antes de escuchar: ${output}`);
          try { ready = (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(300) })).status === 200; } catch {}
          if (ready) break;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.equal(ready, true, output);
        await callback(url, () => output);
      } finally {
        child.kill('SIGTERM');
        const deadline = setTimeout(() => child.kill('SIGKILL'), 5000);
        try { assert.equal(await exited, 0, output); } finally { clearTimeout(deadline); }
      }
    }
    await runProcess('services/saas/src/server.js', { PORT: String(await freePort()), SAAS_MONGO_URI: registryUri, SAAS_SERVICE_SECRET: secret }, async isolatedServiceUrl => {
      assert.equal((await fetch(`${isolatedServiceUrl}/v1/tenants`)).status, 401);
      await runProcess('backend/index.js', { PORT: String(await freePort()), NODE_ENV: 'test',
        MONGO_URI: identityUri, MONGODB_URI: '', MONGO_URL: '', DATABASE_URL: '',
        SAAS_ENABLED: 'true', SAAS_SERVICE_URL: isolatedServiceUrl, SAAS_SERVICE_SECRET: secret }, async (coreUrl, output) => {
        const response = await fetch(`${coreUrl}/api/saas/tenants/${tenantA}/context`, { headers: { authorization: `Bearer ${actorA.token}` } });
        assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
        assert.equal((await response.json()).tenant.id, tenantA);
        for (const route of ['/api/site-settings', '/api/orders', '/api/shipping/webhooks/envia', '/uploads/file.jpg']) {
          assert.equal((await fetch(`${coreUrl}${route}`)).status, 503, route);
        }
        assert(!output().includes('Limpieza automática diaria iniciada'));
        assert(!output().includes('Worker de outbox postcommit de órdenes iniciado'));
      });
    });
  });

  await t.test('una sesión revocada o un usuario bloqueado no puede usar la identidad firmada del gateway', async () => {
    assert.equal((await request(null, '/tenants')).status, 401);
    await AdminSession.updateOne({ _id: actorB.session._id }, { $set: { revokedAt: new Date() } });
    assert.equal((await request(actorB, '/tenants')).status, 401);
    await AdminUser.updateOne({ _id: member.id }, { $set: { active: false, status: 'inactive' } });
    assert.equal((await request(member, '/tenants')).status, 403);
  });

  await t.test('no hay acceso directo sin firma ni a comercio todavía sin adaptar', async () => {
    assert.equal((await fetch(`${serviceUrl}/v1/tenants`)).status, 401);
    const token = issueServiceRequest({ jwt, secret, userId: actorA.id, method: 'GET', path: `/v1/tenants/${tenantB}/context` });
    assert.equal((await fetch(`${serviceUrl}/v1/tenants/${tenantB}/context`, { headers: { authorization: `Bearer ${token}` } })).status, 403);
    for (const route of ['/api/products', '/api/admin/users', '/api/payments/wompi/webhook', '/uploads/private.jpg']) {
      assert.equal((await fetch(`${gatewayUrl}${route}`, { headers: { authorization: `Bearer ${actorA.token}` } })).status, 503);
    }
  });
});
