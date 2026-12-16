'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Types } = require('mongoose');
const { createTenantContext, requireTenantContext, tenantFilter, tenantDocument, tenantUpdate, tenantPipeline, tenantIndex } = require('../../../shared/saas/tenantContext.cjs');
const context = createTenantContext({ tenantId: randomUUID(), userId: 'a'.repeat(24), membershipId: randomUUID(), role: 'owner' });

test('el contexto es obligatorio, inmutable y no se puede reconstruir desde JSON del navegador', () => {
  assert.equal(Object.isFrozen(context), true);
  for (const fake of [null, {}, { ...context }, JSON.parse(JSON.stringify(context))]) {
    assert.throws(() => tenantFilter(fake), { code: 'TENANT_CONTEXT_REQUIRED' });
  }
  assert.throws(() => { context.tenantId = randomUUID(); }, TypeError);
  assert.equal(requireTenantContext(context), context);
  assert.throws(() => createTenantContext({ ...context, role: 'superadmin' }), { code: 'INVALID_TENANT_CONTEXT' });
});

test('las consultas conservan el filtro exterior y los tipos BSON', () => {
  const id = new Types.ObjectId();
  const filter = tenantFilter(context, { $or: [{ _id: id }, { code: 'A' }] });
  assert.deepEqual(filter.$and[0], { tenantId: context.tenantId });
  assert.equal(filter.$and[1].$or[0]._id.toHexString(), id.toHexString());
  assert.deepEqual(tenantDocument(context, { name: 'Producto' }), { tenantId: context.tenantId, name: 'Producto' });
});

test('rechaza intentos de sustituir el negocio, operadores de JavaScript y contaminación de prototipos', () => {
  for (const filter of [{ tenantId: randomUUID() }, { $or: [{ tenantId: randomUUID() }, {}] },
    { 'profile.tenantId': randomUUID() }, { $where: 'return true' }, JSON.parse('{"__proto__":{"tenantId":"x"}}')]) {
    assert.throws(() => tenantFilter(context, filter), { code: 'TENANT_SCOPE_OVERRIDE' });
  }
  assert.throws(() => tenantDocument(context, { tenantId: context.tenantId }), { code: 'TENANT_SCOPE_OVERRIDE' });
});

test('las actualizaciones no pueden cambiar negocio, identidad ni reemplazar documentos', () => {
  assert.deepEqual(tenantUpdate(context, { $set: { name: 'Nuevo' }, $inc: { stock: 1 } }), {
    $set: { name: 'Nuevo' }, $inc: { stock: 1 }, $setOnInsert: { tenantId: context.tenantId },
  });
  for (const update of [{ $set: { tenantId: randomUUID() } }, { $unset: { tenantId: '' } },
    { $set: { _id: 'otro' } }, { $rename: { tenantId: 'oldTenantId' } }, { name: 'Reemplazo' }, [{ $set: { name: 'X' } }]]) {
    assert.throws(() => tenantUpdate(context, update));
  }
});

test('las agregaciones empiezan por negocio y bloquean accesos a otras colecciones y escrituras', () => {
  const pipeline = [{ $match: { status: 'paid' } }, { $group: { _id: '$status', count: { $sum: 1 } } }];
  assert.deepEqual(tenantPipeline(context, pipeline)[0], { $match: { tenantId: context.tenantId } });
  for (const operator of ['$lookup', '$unionWith', '$graphLookup', '$out', '$merge', '$documents', '$facet', '$search']) {
    assert.throws(() => tenantPipeline(context, [{ [operator]: {} }]), { code: 'TENANT_PIPELINE_UNSUPPORTED' });
  }
  assert.throws(() => tenantPipeline(context, [{ $group: { _id: null, value: { $accumulator: {} } } }]), { code: 'TENANT_SCOPE_OVERRIDE' });
});

test('los índices únicos se componen por negocio y no convierten índices TTL o _id automáticamente', () => {
  assert.deepEqual(tenantIndex({ sku: 1 }, { unique: true }), { key: { tenantId: 1, sku: 1 }, options: { unique: true } });
  for (const [key, options] of [[{ _id: 1 }, {}], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }], [{ tenantId: 1 }, {}]]) {
    assert.throws(() => tenantIndex(key, options), { code: 'TENANT_INDEX_INVALID' });
  }
});
