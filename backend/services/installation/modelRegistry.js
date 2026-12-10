'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Use the application's schema definitions, including their unique, partial
// and TTL indexes. Do not run migration scripts or drop existing indexes.
function installationModels(mongoose) {
  const directory = path.resolve(__dirname, '../../models');
  for (const filename of fs.readdirSync(directory).filter(name => /^[A-Z].*\.js$/.test(name)).sort()) {
    require(path.join(directory, filename));
  }
  return mongoose.modelNames().sort().map(name => mongoose.model(name));
}

function indexManifest(models) {
  return models.map(model => ({ model: model.modelName, collection: model.collection.name,
    indexes: model.schema.indexes().map(([key, options]) => ({ key, options: { ...options, background: undefined } })),
  }));
}

function manifestFingerprint(models) {
  return createHash('sha256').update(JSON.stringify(indexManifest(models))).digest('hex');
}

async function createInstallationIndexes(models) {
  for (const model of models) {
    await model.createCollection();
    await model.createIndexes();
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

async function missingInstallationIndexes(models) {
  const missing = [];
  for (const model of models) {
    const actual = await model.collection.listIndexes().toArray();
    for (const [key, options] of model.schema.indexes()) {
      const textFields = Object.keys(key).filter(field => key[field] === 'text');
      const weights = Object.fromEntries(textFields.map(field => [field, options.weights?.[field] || 1]));
      const sameKey = index => textFields.length
        ? index.key._fts === 'text' && JSON.stringify(canonical(index.weights || {})) === JSON.stringify(canonical(weights))
        : JSON.stringify(index.key) === JSON.stringify(key);
      const same = actual.some(index => sameKey(index) &&
        (!options.name || index.name === options.name) &&
        Boolean(index.unique) === Boolean(options.unique) &&
        Boolean(index.sparse) === Boolean(options.sparse) &&
        Boolean(index.hidden) === Boolean(options.hidden) &&
        index.expireAfterSeconds === options.expireAfterSeconds &&
        JSON.stringify(canonical(index.partialFilterExpression)) === JSON.stringify(canonical(options.partialFilterExpression)));
      if (!same) missing.push({ model: model.modelName, key });
    }
  }
  return missing;
}

module.exports = { installationModels, indexManifest, manifestFingerprint, createInstallationIndexes, missingInstallationIndexes };
