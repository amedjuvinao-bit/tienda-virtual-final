'use strict';

const { AsyncLocalStorage, AsyncResource } = require('node:async_hooks');
const { TENANT_ID, TenantAccessError, requireTenantContext } = require('../../../shared/saas/tenantContext.cjs');
const { requireAutomationContext } = require('../../../shared/saas/automationContext.cjs');
const storage = new AsyncLocalStorage();
const enabled = String(process.env.SAAS_CATALOG_ENABLED || 'false').trim() === 'true';

function catalogTenancyEnabled() { return enabled; }
function currentTenant() { return requireTenantContext(storage.getStore()); }
function runWithTenant(context, callback) { return storage.run(requireTenantContext(context), async () => await callback()); }
function runWithAutomation(context, callback) { return storage.run(requireAutomationContext(context), async () => await callback()); }
function persistenceTenant() {
  const context = storage.getStore();
  if (context?.principal === 'commerce-automation') return requireAutomationContext(context);
  return requireTenantContext(context);
}
function bindTenantCallback(callback) { return enabled ? AsyncResource.bind(callback) : callback; }

function checkScopeFields(value, tenantId) {
  if (Array.isArray(value)) { value.forEach(item => checkScopeFields(item, tenantId)); return; }
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return;
  for (const [key, item] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor', '$where', '$function', '$accumulator'].includes(key)) throw new TenantAccessError('UNSAFE_TENANT_QUERY');
    if (key.split('.').includes('tenantId') && item !== tenantId) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
    checkScopeFields(item, tenantId);
  }
}

function counterKey(value, context) {
  if (typeof value !== 'string') throw new TenantAccessError('INVALID_TENANT_COUNTER');
  const separator = value.indexOf('::');
  if (separator >= 0 && TENANT_ID.test(value.slice(0, separator))) {
    if (value.slice(0, separator) !== context.tenantId) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
    return value;
  }
  return `${context.tenantId}::${value}`;
}

function scopeFilter(filter, modelName) {
  const context = persistenceTenant();
  checkScopeFields(filter, context.tenantId);
  if (modelName === 'Counter' && filter._id !== undefined) filter = { ...filter, _id: counterKey(filter._id, context) };
  const fiscal = modelName === 'ElectronicInvoice' ? require('../factus/readScope').invoiceEnvironmentFilter() : null;
  return { $and: [{ tenantId: context.tenantId }, ...(fiscal ? [fiscal] : []), filter] };
}

function scopeDocument(document, modelName) {
  const context = persistenceTenant();
  if (document.tenantId && document.tenantId !== context.tenantId) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
  if (document.isNew === false && !document.tenantId) throw new TenantAccessError('UNMIGRATED_TENANT_DOCUMENT');
  document.tenantId = context.tenantId;
  if (document.isNew === false) document.$where = { ...document.$where, tenantId: context.tenantId };
  if (modelName === 'Counter') document._id = counterKey(document._id, context);
}

function scopeUpdate(update, modelName, { upsert = false } = {}) {
  const context = persistenceTenant();
  if (!update) throw new TenantAccessError('TENANT_UPDATE_UNSUPPORTED');
  if (Array.isArray(update)) {
    if (upsert) throw new TenantAccessError('TENANT_UPDATE_UNSUPPORTED');
    for (const stage of update) {
      if (!stage || Object.keys(stage).length !== 1) throw new TenantAccessError('TENANT_UPDATE_UNSUPPORTED');
      const [operator] = Object.keys(stage);
      if (!['$set', '$addFields', '$unset'].includes(operator)) throw new TenantAccessError('TENANT_UPDATE_UNSUPPORTED');
      const fields = operator === '$unset' ? (Array.isArray(stage[operator]) ? stage[operator] : [stage[operator]]) : Object.keys(stage[operator] || {});
      if (fields.some(field => typeof field !== 'string' || ['tenantId', '_id'].includes(field.split('.')[0]))) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
      checkScopeFields(stage, context.tenantId);
    }
    return update;
  }
  checkScopeFields(update, context.tenantId);
  const result = Object.keys(update).some(key => key.startsWith('$')) ? update : { $set: update };
  const allowed = new Set(['$set', '$setOnInsert', '$unset', '$inc', '$min', '$max', '$push', '$pull', '$addToSet', '$currentDate']);
  for (const [operator, fields] of Object.entries(result)) {
    if (!allowed.has(operator) || !fields || typeof fields !== 'object' || Array.isArray(fields)) throw new TenantAccessError('TENANT_UPDATE_UNSUPPORTED');
    for (const key of Object.keys(fields)) {
      if (key.split('.').includes('tenantId')) {
        if (operator !== '$setOnInsert' || key !== 'tenantId' || fields[key] !== context.tenantId) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
      }
      if (key === '_id') {
        if (operator !== '$setOnInsert' || modelName !== 'Counter') throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
        fields[key] = counterKey(fields[key], context);
      }
    }
  }
  result.$setOnInsert = { ...result.$setOnInsert, tenantId: context.tenantId };
  return result;
}

