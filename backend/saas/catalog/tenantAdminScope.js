'use strict';

const { requireTenantContext, TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const { ADMIN_PERMISSION_MODULES } = require('../../security/adminPermissionCatalog');

function tenantPermissions(context) {
  const { role } = requireTenantContext(context);
  const customers = require('../customers/customerScope').customersTenancyEnabled();
  if (role === 'member') return ['products:view', 'inventory:view', 'branches:view', ...(customers ? ['customers:view'] : [])];
  return ADMIN_PERMISSION_MODULES.filter(module => ['products', 'inventory', ...(customers ? ['customers'] : [])].includes(module.key))
    .flatMap(module => module.permissions.map(permission => permission.key)).concat(['branches:view', 'branches:create', 'media:upload'],
      require('../orders/orderScope').ordersTenancyEnabled() ? require('../orders/orderScope').ORDER_PERMISSIONS : [],
      require('../finance/financeScope').financeTenancyEnabled() ? require('../finance/financeScope').FINANCE_PERMISSIONS : [],
      require('../finance/manualPaymentScope').manualPaymentsTenancyEnabled() ? require('../finance/manualPaymentScope').MANUAL_PAYMENT_PERMISSIONS : [],
      require('../factus/policy').factusEnabled() ? require('../finance/financeScope').FACTUS_PERMISSIONS : []);
}

function applyTenantAdminScope(req) {
  if (!req.tenantContext) return;
  const context = requireTenantContext(req.tenantContext);
  if (context.userId !== req.adminUserId || req.adminAuthType !== 'db') throw new TenantAccessError('TENANT_IDENTITY_MISMATCH');
  req.adminRole = context.role;
  req.adminPermissions = tenantPermissions(context);
  req.adminBranches = req.tenantBranches || [];
  req.adminDefaultBranch = req.tenantBranches?.find(branch => branch.isDefault)?.branch || null;
  req.adminRolePermissionsLoaded = true;
  req.adminRolePermissions = req.adminPermissions;
  req.adminEffectivePermissionsLoaded = true;
  req.adminEffectivePermissions = req.adminPermissions;
  req.adminProfile = { ...req.adminProfile, adminRole: context.role, actualRole: context.role, roleRef: null,
    permissions: req.adminPermissions, branches: req.adminBranches, defaultBranch: req.adminDefaultBranch };
}
module.exports = { tenantPermissions, applyTenantAdminScope };
