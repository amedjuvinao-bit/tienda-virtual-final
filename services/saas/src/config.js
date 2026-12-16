'use strict';

const { validateServiceSecret } = require('../../../shared/saas/serviceRequest.cjs');

function readConfig(environment = process.env) {
  const mongoUri = String(environment.SAAS_MONGO_URI || '').trim();
  if (!/^mongodb(?:\+srv)?:\/\/[^/]+\/[a-zA-Z0-9_-]+(?:\?|$)/.test(mongoUri)) {
    throw new Error('SAAS_MONGO_URI debe indicar una base explícita y exclusiva para el servicio SaaS.');
  }
  const port = Number(environment.PORT || 5100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválido.');
  const secret = environment.SAAS_SERVICE_SECRET;
  validateServiceSecret(secret);
  return { mongoUri, port, secret, production: environment.NODE_ENV === 'production' };
}

module.exports = { readConfig };
