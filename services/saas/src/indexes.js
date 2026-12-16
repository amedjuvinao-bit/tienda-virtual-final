'use strict';

function stable(value) {
  if (Array.isArray(value)) return JSON.stringify(value.map(item => JSON.parse(stable(item))));
  if (value && typeof value === 'object') return JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key => [key, JSON.parse(stable(value[key]))])));
  return JSON.stringify(value);
}

async function missingRegistryIndexes(models) {
  const missing = [];
  for (const model of Object.values(models)) {
    let actual;
    try { actual = await model.collection.listIndexes().toArray(); }
    catch (error) { if (error.code !== 26) throw error; actual = []; }
    for (const [key, options] of model.schema.indexes()) {
      const present = actual.some(index => index.name === options.name &&
        JSON.stringify(index.key) === JSON.stringify(key) && Boolean(index.unique) === Boolean(options.unique) &&
        stable(index.partialFilterExpression || {}) === stable(options.partialFilterExpression || {}));
      if (!present) missing.push({ collection: model.collection.name, key, options });
    }
  }
  return missing;
}

async function applyRegistryIndexes(models) {
  // No syncIndexes/dropIndexes: existing indexes are never removed by this tool.
  for (const model of Object.values(models)) await model.createIndexes();
  const missing = await missingRegistryIndexes(models);
  if (missing.length) throw new Error('No se pudieron verificar los índices SaaS.');
}

async function assertRegistryReady(connection, models) {
  const hello = await connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('El registro SaaS requiere MongoDB con transacciones.');
  if ((await missingRegistryIndexes(models)).length) throw new Error('Faltan índices SaaS. Revisa indexes:plan y ejecuta indexes:apply en la base del servicio.');
}

module.exports = { missingRegistryIndexes, applyRegistryIndexes, assertRegistryReady };
