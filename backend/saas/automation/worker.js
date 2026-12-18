'use strict';
const { runWithAutomation } = require('../catalog/tenantPersistence');
const { createTaskRunner } = require('./taskRunner');

function createAutomationWorker({ client, isReady = () => true, runner = createTaskRunner(), logger = console, intervalMs = 15_000 } = {}) {
  let timer = null, running = false, stopped = false, cursor = null;
  const counts = { cycles: 0, completed: 0, failures: 0 };
  async function tick() {
    if (running || stopped || !isReady()) return;
    running = true;
    try {
      // One bounded page per cycle. Every task needs a fresh registry permit;
      // a failed registry request never falls back to a commerce-wide query.
      const page = await client.listTenants(cursor);
      for (const tenantId of page.tenantIds) {
        if (stopped || !isReady()) break;
        try {
          const context = await client.permit(tenantId);
          const result = await runWithAutomation(context, () => runner.runOne());
          if (result.status === 'completed') counts.completed += 1;
          if (!stopped && isReady() && require('../factus/policy').factusEnabled()) {
            const permit = await client.permit(tenantId);
            const outcome = await runWithAutomation(permit, () => require('../factus/jobRunner').createFactusJobRunner().runOne());
            if (outcome.status === 'completed') counts.completed += 1;
          }
        } catch { counts.failures += 1; logger.warn?.('tenant_automation_task_unavailable', { tenantId }); }
      }
      cursor = page.nextCursor;
      counts.cycles += 1;
    } catch { counts.failures += 1; logger.warn?.('tenant_automation_registry_unavailable'); }
    finally { running = false; }
  }
  return {
    tick,
    start() { if (timer) return; stopped = false; timer = setInterval(() => { void tick(); }, intervalMs); timer.unref?.(); void tick(); },
    stop() { stopped = true; clearInterval(timer); timer = null; },
    metrics() { return { ...counts, running }; },
  };
}
module.exports = { createAutomationWorker };
