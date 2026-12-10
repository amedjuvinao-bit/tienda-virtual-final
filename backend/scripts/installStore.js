'use strict';

const mongoose = require('mongoose');
const { env } = require('../config/env');
const { parseInstallationArguments, validateInstallationTarget, StoreInstallationError } = require('../services/installation/config');
const { installationModels } = require('../services/installation/modelRegistry');
const { installStore } = require('../services/installation/installStore');

async function run(argv = process.argv.slice(2), environment = process.env) {
  const options = parseInstallationArguments(argv, environment);
  validateInstallationTarget({ ...options, mongoUri: env.mongoUri, environment });
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  const models = installationModels(mongoose);
  try {
    await mongoose.connect(env.mongoUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    return await installStore({ ...options, connection: mongoose.connection, models, environment });
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  run().then(result => {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result.mode === 'verify' && !result.ready) process.exitCode = 1;
  }).catch(error => {
    // Driver errors may include the URI or submitted owner fields. Log only
    // controlled messages; never dump the connection, input or full exception.
    const known = error instanceof StoreInstallationError;
    console.error(`${known ? error.code : 'INSTALLATION_FAILED'}: ${known ? error.message : 'No se completó la instalación. Revisa conectividad, permisos y compatibilidad del servidor sin compartir credenciales.'}`);
    process.exitCode = 1;
  });
}

module.exports = { run };
