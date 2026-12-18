'use strict';

const jwt = require('jsonwebtoken');
const { issueServiceRequest } = require('../../shared/saas/serviceRequest.cjs');
const { TenantAccessError, TENANT_ID } = require('../../shared/saas/tenantContext.cjs');
const MAX_RESPONSE_BYTES = 128 * 1024;

async function readResponse(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Respuesta SaaS inválida.');
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > MAX_RESPONSE_BYTES) throw new Error('Respuesta SaaS demasiado grande.');
      chunks.push(Buffer.from(chunk.value));
    }
  } finally { await reader.cancel(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function createSaasClient({ serviceUrl, secret, fetchImpl = fetch }) {
  async function request(userId, method, path, input) {
    const body = input === undefined ? '' : JSON.stringify(input);
    const assertion = issueServiceRequest({ jwt, secret, userId, method, path, body });
    try {
      const response = await fetchImpl(`${serviceUrl}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(5_000),
        headers: { authorization: `Bearer ${assertion}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body } : {}),
      });
      const data = await readResponse(response);
      if ([400, 403, 404, 409, 429].includes(response.status) && /^[A-Z_]{3,80}$/.test(data?.error || '')) {
        throw new TenantAccessError(data.error, String(data.message || 'No se pudo completar la operación.').slice(0, 240), response.status);
      }
      if (![200, 201].includes(response.status) || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Servicio SaaS no disponible.');
      return data;
    } catch (error) {
      if (error instanceof TenantAccessError) throw error;
      throw new TenantAccessError('SAAS_UNAVAILABLE', 'El servicio de negocios no está disponible. Reintenta más tarde.', 503);
    }
  }

  function tenantPath(tenantId, resource) {
    if (!TENANT_ID.test(tenantId || '')) throw new TenantAccessError('TENANT_ACCESS_DENIED');
    return `/v1/tenants/${tenantId}/${resource}`;
  }

  return {
    listTenants: userId => request(userId, 'GET', '/v1/tenants'),
    registerTenant: (userId, input) => request(userId, 'POST', '/v1/tenants', input),
    getTenantContext: (userId, tenantId) => request(userId, 'GET', tenantPath(tenantId, 'context')),
    getCustomerDirectory: (userId, tenantId) => request(userId, 'GET', tenantPath(tenantId, 'customer-directory')),
    listMemberships: (userId, tenantId) => request(userId, 'GET', tenantPath(tenantId, 'memberships')),
  };
}

module.exports = { createSaasClient, readResponse };
