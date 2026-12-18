'use strict';
const Task = require('../../models/TenantAutomationTask');
const Evidence = require('../../models/ManualPaymentConfirmation');
const Order = require('../../models/Order');
const { automationEnabled, assertAutomationEnabled } = require('./config');
const BLOCKED_CODE = 'TENANT_POST_PAYMENT_NOT_READY';

async function enqueuePaymentTasks(order, evidence, session, { recovering = false } = {}) {
  if (!automationEnabled()) return 0;
  assertAutomationEnabled();
  if (!session?.inTransaction()) throw new Error('AUTOMATION_TRANSACTION_REQUIRED');
  let inserted = 0;
  let fiscalEnvironment = 'sandbox';
  let fiscalProfile = null;
  if (require('../factus/policy').factusEnabled()) {
    if (recovering) fiscalEnvironment = 'unassigned';
    else {
      const profile = await require('../../models/TenantFactusProfile').findOne({ active: true }).session(session).lean();
      if (profile?.environment === 'production') fiscalEnvironment = profile.verifiedAt && profile.productionActivatedAt && evidence.createdAt &&
          new Date(evidence.createdAt) >= new Date(profile.productionActivatedAt) ? 'production' : 'unassigned';
      if (profile?.verifiedAt && fiscalEnvironment !== 'unassigned') fiscalProfile = profile._id;
    }
  }
  for (const kind of ['invoice', 'fulfillment']) {
    const result = await Task.updateOne({ key: `${kind}:${evidence._id}` }, { $setOnInsert: {
      key: `${kind}:${evidence._id}`, kind, order: order._id, evidence: evidence._id, fiscalEnvironment, fiscalProfile, status: 'blocked', lastCode: BLOCKED_CODE,
    } }, { session, upsert: true });
    inserted += result.upsertedCount;
  }
  return inserted;
}

async function reconcilePaymentTasks(cursor, session) {
  const rows = await Evidence.find(cursor ? { _id: { $gt: cursor } } : {}).sort({ _id: 1 }).limit(50).session(session).lean();
  let recovered = 0;
  for (const evidence of rows) {
    const order = await Order.findOne({ _id: evidence.order, source: 'manual', 'payment.provider': 'manual',
      'payment.status': 'paid', 'payment.manualConfirmation.evidence': evidence._id }).session(session).lean();
    if (!order) continue;
    recovered += await enqueuePaymentTasks(order, evidence, session, { recovering: true });
  }
  return { evidenceCursor: rows.length === 50 ? rows.at(-1)._id : null, recovered };
}
module.exports = { enqueuePaymentTasks, reconcilePaymentTasks, BLOCKED_CODE };
