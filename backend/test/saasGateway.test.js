'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const express = require('express');
const { createSaasGateway } = require('../saas/createSaasGateway');
const { readSaasGatewayConfig } = require('../saas/config');
const { createSaasClient } = require('../saas/saasClient');
const { TenantAccessError } = require('../../shared/saas/tenantContext.cjs');

async function start(t, gateway) {
  const app = express();
  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.use(gateway.boundary);
  app.use(express.json());
  app.use('/api/saas', gateway.router);
  app.use((req, res) => res.json({ legacy: true }));
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('el modo predeterminado conserva las rutas actuales y no permite habilitar SaaS desde una cabecera', async t => {
  const gateway = createSaasGateway({ config: readSaasGatewayConfig({}) });
  const url = await start(t, gateway);
  assert.equal(gateway.enabled, false);
  assert.deepEqual(await (await fetch(`${url}/api/products`, { headers: { 'x-tenant-id': randomUUID() } })).json(), { legacy: true });
  assert.equal((await fetch(`${url}/api/saas/tenants`)).status, 404);
});

test('en modo SaaS bloquea comercio, archivos y webhooks sin adaptar, incluso con propietario global', async t => {
  const gateway = createSaasGateway({ config: { enabled: true }, authenticate: (req, res, next) => next(), client: {} });
  const url = await start(t, gateway);
  for (const path of ['/api/products', '/api/orders', '/api/admin/users', '/api/site-settings', '/uploads/file.jpg',
    '/api/shipping/webhooks/envia', '/api/payments/wompi/webhook', '/api/admin/auth/logs', '/api/saas-evil', '/api/saas/%2e%2e/products']) {
    const response = await fetch(`${url}${path}`, { headers: { 'x-tenant-id': randomUUID(), 'x-admin-role': 'owner' } });
    assert.equal(response.status, 503, path);
  }
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
  assert.equal((await fetch(`${url}/api/admin/auth/verify`)).status, 200);
});

test('solo una sesión real de base de datos puede consultar negocios', async t => {
  const gateway = createSaasGateway({ config: { enabled: true }, client: { listTenants: () => assert.fail('No debe llamar al servicio') },
    authenticate: (req, res, next) => { req.adminRole = 'owner'; req.adminAuthType = 'legacy'; next(); } });
  const url = await start(t, gateway);
  const response = await fetch(`${url}/api/saas/tenants`);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'DATABASE_IDENTITY_REQUIRED');
});

test('el contexto usa la pertenencia del servicio y rechaza identidades o negocios discordantes', async t => {
  const tenantId = randomUUID();
  const userId = 'a'.repeat(24);
  let result = { tenant: { id: tenantId, status: 'preparing' }, membership: { id: randomUUID(), userId, role: 'member' } };
  const gateway = createSaasGateway({ config: { enabled: true },
    authenticate: (req, res, next) => { req.adminUserId = userId; req.adminAuthType = 'db'; req.adminRole = 'owner'; next(); },
    client: { getTenantContext: async (actor, tenant) => { assert.equal(actor, userId); assert.equal(tenant, tenantId); return result; } } });
  const url = await start(t, gateway);
  const response = await fetch(`${url}/api/saas/tenants/${tenantId}/context`, { headers: { 'x-tenant-id': randomUUID() } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.membership.role, 'member');
  assert.equal(data.commercialReady, false);
  result = { ...result, tenant: { id: randomUUID(), status: 'active' } };
  assert.equal((await fetch(`${url}/api/saas/tenants/${tenantId}/context`)).status, 403);
  result = { tenant: { id: tenantId, status: 'active' }, membership: { id: randomUUID(), userId: 'b'.repeat(24), role: 'owner' } };
  assert.equal((await fetch(`${url}/api/saas/tenants/${tenantId}/context`)).status, 403);
});

test('un fallo del servicio rechaza la operación sin volver a las consultas globales', async t => {
  const gateway = createSaasGateway({ config: { enabled: true },
    authenticate: (req, res, next) => { req.adminAuthType = 'db'; req.adminUserId = 'a'.repeat(24); next(); },
    client: { listTenants: async () => { throw new TenantAccessError('SAAS_UNAVAILABLE', 'No disponible.', 503); } } });
  const url = await start(t, gateway);
  const response = await fetch(`${url}/api/saas/tenants`);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'SAAS_UNAVAILABLE');
});

test('la configuración exige una clave propia, HTTPS en producción y una URL sin credenciales', () => {
  const base = { SAAS_ENABLED: 'true', NODE_ENV: 'production', SAAS_SERVICE_URL: 'https://saas.example', SAAS_SERVICE_SECRET: randomBytes(48).toString('hex') };
  assert.equal(readSaasGatewayConfig(base).enabled, true);
  for (const extra of [{ SAAS_ENABLED: 'yes' }, { SAAS_SERVICE_SECRET: '' }, { SAAS_SERVICE_URL: 'http://saas.example' },
    { SAAS_SERVICE_URL: 'https://user:password@saas.example' }, { SAAS_SERVICE_URL: 'https://saas.example/path' },
    { SAAS_SERVICE_URL: 'https://saas.example/?token=private' }, { JWT_SECRET: base.SAAS_SERVICE_SECRET }]) assert.throws(() => readSaasGatewayConfig({ ...base, ...extra }));
  assert.equal(readSaasGatewayConfig({ ...base, NODE_ENV: 'test', SAAS_SERVICE_URL: 'http://127.0.0.1:5100' }).enabled, true);
});

test('el cliente convierte errores de red o autenticación interna en indisponibilidad sin exponer secretos', async () => {
  const config = { serviceUrl: 'https://saas.example', secret: randomBytes(48).toString('hex') };
  for (const fetchImpl of [async () => { throw new Error('private-service-secret'); },
    async () => new Response(JSON.stringify({ error: 'SERVICE_AUTH_REQUIRED' }), { status: 401 }),
    async () => new Response('x'.repeat(128 * 1024 + 1), { status: 200 })]) {
    const client = createSaasClient({ ...config, fetchImpl });
    await assert.rejects(client.listTenants('a'.repeat(24)), error => error.code === 'SAAS_UNAVAILABLE' && !error.message.includes('private'));
  }
});
