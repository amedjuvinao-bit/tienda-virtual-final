'use strict';
const express = require('express');
const Task = require('../../models/TenantAutomationTask');
const requirePermission = require('../../middleware/requirePermission');
const adminAccessGate = require('../../middleware/adminAccessGate');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');

function createAutomationRouter() {
  const router = express.Router();
  router.get('/', requirePermission('orders:view'), async (req, res) => {
    if (Object.keys(req.query).length) throw new TenantAccessError('INVALID_AUTOMATION_QUERY', 'No se requieren filtros.', 400);
    const maintenance = await Task.findOne({ key: 'maintenance' }).select('_id status attempts totalAttempts nextAttemptAt lastSuccessAt lastCode expiredCount recoveredCount manualRetries').lean();
    const totals = await Task.aggregate([{ $match: { kind: { $in: ['invoice', 'fulfillment'] } } },
      { $group: { _id: { kind: '$kind', status: '$status' }, count: { $sum: 1 } } }]);
    res.json({ ok: true, data: { maintenance, totals } });
  });
  router.post('/:id/retry', requirePermission('orders:status'), adminAccessGate, async (req, res) => {
    if (Object.keys(req.body || {}).length || Object.keys(req.query).length || !/^[a-f\d]{24}$/.test(req.params.id)) throw new TenantAccessError('INVALID_AUTOMATION_RETRY', 'No se requieren datos adicionales.', 400);
    const task = await Task.findOne({ _id: req.params.id }).select('kind status').lean();
    if (!task) throw new TenantAccessError('AUTOMATION_TASK_NOT_FOUND', 'No se encontró la tarea.', 404);
    if (task.kind !== 'maintenance' || task.status !== 'dead') throw new TenantAccessError('AUTOMATION_RETRY_UNAVAILABLE', 'Esta tarea no admite un reintento manual.', 409);
    const updated = await Task.updateOne({ _id: task._id, kind: 'maintenance', status: 'dead' }, { $set: {
      status: 'pending', attempts: 0, nextAttemptAt: new Date(), leaseToken: '', leaseUntil: null, lastCode: '', lastRetryBy: req.adminUserId,
    }, $inc: { manualRetries: 1 } });
    if (updated.matchedCount !== 1) throw new TenantAccessError('AUTOMATION_RETRY_UNAVAILABLE', 'La tarea ya cambió de estado.', 409);
    res.json({ ok: true, queued: true });
  });
  return router;
}
module.exports = { createAutomationRouter };
