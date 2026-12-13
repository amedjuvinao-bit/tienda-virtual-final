#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { auditFreeHosting, verifyExportedArchives } = require('../services/freeHostingPreparation');

async function main(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--help')) {
    process.stdout.write('Consulta sin escrituras: node scripts/prepareFreeHosting.js --audit\nVerificar copias descargadas, sin conectar a MongoDB: node scripts/prepareFreeHosting.js --inventory=RUTA_JSON --verify-exports=CARPETA\nNo cambia el alojamiento, elimina discos, cobra, envía correos ni inicia respaldos.\n');
    return;
  }
  if (args.length === 2 && args.some(arg => arg.startsWith('--inventory=')) && args.some(arg => arg.startsWith('--verify-exports='))) {
    const input = args.find(arg => arg.startsWith('--inventory=')).slice('--inventory='.length);
    const directory = args.find(arg => arg.startsWith('--verify-exports=')).slice('--verify-exports='.length);
    if (!input || !directory) throw new Error('INVALID_ARGUMENTS');
    const inventory = JSON.parse(await fs.promises.readFile(input, 'utf8'));
    const result = await verifyExportedArchives(inventory, directory);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = result.exportedFilesVerified ? 0 : 2;
    return;
  }
  if (args.length !== 1 || args[0] !== '--audit') throw new Error('INVALID_ARGUMENTS');
  const mongoose = require('mongoose');
  const { env } = require('../config/env');
  if (!env.mongoUri || !path.isAbsolute(process.env.BACKUP_DIRECTORY || '')) throw new Error('CONFIGURATION_REQUIRED');
  const connection = await mongoose.createConnection(env.mongoUri, {
    autoIndex: false, autoCreate: false, maxPoolSize: 1, serverSelectionTimeoutMS: 10000,
  }).asPromise();
  try {
    const result = await auditFreeHosting({ connection,
      uploadsDirectory: path.resolve(__dirname, '../uploads'),
      imageDirectory: '/opt/store-legacy-uploads', backupDirectory: process.env.BACKUP_DIRECTORY,
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = result.assessment.readyForPlanChange ? 0 : 2;
  } finally { await connection.close(); }
}

if (require.main === module) main(process.argv.slice(2)).catch(() => {
  // Driver and network errors can include a Mongo URI. Never print them.
  process.stderr.write('No se pudo completar la preparación. Revisa argumentos, conexión y permisos de lectura. No se modificó la tienda.\n');
  process.exitCode = 1;
});
module.exports = { main };
