'use strict';
const mongoose = require('mongoose');
const { installTenantScope, finalizeTenantIndexes } = require('../saas/catalog/tenantPersistence');
const schema = new mongoose.Schema({
  revision: { type: Number, required: true, immutable: true },
  active: { type: Boolean, default: true },
  environment: { type: String, enum: ['sandbox', 'production'], default: 'sandbox', immutable: true },
  credentials: { type: Object, required: true, immutable: true, select: false },
  issuerNit: { type: String, required: true, immutable: true },
  accountKey: { type: String, default: '' },
  companyId: { type: String, default: '' },
  verifiedAt: { type: Date, default: null },
  enabled: { type: Boolean, default: false },
  productionActivatedAt: { type: Date, default: null },
  productionActivatedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  ranges: { type: [Object], default: [] },
  invoiceRangeId: { type: Number, default: 0 },
  creditNoteRangeId: { type: Number, default: 0 },
  branchIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  createdBy: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
}, { timestamps: true, strict: 'throw', autoIndex: false, autoCreate: false, collection: 'tenant_factus_profiles' });
schema.index({ revision: 1 }, { unique: true, name: 'factus_profile_revision_v1' });
schema.index({ active: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'factus_profile_active_v1' });
installTenantScope(schema, { modelName: 'TenantFactusProfile' });
finalizeTenantIndexes(schema);
module.exports = mongoose.models.TenantFactusProfile || mongoose.model('TenantFactusProfile', schema);
