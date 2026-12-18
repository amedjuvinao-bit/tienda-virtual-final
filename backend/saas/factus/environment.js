'use strict';
const { fail } = require('./policy');
const ORIGINS = Object.freeze({ sandbox: 'https://api-sandbox.factus.com.co', production: 'https://api.factus.com.co' });
function environmentOf(value) {
  if (!Object.hasOwn(ORIGINS, value)) fail('FACTUS_ENVIRONMENT_INVALID', 'Selecciona Sandbox o Producción.', 400);
  return value;
}
function taskEnvironmentFilter(environment) {
  return environmentOf(environment) === 'production' ? { fiscalEnvironment: 'production' } :
    { $or: [{ fiscalEnvironment: 'sandbox' }, { fiscalEnvironment: { $exists: false } }] };
}
function assertProductionPayment(profile, evidence) {
  if (profile.environment !== 'production') return;
  if (!profile.productionActivatedAt || !evidence?.createdAt || new Date(evidence.createdAt) < new Date(profile.productionActivatedAt)) {
    fail('FACTUS_PRODUCTION_NEW_PAYMENT_REQUIRED', 'Producción solo admite pagos registrados después de su activación. Los pagos de prueba conservan su entorno.');
  }
}
module.exports = { ORIGINS, environmentOf, taskEnvironmentFilter, assertProductionPayment };
