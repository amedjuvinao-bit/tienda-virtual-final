'use strict';

const mongoose = require('mongoose');
const { readConfig } = require('../src/config');
const { createRegistryModels } = require('../src/models');
const { missingRegistryIndexes, applyRegistryIndexes } = require('../src/indexes');

async function main() {
  const mode = process.argv[2] || '--plan';
  if (!['--plan', '--apply', '--verify'].includes(mode) || process.argv.length > 3) throw new Error('Modo de índices inválido.');
  const config = readConfig();
  const connection = mongoose.createConnection(config.mongoUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10_000 });
  try {
    await connection.asPromise();
    const models = createRegistryModels(connection);
    if (mode === '--apply') await applyRegistryIndexes(models);
    const missing = await missingRegistryIndexes(models);
    console.log(JSON.stringify({ mode, ready: missing.length === 0, missing }, null, 2));
    if (mode === '--verify' && missing.length) process.exitCode = 1;
  } finally { await connection.close(); }
}

if (require.main === module) void main().catch(() => { console.error('No se pudieron comprobar los índices SaaS.'); process.exitCode = 1; });
module.exports = { main };
