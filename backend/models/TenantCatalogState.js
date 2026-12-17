'use strict';
const mongoose = require('mongoose');
const { installTenantScope, finalizeTenantIndexes } = require('../saas/catalog/tenantPersistence');
const schema = new mongoose.Schema({
  mainBranch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, immutable: true },
  initializedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminUser', required: true, immutable: true },
  revision: { type: Number, default: 1, immutable: true },
}, { timestamps: true, autoIndex: false, autoCreate: false, collection: 'tenant_catalog_states' });
installTenantScope(schema, { modelName: 'TenantCatalogState' });
finalizeTenantIndexes(schema, { singleton: true });
module.exports = mongoose.models.TenantCatalogState || mongoose.model('TenantCatalogState', schema);
