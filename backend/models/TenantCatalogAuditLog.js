'use strict';
const mongoose = require('mongoose');
const AdminAuditLog = require('./AdminAuditLog');
const { installTenantScope, finalizeTenantIndexes } = require('../saas/catalog/tenantPersistence');
// Identity/2FA audits remain global; catalog audits require business ownership.
const schema = AdminAuditLog.schema.clone();
schema.set('collection', 'tenant_catalog_audit_logs');
schema.set('autoIndex', false);
schema.set('autoCreate', false);
installTenantScope(schema, { modelName: 'TenantCatalogAuditLog' });
finalizeTenantIndexes(schema);
module.exports = mongoose.models.TenantCatalogAuditLog || mongoose.model('TenantCatalogAuditLog', schema);
