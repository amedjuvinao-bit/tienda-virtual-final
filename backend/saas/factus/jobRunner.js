'use strict';
const { randomUUID } = require('node:crypto');
const Task = require('../../models/TenantAutomationTask');
const Profile = require('../../models/TenantFactusProfile');
const Operation = require('../../models/TenantFactusOperation');
const { createTransport, list, lastPage, document } = require('./transport');
const { prepareOperation, finishOperation } = require('./operations');
const { eligibleRange } = require('./profiles');
const { assertFactusEnabled, safeError, fail } = require('./policy');
const { taskEnvironmentFilter } = require('./environment');
function createFactusJobRunner({ fetchImpl, now = () => new Date() } = {}) {
  async function runOne() {
    assertFactusEnabled();
    const active = await Profile.findOne({ active: true, enabled: true, verifiedAt: { $ne: null } }).select('+credentials').lean();
    if (!active) return { status: 'not_configured' };
    const kinds = ['invoice', 'credit_note'];
    const environmentFilter = taskEnvironmentFilter(active.environment);
    await Task.updateMany({ kind: { $in: kinds }, attempts: { $gte: 5 }, status: 'processing', leaseUntil: { $lte: now() }, $and: [environmentFilter] }, { $set: { status: 'dead', leaseToken: '', leaseUntil: null, lastCode: 'FACTUS_RETRY_LIMIT' } });
    const token = randomUUID();
    const task = await Task.findOneAndUpdate({ kind: { $in: kinds }, attempts: { $lt: 5 }, $and: [environmentFilter, { $or: [
      { status: 'blocked', lastCode: 'TENANT_POST_PAYMENT_NOT_READY' },
      { status: 'pending', nextAttemptAt: { $lte: now() } }, { status: 'processing', leaseUntil: { $lte: now() } },
    ] }] }, { $set: { status: 'processing', leaseToken: token, leaseUntil: new Date(now().getTime() + 30_000) }, $inc: { attempts: 1, totalAttempts: 1 } },
    { returnDocument: 'after', sort: { createdAt: 1, _id: 1 } }).lean();
    if (!task) return { status: 'idle' };
    const ownership = () => ({ _id: task._id, status: 'processing', leaseToken: token, leaseUntil: { $gt: now() } });
    try {
      const existing = await Operation.findOne({ task: task._id }).select('+payload +orderSnapshot +customer').lean();
      let initialProfile = active;
      if (!existing && task.kind === 'invoice' && task.fiscalProfile) {
        initialProfile = await Profile.findById(task.fiscalProfile).lean();
        if (!initialProfile?.verifiedAt || initialProfile.environment !== active.environment || initialProfile.accountKey !== active.accountKey) fail('FACTUS_ACCOUNT_CHANGED', 'La cuenta del pago no coincide con la cuenta activa. Requiere revisión.');
      }
      if (!existing && task.kind === 'credit_note') {
        const original = await Operation.findOne({ kind: 'invoice', order: task.order, status: 'accepted' }).lean();
        initialProfile = original ? await Profile.findById(original.profile).lean() : null;
        if (!initialProfile?.verifiedAt) fail('FACTUS_ORIGINAL_PROFILE_REQUIRED');
      }
      const bound = existing || await prepareOperation(task, initialProfile, ownership());
      if ((bound.environment || 'sandbox') !== active.environment) fail('FACTUS_ENVIRONMENT_MISMATCH');
      const originalProfile = await Profile.findById(bound.profile).select('+credentials').lean();
      if (!originalProfile?.verifiedAt || originalProfile.environment !== active.environment) fail('FACTUS_PROFILE_NOT_VERIFIED');
      // Password rotation may reuse only a verified replacement for the same account.
      const profile = originalProfile.accountKey && originalProfile.accountKey === active.accountKey ? active : originalProfile;
      const client = createTransport(profile, { fetchImpl });
      const resource = bound.kind === 'invoice' ? 'bills' : 'credit-notes';
      const lookup = await client.request('GET', `/v2/${resource}?filter[reference_code]=${encodeURIComponent(bound.reference)}&filter[per_page]=100`);
      if (lastPage(lookup) !== 1) fail('FACTUS_LOOKUP_AMBIGUOUS');
      const matches = list(lookup).filter(row => row.reference_code === bound.reference);
      if (matches.length > 1) fail('FACTUS_LOOKUP_AMBIGUOUS');
      let remote = matches[0];
      if (remote) {
        if (!/^[a-zA-Z0-9_-]{1,160}$/.test(String(remote.number || ''))) fail('FACTUS_REMOTE_IDENTITY_MISMATCH');
        remote = document(await client.request('GET', `/v2/${resource}/${encodeURIComponent(remote.number)}`));
      }
      if (!remote) {
        if (bound.dispatchedAt) fail('FACTUS_RECONCILIATION_REQUIRED', 'La emisión anterior requiere conciliación; no se enviará otra factura.');
        if (bound.kind === 'invoice' && originalProfile.accountKey !== active.accountKey) fail('FACTUS_ACCOUNT_CHANGED');
        const rangeResult = await client.request('GET', `/v2/numbering-ranges/${bound.rangeId}`);
        const range = eligibleRange(document(rangeResult), bound.kind === 'invoice' ? '21' : '22');
        if (!range.eligible || range.id !== bound.rangeId || range.prefix !== bound.prefix) fail('FACTUS_RANGE_INVALID');
        // Recheck after provider reads, immediately before recording intent.
        // A pause during those reads must stop the first external write.
        if (!await Profile.exists({ _id: active._id, active: true, enabled: true, verifiedAt: { $ne: null } })) fail('FACTUS_PROFILE_CONFLICT');
        // Intent is durable before HTTP. Ambiguous retries reconcile; never POST twice.
        if (!await Task.exists(ownership())) fail('FACTUS_LEASE_LOST');
        const marked = await Operation.updateOne({ _id: bound._id, dispatchedAt: null }, { $set: { dispatchedAt: now() } });
        if (marked.matchedCount !== 1) fail('FACTUS_RECONCILIATION_REQUIRED');
        remote = document(await client.request('POST', `/v2/${resource}/validate`, bound.payload));
      }
      const result = await finishOperation(bound, remote, ownership());
      return { status: result.validated ? 'completed' : 'retry_wait' };
    } catch (error) {
      const dead = task.attempts >= 5;
      await Task.updateOne({ _id: task._id, status: 'processing', leaseToken: token }, { $set: { status: dead ? 'dead' : 'pending', leaseToken: '', leaseUntil: null,
        nextAttemptAt: new Date(now().getTime() + Math.min(300_000, 5000 * 2 ** (task.attempts - 1))), lastCode: safeError(error) } });
      return { status: dead ? 'dead' : 'retry_wait', code: safeError(error) };
    }
  }
  return { runOne };
}
module.exports = { createFactusJobRunner };