function scopePipeline(stages, prepend = true, lookups = []) {
  const { tenantId } = persistenceTenant();
  const forbidden = new Set(['$unionWith', '$graphLookup', '$out', '$merge', '$documents', '$search', '$searchMeta', '$geoNear', '$collStats', '$indexStats', '$currentOp', '$changeStream']);
  for (const stage of stages) {
    if (!stage || Object.keys(stage).length !== 1 || forbidden.has(Object.keys(stage)[0])) throw new TenantAccessError('TENANT_PIPELINE_UNSUPPORTED');
    if (stage.$lookup) {
      // Joins are explicitly allowed by the model; both sides require ownership.
      if (!['inventorystocks', ...lookups].includes(stage.$lookup.from) || !Array.isArray(stage.$lookup.pipeline) || stage.$lookup.localField || stage.$lookup.foreignField) throw new TenantAccessError('TENANT_LOOKUP_UNSUPPORTED');
      scopePipeline(stage.$lookup.pipeline, true, lookups);
    } else if (stage.$facet) {
      for (const pipeline of Object.values(stage.$facet)) scopePipeline(pipeline, false, lookups);
    } else checkScopeFields(stage, tenantId);
  }
  if (prepend) stages.unshift({ $match: { tenantId } });
  return stages;
}

function installTenantScope(schema, { modelName, lookups = [] }) {
  if (!enabled) return;
  schema.add({ tenantId: { type: String, required: true, immutable: true, match: TENANT_ID } });
  schema.pre('validate', function () { scopeDocument(this, modelName); });
  schema.pre('save', function () { scopeDocument(this, modelName); });
  schema.pre('deleteOne', { document: true, query: false }, function () { scopeDocument(this, modelName); });
  for (const method of ['find', 'findOne', 'findOneAndUpdate', 'findOneAndDelete', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'countDocuments', 'distinct']) {
    schema.pre(method, { query: true, document: false }, function () {
      this.setQuery(scopeFilter(this.getFilter(), modelName));
      if (['findOneAndUpdate', 'updateOne', 'updateMany'].includes(method)) this.setUpdate(scopeUpdate(this.getUpdate(), modelName, this.getOptions()));
    });
  }
  for (const method of ['estimatedDocumentCount', 'replaceOne', 'findOneAndReplace']) {
    schema.pre(method, function () { throw new TenantAccessError('TENANT_OPERATION_UNSUPPORTED'); });
  }
  schema.pre('aggregate', function () {
    scopePipeline(this.pipeline(), true, lookups);
    const fiscal = modelName === 'ElectronicInvoice' ? require('../factus/readScope').invoiceEnvironmentFilter() : null;
    if (fiscal) this.pipeline().unshift({ $match: fiscal });
  });
  schema.pre('insertMany', function (documents) { for (const doc of documents) scopeDocument(doc, modelName); });
  schema.pre('bulkWrite', function (operations) {
    persistenceTenant();
    for (const operation of operations) {
      const [name] = Object.keys(operation);
      const value = operation[name];
      if (name === 'insertOne') scopeDocument(value.document, modelName);
      else if (['updateOne', 'updateMany', 'deleteOne', 'deleteMany'].includes(name)) {
        value.filter = scopeFilter(value.filter || {}, modelName);
        if (value.update) value.update = scopeUpdate(value.update, modelName, value);
      } else throw new TenantAccessError('TENANT_OPERATION_UNSUPPORTED');
    }
  });
}

function finalizeTenantIndexes(schema, { singleton = false } = {}) {
  if (!enabled) return;
  const definitions = schema.indexes().map(([key, options]) => [{ ...key }, { ...options }]);
  const visited = new WeakSet();
  function clearPathIndexes(current) {
    if (visited.has(current)) return;
    visited.add(current);
    current.clearIndexes();
    current.eachPath((name, field) => { field.index(false); if (field.schema) clearPathIndexes(field.schema); });
  }
  clearPathIndexes(schema);
  for (const [key, options] of definitions) {
    if (options.expireAfterSeconds !== undefined) { schema.index(key, options); continue; }
    if ('_id' in key && Object.keys(key).length === 1) throw new Error('El índice _id requiere revisión explícita.');
    if (options.sparse) {
      // tenantId is always present; preserve omission of optional original fields.
      delete options.sparse;
      options.partialFilterExpression = { $or: Object.keys(key).map(field => ({ [field]: { $exists: true } })) };
    }
    schema.index({ tenantId: 1, ...key }, { ...options, ...(options.name ? { name: `tenant_${options.name}` } : {}) });
  }
  schema.index({ tenantId: 1 }, { name: 'tenant_scope_v1', ...(singleton ? { unique: true } : {}) });
}

module.exports = { catalogTenancyEnabled, currentScope: persistenceTenant, currentTenant, runWithTenant, runWithAutomation, bindTenantCallback, installTenantScope, finalizeTenantIndexes };
