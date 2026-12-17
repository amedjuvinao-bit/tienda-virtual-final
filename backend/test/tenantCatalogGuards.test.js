'use strict';
process.env.SAAS_CATALOG_ENABLED = ' true ';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createTenantContext } = require('../../shared/saas/tenantContext.cjs');
const { runWithTenant, currentTenant, bindTenantCallback, catalogTenancyEnabled } = require('../saas/catalog/tenantPersistence');
const { catalogUploadFolder } = require('../saas/catalog/catalogUploadFolder');

function context() { return createTenantContext({ tenantId: randomUUID(), userId: 'a'.repeat(24), membershipId: randomUUID(), role: 'owner' }); }
test('el gateway y la persistencia interpretan igual la activación del catálogo', () => {
  const { readSaasGatewayConfig } = require('../saas/config');
  const config = readSaasGatewayConfig({ SAAS_ENABLED: ' true ', SAAS_CATALOG_ENABLED: process.env.SAAS_CATALOG_ENABLED,
    SAAS_SERVICE_URL: 'http://127.0.0.1:5100', SAAS_SERVICE_SECRET: 'c'.repeat(64), JWT_SECRET: 'd'.repeat(64) });
  assert.equal(config.catalogEnabled, true);
  assert.equal(catalogTenancyEnabled(), config.catalogEnabled);
  assert.throws(() => readSaasGatewayConfig({ SAAS_CATALOG_ENABLED: 'true' }), /requiere/);
});
test('solicitudes paralelas conservan el contexto incluso al resolver consultas perezosas', async () => {
  const contexts = Array.from({ length: 20 }, context);
  const result = await Promise.all(contexts.map(ctx => runWithTenant(ctx, () => ({
    then(resolve) { setTimeout(() => resolve(currentTenant().tenantId), 1); },
  }))));
  assert.deepEqual(result, contexts.map(ctx => ctx.tenantId));
  assert.throws(currentTenant, { code: 'TENANT_CONTEXT_REQUIRED' });
});
test('una respuesta posterior mantiene su negocio y no acepta contextos reconstruidos', async () => {
  const ctx = context(); let callback;
  await runWithTenant(ctx, () => { callback = bindTenantCallback(() => currentTenant().tenantId); });
  assert.equal(callback(), ctx.tenantId);
  assert.throws(() => runWithTenant({ ...ctx }, () => {}), { code: 'TENANT_CONTEXT_REQUIRED' });
});
test('la carpeta de imágenes pertenece al negocio validado y no al valor de una cabecera', () => {
  const ctx = context();
  assert.equal(catalogUploadFolder({ tenantContext: ctx, headers: { 'x-tenant-id': randomUUID() } }, 'media'), `media/tenants/${ctx.tenantId}`);
  assert.throws(() => catalogUploadFolder({ tenantContext: { ...ctx } }, 'media'), { code: 'TENANT_CONTEXT_REQUIRED' });
  assert.equal(catalogUploadFolder({}, 'media'), 'media');
});
