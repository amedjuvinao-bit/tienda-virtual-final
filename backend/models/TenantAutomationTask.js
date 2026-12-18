'use strict';
const mongoose = require('mongoose');
const { installTenantScope, finalizeTenantIndexes } = require('../saas/catalog/tenantPersistence');
const schema = new mongoose.Schema({
  key: { type: String, required: true, immutable: true, maxlength: 100 },
  kind: { type: String, required: true, immutable: true, enum: ['maintenance', 'invoice', 'fulfillment', 'credit_note'] },
  reason: { type: String, default: '', immutable: true, maxlength: 250 },
  fiscalEnvironment: { type: String, enum: ['sandbox', 'production', 'unassigned'], default: 'sandbox', immutable: true },
  fiscalProfile: { type: mongoose.Schema.Types.ObjectId, default: null, immutable: true },
  order: { type: mongoose.Schema.Types.ObjectId, immutable: true, default: null },
  evidence: { type: mongoose.Schema.Types.ObjectId, immutable: true, default: null },
  status: { type: String, enum: ['pending', 'processing', 'blocked', 'dead', 'completed'], required: true },
  attempts: { type: Number, default: 0, min: 0 },
  totalAttempts: { type: Number, default: 0, min: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseToken: { type: String, default: '' },
  leaseUntil: { type: Date, default: null },
  lastCode: { type: String, default: '', maxlength: 80 },
  lastSuccessAt: { type: Date, default: null },
  evidenceCursor: { type: mongoose.Schema.Types.ObjectId, default: null },
  expiredCount: { type: Number, default: 0 },
  recoveredCount: { type: Number, default: 0 },
  manualRetries: { type: Number, default: 0 },
  lastRetryBy: { type: mongoose.Schema.Types.ObjectId, default: null },
}, { timestamps: true, autoIndex: false, autoCreate: false, strict: 'throw', collection: 'tenant_automation_tasks' });
schema.index({ key: 1 }, { unique: true, name: 'automation_identity_v1' });
schema.index({ status: 1, nextAttemptAt: 1, leaseUntil: 1 }, { name: 'automation_due_v1' });
schema.index({ order: 1, kind: 1 }, { name: 'automation_order_v1' });
installTenantScope(schema, { modelName: 'TenantAutomationTask' });
finalizeTenantIndexes(schema);
module.exports = mongoose.models.TenantAutomationTask || mongoose.model('TenantAutomationTask', schema);
