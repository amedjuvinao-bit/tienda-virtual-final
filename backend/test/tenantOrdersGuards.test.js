'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readSaasGatewayConfig } = require('../saas/config');
test('Pedidos se mantiene desactivado y exige las dependencias completas', () => {
  assert.equal(readSaasGatewayConfig({}).enabled, false);
  for (const environment of [{ SAAS_ORDERS_ENABLED: 'TRUE' }, { SAAS_ORDERS_ENABLED: 'true' },
    { SAAS_ORDERS_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true' },
    { SAAS_ORDERS_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true' }]) {
    assert.throws(() => readSaasGatewayConfig(environment));
  }
  const config = readSaasGatewayConfig({ SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true',
    SAAS_ORDERS_ENABLED: ' true ', SAAS_SERVICE_URL: 'https://registry.example.test', SAAS_SERVICE_SECRET: 's'.repeat(48) });
  assert.equal(config.ordersEnabled, true);
});
test('la compilación individual conserva índices y permisos anteriores', () => {
  const code = `const assert=require('node:assert/strict');
    const Event=require('./models/OrderEvent'); const Idempotency=require('./models/IdempotencyKey');
    assert(!Event.schema.path('tenantId')); assert(!Idempotency.schema.path('tenantId'));
    assert(Idempotency.schema.indexes().some(([key,options])=>key.key===1 && options.unique && !key.tenantId));`;
  const run = spawnSync(process.execPath, ['-e', code], { cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, SAAS_ENABLED: 'false', SAAS_CATALOG_ENABLED: 'false', SAAS_CUSTOMERS_ENABLED: 'false', SAAS_ORDERS_ENABLED: 'false' } });
  assert.equal(run.status, 0, run.stderr);
});
test('el propietario del negocio recibe permisos del bloque y no de pagos o facturación', () => {
  const code = `const assert=require('node:assert/strict');const {createTenantContext}=require('../shared/saas/tenantContext.cjs');
    const {tenantPermissions}=require('./saas/catalog/tenantAdminScope');
    const base={tenantId:'11111111-1111-4111-8111-111111111111',membershipId:'33333333-3333-4333-8333-333333333333',userId:'2'.repeat(24)};
    const owner=tenantPermissions(createTenantContext({...base,role:'owner'}));
    assert(owner.includes('orders:create'));assert(owner.includes('carts:delete'));
    for(const denied of ['orders:refund','orders:confirm_manual_payment','orders:fulfillment','billing:view','orders:email'])assert(!owner.includes(denied));
    assert(!tenantPermissions(createTenantContext({...base,role:'member'})).includes('orders:view'));`;
  const run = spawnSync(process.execPath, ['-e', code], { cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true', SAAS_ORDERS_ENABLED: 'true' } });
  assert.equal(run.status, 0, run.stderr);
});
