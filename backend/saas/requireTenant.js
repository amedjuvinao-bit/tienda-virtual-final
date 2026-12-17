'use strict';

const { USER_ID, TenantAccessError, createTenantContext } = require('../../shared/saas/tenantContext.cjs');

function requireDatabaseIdentity(req) {
  if (req.adminAuthType !== 'db' || !USER_ID.test(req.adminUserId || '')) {
    throw new TenantAccessError('DATABASE_IDENTITY_REQUIRED', 'Inicia sesión con una cuenta de usuario.', 403);
  }
  return req.adminUserId;
}

function createRequireTenant(client) {
  return async function requireTenant(req, res, next) {
    try {
      const userId = requireDatabaseIdentity(req);
      const result = await client.getTenantContext(userId, req.params.tenantId);
      if (result?.tenant?.id !== req.params.tenantId || result?.membership?.userId !== userId ||
          !['preparing', 'active'].includes(result?.tenant?.status)) throw new TenantAccessError('TENANT_ACCESS_DENIED');
      req.tenantContext = createTenantContext({ tenantId: result.tenant.id, userId,
        membershipId: result.membership.id, role: result.membership.role });
      req.tenantSummary = result.tenant;
      next();
    } catch (error) { next(error); }
  };
}

module.exports = { createRequireTenant, requireDatabaseIdentity };
