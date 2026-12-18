'use strict';

const crypto = require('node:crypto');
const { TENANT_ID } = require('./tenantContext.cjs');
const { bodyHash, validateServiceSecret, MAX_AGE_SECONDS } = require('./serviceRequest.cjs');
const AUDIENCE = 'tienda-saas-automation';
const SUBJECT = 'commerce-automation';
function validPath(path) {
  if (path === '/v1/automation/tenants') return true;
  const cursor = /^\/v1\/automation\/tenants\?after=(.*)$/.exec(path || '');
  if (cursor) return TENANT_ID.test(cursor[1]);
  const permit = /^\/v1\/automation\/tenants\/(.*)\/permit$/.exec(path || '');
  return Boolean(permit && TENANT_ID.test(permit[1]));
}
function issueAutomationRequest({ jwt, secret, path, now = Date.now }) {
  validateServiceSecret(secret);
  if (!validPath(path)) throw new Error('INVALID_AUTOMATION_REQUEST');
  const iat = Math.floor(now() / 1000);
  return jwt.sign({ method: 'GET', path, bodyHash: bodyHash(''), iat, exp: iat + MAX_AGE_SECONDS }, secret, {
    algorithm: 'HS256', issuer: 'tienda-commerce', audience: AUDIENCE, subject: SUBJECT, jwtid: crypto.randomUUID(),
  });
}
function verifyAutomationRequest({ jwt, secret, token, method, path, body = '', now = Date.now }) {
  validateServiceSecret(secret);
  const clockTimestamp = Math.floor(now() / 1000);
  const c = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'tienda-commerce', audience: AUDIENCE,
    subject: SUBJECT, maxAge: '30s', clockTimestamp });
  if (method !== 'GET' || !validPath(path) || c.method !== method || c.path !== path ||
      typeof c.jti !== 'string' || !Number.isInteger(c.iat) || !Number.isInteger(c.exp) ||
      c.iat > clockTimestamp + 3 || c.exp <= c.iat || c.exp - c.iat > MAX_AGE_SECONDS ||
      c.bodyHash !== bodyHash(body) || c.bodyHash !== bodyHash('')) throw new Error('INVALID_AUTOMATION_REQUEST');
  return Object.freeze({ principal: SUBJECT });
}
module.exports = { issueAutomationRequest, verifyAutomationRequest };
