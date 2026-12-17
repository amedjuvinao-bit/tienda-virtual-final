'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { USER_ID, ROLES, TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const { currentTenant, installTenantScope, finalizeTenantIndexes } = require('../catalog/tenantPersistence');
const directories = new AsyncLocalStorage();
const enabled = String(process.env.SAAS_CUSTOMERS_ENABLED || 'false').trim() === 'true';

function customersTenancyEnabled() { return enabled; }
function installCustomerScope(schema, modelName) {
  if (!enabled) return;
  installTenantScope(schema, { modelName });
}
function finalizeCustomerIndexes(schema, options) { if (enabled) finalizeTenantIndexes(schema, options); }
function customerDirectory() { return directories.getStore(); }
function runWithCustomerDirectory(response, branches, callback) {
  const context = currentTenant();
  if (response?.tenantId !== context.tenantId || !Array.isArray(response.members) || response.members.length > 100) throw new TenantAccessError('CUSTOMER_DIRECTORY_UNAVAILABLE', 'No se pudo validar el equipo del negocio.', 503);
  const members = new Map();
  for (const member of response.members) {
    if (!USER_ID.test(member.userId || '') || !ROLES.includes(member.role) || members.has(member.userId)) throw new TenantAccessError('CUSTOMER_DIRECTORY_UNAVAILABLE', 'No se pudo validar el equipo del negocio.', 503);
    members.set(member.userId, member.role);
  }
  if (members.get(context.userId) !== context.role) throw new TenantAccessError('TENANT_ACCESS_DENIED');
  return directories.run({ members, branchIds: branches.map(row => String(row.branch)), defaultBranch: branches.find(row => row.isDefault)?.branch || null }, callback);
}
function installCustomerIdentityReads(schema) {
  if (!enabled) return;
  // The identity is global; customer requests may only resolve fellow members.
  for (const operation of ['find', 'findOne', 'countDocuments', 'distinct']) {
    schema.pre(operation, function () {
      const directory = customerDirectory();
      if (directory) this.setQuery({ $and: [this.getFilter(), { _id: { $in: [...directory.members.keys()] } }] });
    });
  }
}
function tenantCustomerAdmin(admin) {
  const directory = customerDirectory();
  if (!directory || !admin) return admin;
  const id = String(admin._id || admin.id || admin);
  if (!directory.members.has(id)) return null;
  return { _id: id, id, username: admin.username || '', displayName: admin.displayName || '',
    firstName: admin.firstName || '', lastName: admin.lastName || '', role: directory.members.get(id),
    branches: directory.branchIds.map(branch => ({ branch })), defaultBranch: directory.defaultBranch };
}
module.exports = { customersTenancyEnabled, installCustomerScope, finalizeCustomerIndexes, customerDirectory, runWithCustomerDirectory, installCustomerIdentityReads, tenantCustomerAdmin };
