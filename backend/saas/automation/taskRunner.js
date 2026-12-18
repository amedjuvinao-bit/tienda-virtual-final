'use strict';
const { randomUUID, randomInt } = require('node:crypto');
const mongoose = require('mongoose');
const Task = require('../../models/TenantAutomationTask');
const State = require('../../models/TenantCatalogState');
const { expireInventoryReservations } = require('../../services/inventoryReservation/expireReservations');
const { reconcilePaymentTasks } = require('./paymentOutbox');
const { assertAutomationEnabled } = require('./config');
const MAX_ATTEMPTS = 5;
const LEASE_MS = 30_000;
const INTERVAL_MS = 60_000;
async function maintenance(task, session) {
  const expired = await expireInventoryReservations({ limit: 25 }, { session });
  const recovered = await reconcilePaymentTasks(task.evidenceCursor, session);
  return { expired: expired.count, ...recovered };
}
function createTaskRunner({ now = () => new Date(), jitter = () => randomInt(1_000), perform = maintenance } = {}) {
  async function runOne() {
    assertAutomationEnabled();
    if (!await State.exists({})) return { status: 'uninitialized' };
    try {
      await Task.updateOne({ key: 'maintenance' }, { $setOnInsert: { key: 'maintenance', kind: 'maintenance', status: 'pending', nextAttemptAt: now() } }, { upsert: true });
    } catch (error) { if (error.code !== 11000) throw error; }
    await Task.updateMany({ kind: 'maintenance', status: 'processing', leaseUntil: { $lte: now() }, attempts: { $gte: MAX_ATTEMPTS } },
      { $set: { status: 'dead', leaseToken: '', leaseUntil: null, lastCode: 'AUTOMATION_RETRY_LIMIT' } });
    const token = randomUUID();
    const task = await Task.findOneAndUpdate({ kind: 'maintenance', attempts: { $lt: MAX_ATTEMPTS }, $or: [
      { status: 'pending', nextAttemptAt: { $lte: now() } }, { status: 'processing', leaseUntil: { $lte: now() } },
    ] }, { $set: { status: 'processing', leaseToken: token, leaseUntil: new Date(now().getTime() + LEASE_MS) },
      $inc: { attempts: 1, totalAttempts: 1 } }, { returnDocument: 'after', sort: { nextAttemptAt: 1, _id: 1 } }).lean();
    if (!task) return { status: 'idle' };
    const ownership = { _id: task._id, status: 'processing', leaseToken: token };
    const session = await mongoose.startSession();
    try {
      let completed = false;
      await session.withTransaction(async () => {
        completed = false;
        const current = await Task.findOne({ ...ownership, leaseUntil: { $gt: now() } }).session(session).lean();
        if (!current) return;
        // All supported effects and the acknowledgement commit together. A lost
        // lease causes a write conflict/rollback, never a second stock release.
        const result = await perform(current, session);
        const saved = await Task.updateOne({ ...ownership, leaseUntil: { $gt: now() } }, { $set: {
          status: 'pending', attempts: 0, leaseToken: '', leaseUntil: null, lastCode: '', lastSuccessAt: now(),
          nextAttemptAt: new Date(now().getTime() + INTERVAL_MS), evidenceCursor: result.evidenceCursor,
        }, $inc: { expiredCount: result.expired, recoveredCount: result.recovered } }, { session });
        if (saved.matchedCount !== 1) throw new Error('AUTOMATION_LEASE_LOST');
        completed = true;
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      return { status: completed ? 'completed' : 'lease_lost' };
    } catch (error) {
      const dead = task.attempts >= MAX_ATTEMPTS;
      const delay = Math.min(300_000, 5_000 * 2 ** (task.attempts - 1)) + jitter();
      const safeCode = ['RESERVED_STOCK_RELEASE_FAILED', 'AUTOMATION_LEASE_LOST'].includes(error.code || error.message)
        ? (error.code || error.message) : 'AUTOMATION_TASK_FAILED';
      await Task.updateOne(ownership, { $set: { status: dead ? 'dead' : 'pending', leaseToken: '', leaseUntil: null,
        nextAttemptAt: new Date(now().getTime() + delay), lastCode: safeCode } });
      return { status: dead ? 'dead' : 'retry_wait' };
    } finally { await session.endSession(); }
  }
  return { runOne };
}
module.exports = { createTaskRunner, MAX_ATTEMPTS, LEASE_MS, INTERVAL_MS };
