'use strict';

const crypto = require('node:crypto');
const { USER_ID } = require('./tenantContext.cjs');
const ISSUER = 'tienda-commerce';
const AUDIENCE = 'tienda-saas';
const MAX_AGE_SECONDS = 30;

function bodyHash(body = '') {
  return crypto.createHash('sha256').update(body).digest('hex');
}

function validateServiceSecret(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
    throw new Error('SAAS_SERVICE_SECRET debe contener al menos 32 bytes.');
  }
}

function issueServiceRequest({ jwt, secret, userId, method, path, body = '', now = Date.now }) {
  validateServiceSecret(secret);
  if (!USER_ID.test(userId || '') || !/^\/(?:v1\/tenants)(?:\/|$)/.test(path || '')) throw new Error('Solicitud SaaS inválida.');
  const issuedAt = Math.floor(now() / 1000);
  return jwt.sign({ method, path, bodyHash: bodyHash(body), iat: issuedAt, exp: issuedAt + MAX_AGE_SECONDS }, secret, {
    algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE, subject: userId, jwtid: crypto.randomUUID(),
  });
}

function verifyServiceRequest({ jwt, secret, token, method, path, body = '', now = Date.now }) {
  validateServiceSecret(secret);
  const clockTimestamp = Math.floor(now() / 1000);
  const claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: ISSUER,
    audience: AUDIENCE, maxAge: '30s', clockTimestamp });
  if (!USER_ID.test(claims.sub || '') || typeof claims.jti !== 'string' ||
      !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) || claims.iat > clockTimestamp + 3 ||
      claims.exp <= claims.iat || claims.exp - claims.iat > MAX_AGE_SECONDS ||
      claims.method !== method || claims.path !== path || !/^[a-f\d]{64}$/.test(claims.bodyHash || '') ||
      !crypto.timingSafeEqual(Buffer.from(claims.bodyHash, 'hex'), Buffer.from(bodyHash(body), 'hex'))) {
    throw new Error('Solicitud SaaS no autorizada.');
  }
  return Object.freeze({ userId: claims.sub });
}

module.exports = { ISSUER, AUDIENCE, MAX_AGE_SECONDS, bodyHash, validateServiceSecret, issueServiceRequest, verifyServiceRequest };
