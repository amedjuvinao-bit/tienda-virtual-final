'use strict';
process.env.SAAS_ENABLED = 'true';
process.env.SAAS_CATALOG_ENABLED = 'true';
process.env.SAAS_CUSTOMERS_ENABLED = 'true';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createTenantContext } = require('../../shared/saas/tenantContext.cjs');
const { runWithTenant } = require('../saas/catalog/tenantPersistence');
const { runWithCustomerDirectory, tenantCustomerAdmin, customerDirectory } = require('../saas/customers/customerScope');
const permission = require('../middleware/requirePermission');

test('Clientes exige activación explícita del catálogo y la plataforma', () => {
  const { readSaasGatewayConfig } = require('../saas/config');
  for (const config of [{ SAAS_CUSTOMERS_ENABLED: 'true' }, { SAAS_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true' }, { SAAS_CUSTOMERS_ENABLED: 'yes' }]) assert.throws(() => readSaasGatewayConfig(config));
});
test('directorios paralelos solo resuelven identidades y roles del negocio validado', async () => {
  const contexts = Array.from({ length: 10 }, (_, index) => createTenantContext({ tenantId: randomUUID(), membershipId: randomUUID(), userId: (index + 1).toString(16).padStart(24, '0'), role: 'member' }));
  const values = await Promise.all(contexts.map(context => runWithTenant(context, () => runWithCustomerDirectory({ tenantId: context.tenantId, members: [{ userId: context.userId, role: 'member' }] }, [{ branch: context.membershipId, isDefault: true }], async () => {
    await new Promise(resolve => setTimeout(resolve, 1));
    const own = tenantCustomerAdmin({ _id: context.userId, role: 'owner', branches: [{ branch: 'AJENA' }] });
    assert.equal(own.role, 'member'); assert(!JSON.stringify(own).includes('AJENA'));
    assert.equal(tenantCustomerAdmin({ _id: 'f'.repeat(24) }), null);
    return [...customerDirectory().members.keys()][0];
  }))));
  assert.deepEqual(values, contexts.map(row => row.userId));
  assert.equal(customerDirectory(), undefined);
});
test('un directorio discordante no abre un contexto alternativo', async () => {
  const context = createTenantContext({ tenantId: randomUUID(), membershipId: randomUUID(), userId: 'a'.repeat(24), role: 'owner' });
  await assert.rejects(runWithTenant(context, () => runWithCustomerDirectory({ tenantId: randomUUID(), members: [] }, [], () => {})), { code: 'CUSTOMER_DIRECTORY_UNAVAILABLE' });
  await assert.rejects(runWithTenant(context, () => runWithCustomerDirectory({ tenantId: context.tenantId, members: [{ userId: context.userId, role: 'member' }] }, [], () => {})), { code: 'TENANT_ACCESS_DENIED' });
});
test('propietario SaaS solo accede a los módulos expresamente adaptados', async () => {
  const context = createTenantContext({ tenantId: randomUUID(), membershipId: randomUUID(), userId: 'a'.repeat(24), role: 'owner' });
  const req = { tenantContext: context, adminRole: 'owner', adminUserId: context.userId };
  assert.equal(await permission.hasEffectivePermission(req, 'customers:update'), true);
  for (const key of ['orders:view', 'payments:view', 'billing:view', 'carts:view']) assert.equal(await permission.hasEffectivePermission(req, key), false);
});
