'use strict';
const { open } = require('./credentials');
const { currentScope } = require('../catalog/tenantPersistence');
const { fail } = require('./policy');
const { ORIGINS, environmentOf } = require('./environment');
const ORIGIN = ORIGINS.sandbox;
async function readJson(response, maxBytes = 512 * 1024) {
  const reader = response.body?.getReader();
  if (!reader) fail('FACTUS_RESPONSE_INVALID', 'Factus no devolvió una respuesta válida.', 502);
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > maxBytes) fail('FACTUS_RESPONSE_TOO_LARGE', 'La respuesta de Factus excede el límite.', 502);
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { await reader.cancel(); }
}
function createTransport(profile, { fetchImpl = fetch } = {}) {
  const origin = ORIGINS[environmentOf(profile.environment)];
  if (profile.tenantId !== currentScope().tenantId) fail('FACTUS_PROFILE_INVALID');
  let token = '';
  async function send(method, path, input, auth = true, maxBytes) {
    const scope = currentScope();
    const remaining = scope.deadline ? scope.deadline - Date.now() - 1000 : 5000;
    if (remaining <= 0) fail('FACTUS_PERMIT_EXPIRED');
    const body = input instanceof URLSearchParams ? input : input === undefined ? undefined : JSON.stringify(input);
    try {
      const response = await fetchImpl(origin + path, { method, redirect: 'error', signal: AbortSignal.timeout(Math.min(5000, remaining)),
        headers: { accept: 'application/json', ...(auth ? { authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'content-type': input instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json' } : {}) }, ...(body ? { body } : {}) });
      if (!response.ok) {
        await response.body?.cancel();
        fail(response.status === 401 || response.status === 403 ? 'FACTUS_AUTH_REJECTED' : response.status === 422 ? 'FACTUS_DOCUMENT_REJECTED' : response.status === 409 ? 'FACTUS_REMOTE_CONFLICT' : 'FACTUS_UNAVAILABLE', 'Factus no pudo completar la solicitud. Revisa su estado antes de reintentar.', 502);
      }
      return await readJson(response, maxBytes);
    } catch (error) {
      if (error.name === 'TenantAccessError') throw error;
      fail('FACTUS_CONNECTION_FAILED', 'No se recibió una respuesta verificable de Factus.', 502);
    }
  }
  async function authenticate() {
    if (token) return;
    const c = open(profile);
    const result = await send('POST', '/oauth/token', new URLSearchParams({ grant_type: 'password', client_id: c.clientId, client_secret: c.clientSecret, username: c.username, password: c.password }), false);
    if (typeof result.access_token !== 'string' || !result.access_token || result.access_token.length > 8000) fail('FACTUS_AUTH_REJECTED');
    token = result.access_token;
  }
  return { async request(method, path, body, maxBytes) { await authenticate(); return send(method, path, body, true, maxBytes); } };
}
function list(payload) {
  const rows = Array.isArray(payload?.data?.data) ? payload.data.data : Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : null;
  if (!rows || rows.length > 100) fail('FACTUS_LIST_INVALID');
  return rows;
}
function lastPage(payload) { return Number(payload?.pagination?.last_page ?? payload?.data?.last_page ?? payload?.meta?.last_page ?? 1); }
function document(payload) { return payload?.data?.bill || payload?.data?.credit_note || payload?.data?.creditNote || payload?.data?.data?.bill || payload?.data?.data || payload?.data || payload; }
module.exports = { ORIGIN, createTransport, list, lastPage, document, readJson };
