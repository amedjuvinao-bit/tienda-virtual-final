'use strict';
const jwt = require('jsonwebtoken');
const { issueAutomationRequest } = require('../../../shared/saas/automationRequest.cjs');
const { createAutomationContext } = require('../../../shared/saas/automationContext.cjs');
const { TENANT_ID, TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const { readResponse } = require('../saasClient');

function createAutomationClient({ serviceUrl, secret, fetchImpl = fetch }) {
  async function request(path) {
    try {
      const token = issueAutomationRequest({ jwt, secret, path });
      const response = await fetchImpl(serviceUrl + path, { method: 'GET', redirect: 'error',
        signal: AbortSignal.timeout(5_000), headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
      if (response.status !== 200) { await response.body?.cancel(); throw new Error('AUTOMATION_UNAVAILABLE'); }
      return await readResponse(response);
    } catch { throw new TenantAccessError('AUTOMATION_UNAVAILABLE', 'No se pudo autorizar el proceso automático.', 503); }
  }
  return {
    async listTenants(after = null) {
      if (after !== null && !TENANT_ID.test(after)) throw new Error('INVALID_AUTOMATION_CURSOR');
      const page = await request('/v1/automation/tenants' + (after ? `?after=${after}` : ''));
      if (!Array.isArray(page?.tenantIds) || page.tenantIds.length > 50 ||
          page.tenantIds.some((id, i, ids) => !TENANT_ID.test(id) || (i > 0 && id <= ids[i - 1]) || (after && id <= after)) ||
          (page.nextCursor !== null && (!page.tenantIds.length || page.nextCursor !== page.tenantIds.at(-1)))) throw new Error('INVALID_AUTOMATION_PAGE');
      return page;
    },
    async permit(tenantId) {
      if (!TENANT_ID.test(tenantId || '')) throw new Error('INVALID_AUTOMATION_TENANT');
      const grant = await request(`/v1/automation/tenants/${tenantId}/permit`);
      if (grant?.tenantId !== tenantId) throw new Error('INVALID_AUTOMATION_PERMIT');
      return createAutomationContext(grant);
    },
  };
}
module.exports = { createAutomationClient };
