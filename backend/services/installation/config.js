'use strict';

class StoreInstallationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StoreInstallationError';
    this.code = code;
  }
}

function installationIdentity({ storeId, databaseName }) {
  if (!/^[a-z][a-z0-9-]{2,39}$/.test(storeId || '')) {
    throw new StoreInstallationError('INVALID_STORE_ID', 'Indica un identificador de tienda de 3 a 40 caracteres: letras minúsculas, números y guiones.');
  }
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{2,62}$/.test(databaseName || '') ||
      ['admin', 'config', 'local', 'test'].includes(databaseName.toLowerCase())) {
    throw new StoreInstallationError('INVALID_DATABASE', 'Indica el nombre explícito de una base nueva y exclusiva para la tienda.');
  }
  return { storeId, databaseName };
}

function validateInstallationTarget({ mongoUri, storeId, databaseName, environment = {} }) {
  const identity = installationIdentity({ storeId, databaseName });
  const aliases = ['MONGO_URI', 'MONGODB_URI', 'MONGO_URL', 'DATABASE_URL', 'MONGODB_ATLAS_URI'];
  if (aliases.some(key => environment[key]?.trim() && environment[key].trim() !== mongoUri)) {
    throw new StoreInstallationError('AMBIGUOUS_DATABASE', 'Hay variables de conexión MongoDB con valores diferentes. Usa una sola conexión de destino.');
  }
  const match = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^/?#]+)(?:\?[^#]*)?$/i.exec(mongoUri || '');
  let actualName;
  try { actualName = match && decodeURIComponent(match[1]); } catch { /* Rejected below. */ }
  if (actualName !== identity.databaseName) {
    throw new StoreInstallationError('DATABASE_MISMATCH', 'La conexión debe incluir exactamente la base indicada en --database. No se utilizará una base implícita.');
  }
  return identity;
}

function parseInstallationArguments(argv, environment = {}) {
  const result = { mode: 'plan', storeId: environment.STORE_INSTANCE_ID, databaseName: environment.STORE_DATABASE_NAME };
  const seen = new Set();
  for (const argument of argv) {
    const [key, ...parts] = argument.split('=');
    if (!['--store', '--database', '--apply', '--verify'].includes(key) || seen.has(key) ||
        (['--apply', '--verify'].includes(key) ? parts.length : parts.length !== 1 || !parts[0])) {
      throw new StoreInstallationError('INVALID_ARGUMENTS', 'Usa [--store=IDENTIFICADOR --database=BASE] [--apply | --verify]. Sin --apply solo se consulta.');
    }
    seen.add(key);
    if (key === '--store') result.storeId = parts[0];
    if (key === '--database') result.databaseName = parts[0];
    if (key === '--apply' || key === '--verify') result.mode = key.slice(2);
  }
  if (seen.has('--apply') && seen.has('--verify')) {
    throw new StoreInstallationError('INVALID_ARGUMENTS', '--apply y --verify son excluyentes.');
  }
  installationIdentity(result);
  return result;
}

module.exports = { StoreInstallationError, installationIdentity, validateInstallationTarget, parseInstallationArguments };
