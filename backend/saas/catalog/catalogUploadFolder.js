'use strict';
const { requireTenantContext } = require('../../../shared/saas/tenantContext.cjs');
function catalogUploadFolder(req, baseFolder) {
  if (!req.tenantContext) return baseFolder;
  return `${baseFolder}/tenants/${requireTenantContext(req.tenantContext).tenantId}`;
}
module.exports = { catalogUploadFolder };
