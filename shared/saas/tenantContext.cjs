'use strict';

const contexts = new WeakSet();
const TENANT_ID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;
const USER_ID = /^[a-f\d]{24}$/;
const ROLES = Object.freeze(['owner', 'admin', 'member']);

class TenantAccessError extends Error {
  constructor(code, message = 'No tienes acceso a este negocio.', status = 403) {
    super(message);
    this.name = 'TenantAccessError';
    this.code = code;
    this.status = status;
  }
}

function createTenantContext({ tenantId, userId, membershipId, role } = {}) {
  if (!TENANT_ID.test(tenantId || '') || !USER_ID.test(userId || '') ||
      !TENANT_ID.test(membershipId || '') || !ROLES.includes(role)) {
    throw new TenantAccessError('INVALID_TENANT_CONTEXT');
  }
  const context = Object.freeze({ tenantId, userId, membershipId, role });
  contexts.add(context);
  return context;
}

function requireTenantContext(context) {
  if (!context || !contexts.has(context)) throw new TenantAccessError('TENANT_CONTEXT_REQUIRED');
  return context;
}

function plainObject(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function copyMongoValue(value) {
  if (Array.isArray(value)) return value.map(copyMongoValue);
  if (plainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyMongoValue(item)]));
  if (value instanceof Date) return new Date(value);
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  // Keep BSON values (ObjectId, Decimal128) intact: structuredClone strips
  // their prototype and changes the meaning of MongoDB queries.
  return value;
}

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor', '$where', '$function', '$accumulator']);
function validateInput(value, { rejectTenantId = true, depth = 0 } = {}) {
  if (depth > 20) throw new TenantAccessError('TENANT_INPUT_TOO_DEEP', 'Consulta demasiado compleja.', 400);
  if (Array.isArray(value)) {
    for (const item of value) validateInput(item, { rejectTenantId, depth: depth + 1 });
  } else if (plainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (UNSAFE_KEYS.has(key) || (rejectTenantId && key.split('.').includes('tenantId'))) {
        throw new TenantAccessError('TENANT_SCOPE_OVERRIDE', 'El negocio se determina en el servidor.', 400);
      }
      validateInput(item, { rejectTenantId, depth: depth + 1 });
    }
  } else if (typeof value === 'function') {
    throw new TenantAccessError('TENANT_INPUT_INVALID', 'Consulta inválida.', 400);
  }
}

function tenantFilter(context, filter = {}) {
  const { tenantId } = requireTenantContext(context);
  if (!plainObject(filter)) throw new TenantAccessError('TENANT_FILTER_INVALID', 'Consulta inválida.', 400);
  validateInput(filter);
  return { $and: [{ tenantId }, copyMongoValue(filter)] };
}

function tenantDocument(context, document) {
  const { tenantId } = requireTenantContext(context);
  if (!plainObject(document)) throw new TenantAccessError('TENANT_DOCUMENT_INVALID', 'Registro inválido.', 400);
  validateInput(document);
  return { ...copyMongoValue(document), tenantId };
}

const UPDATE_OPERATORS = new Set(['$set', '$unset', '$inc', '$min', '$max', '$push', '$pull', '$addToSet', '$setOnInsert', '$currentDate']);
function tenantUpdate(context, update) {
  const { tenantId } = requireTenantContext(context);
  if (!plainObject(update) || !Object.keys(update).length) {
    throw new TenantAccessError('TENANT_UPDATE_INVALID', 'Actualización inválida.', 400);
  }
  validateInput(update);
  for (const [operator, fields] of Object.entries(update)) {
    if (!UPDATE_OPERATORS.has(operator) || !plainObject(fields) ||
        Object.keys(fields).some(key => key.split('.')[0] === '_id')) {
      throw new TenantAccessError('TENANT_UPDATE_INVALID', 'Actualización inválida.', 400);
    }
  }
  const result = copyMongoValue(update);
  result.$setOnInsert = { ...result.$setOnInsert, tenantId };
  return result;
}

const READ_STAGES = new Set(['$match', '$sort', '$skip', '$limit', '$count', '$project', '$group', '$unwind', '$addFields', '$set']);
function tenantPipeline(context, pipeline = []) {
  requireTenantContext(context);
  if (!Array.isArray(pipeline)) throw new TenantAccessError('TENANT_PIPELINE_INVALID', 'Consulta inválida.', 400);
  for (const stage of pipeline) {
    if (!plainObject(stage) || Object.keys(stage).length !== 1 || !READ_STAGES.has(Object.keys(stage)[0])) {
      throw new TenantAccessError('TENANT_PIPELINE_UNSUPPORTED', 'Esta operación requiere un adaptador con aislamiento explícito.', 400);
    }
    validateInput(stage);
  }
  return [{ $match: { tenantId: context.tenantId } }, ...copyMongoValue(pipeline)];
}

function tenantIndex(key, options = {}) {
  if (!plainObject(key) || !Object.keys(key).length || '_id' in key || 'tenantId' in key || options.expireAfterSeconds !== undefined) {
    throw new TenantAccessError('TENANT_INDEX_INVALID', 'El índice requiere una definición específica.', 400);
  }
  return { key: { tenantId: 1, ...key }, options: { ...options } };
}

module.exports = { TENANT_ID, USER_ID, ROLES, TenantAccessError, createTenantContext, requireTenantContext,
  tenantFilter, tenantDocument, tenantUpdate, tenantPipeline, tenantIndex };
