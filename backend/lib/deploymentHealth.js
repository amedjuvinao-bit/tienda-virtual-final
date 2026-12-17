'use strict';

// This probe stays outside authentication, rate limits and planned backup
// maintenance. A paused store must not be restarted in the middle of a backup.
function createDeploymentHealth({ connection, isStopping = () => false }) {
  return async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (isStopping() || connection.readyState !== 1 || !connection.db) {
      return res.status(503).json({ ok: false });
    }
    // timeoutMS is ignored by current MongoDB drivers. Cancel only this probe;
    // do not shorten the shared client's timeouts for commercial operations.
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 2000);
    try {
      await connection.db.command({ ping: 1 }, { signal: controller.signal });
      return res.status(200).json({ ok: true });
    } catch {
      // Never expose database addresses, credentials or driver diagnostics.
      return res.status(503).json({ ok: false });
    } finally {
      clearTimeout(deadline);
    }
  };
}

module.exports = { createDeploymentHealth };
