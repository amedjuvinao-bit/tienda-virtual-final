'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const storage = new AsyncLocalStorage();
function withInvoiceEnvironment(environment, work) {
  if (!['sandbox', 'production'].includes(environment)) throw new Error('INVALID_FISCAL_READ_ENVIRONMENT');
  return storage.run(environment, async () => await work());
}
function invoiceEnvironmentFilter() {
  const environment = storage.getStore();
  return !environment ? null : { 'dianResponse.environment': environment === 'production' ? '1' : { $ne: '1' } };
}
function currentInvoiceEnvironment() { return storage.getStore(); }
module.exports = { withInvoiceEnvironment, invoiceEnvironmentFilter, currentInvoiceEnvironment };
