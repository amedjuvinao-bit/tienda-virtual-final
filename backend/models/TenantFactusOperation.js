'use strict';
const mongoose = require('mongoose');
const { installTenantScope, finalizeTenantIndexes } = require('../saas/catalog/tenantPersistence');
const schema = new mongoose.Schema({
  kind: { type: String, enum: ['invoice', 'credit_note'], required: true, immutable: true },
  environment: { type: String, enum: ['sandbox', 'production'], default: 'sandbox', immutable: true },
  order: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  invoice: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  task: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  profile: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  issuerNit: { type: String, required: true, immutable: true },
  reference: { type: String, required: true, immutable: true },
  payload: { type: Object, required: true, immutable: true, select: false },
  orderSnapshot: { type: Object, required: true, immutable: true, select: false },
  customer: { type: Object, required: true, immutable: true, select: false },
  totals: { type: Object, required: true, immutable: true },
  rangeId: { type: Number, required: true, immutable: true },
  prefix: { type: String, default: '', immutable: true },
  status: { type: String, enum: ['pending', 'sent', 'accepted'], default: 'pending' },
  dispatchedAt: { type: Date, default: null },
  number: { type: String, default: '' },
  fiscalHash: { type: String, default: '' },
  reason: { type: String, default: '', immutable: true },
}, { timestamps: true, strict: 'throw', autoIndex: false, autoCreate: false, collection: 'tenant_factus_operations' });
schema.index({ kind: 1, order: 1 }, { unique: true, name: 'factus_operation_order_v1' });
schema.index({ task: 1 }, { unique: true, name: 'factus_operation_task_v1' });
schema.index({ reference: 1 }, { unique: true, name: 'factus_operation_reference_v1' });
installTenantScope(schema, { modelName: 'TenantFactusOperation' });
finalizeTenantIndexes(schema);
module.exports = mongoose.models.TenantFactusOperation || mongoose.model('TenantFactusOperation', schema);
