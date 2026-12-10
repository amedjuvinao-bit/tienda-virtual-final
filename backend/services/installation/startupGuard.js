'use strict';

const { installationIdentity, StoreInstallationError } = require('./config');
const INSTALLATION_COLLECTION = '_store_installations';
const INSTALLATION_VERSION = 1;

async function assertStoreInstallationReady(connection, environment = process.env) {
  const mode = environment.STORE_INSTANCE_MODE || 'legacy';
  if (mode === 'legacy') return;
  if (mode !== 'fresh') throw new StoreInstallationError('INVALID_INSTANCE_MODE', 'STORE_INSTANCE_MODE debe ser legacy o fresh.');
  if (['1', 'true', 'yes', 'on'].includes(String(environment.ALLOW_LEGACY_ADMIN_AUTH || '').trim().toLowerCase())) {
    throw new StoreInstallationError('LEGACY_AUTH_NOT_ALLOWED', 'Una instalación nueva debe usar su propio propietario. Desactiva ALLOW_LEGACY_ADMIN_AUTH.');
  }
  const identity = installationIdentity({ storeId: environment.STORE_INSTANCE_ID, databaseName: environment.STORE_DATABASE_NAME });
  if (environment.BACKUP_DB_NAME && environment.BACKUP_DB_NAME !== identity.databaseName) {
    throw new StoreInstallationError('BACKUP_DATABASE_MISMATCH', 'BACKUP_DB_NAME debe corresponder a la base de esta tienda.');
  }
  if (connection.name !== identity.databaseName) {
    throw new StoreInstallationError('DATABASE_MISMATCH', 'La base conectada no corresponde a STORE_DATABASE_NAME.');
  }
  const record = await connection.db.collection(INSTALLATION_COLLECTION).findOne({ _id: 'initial' });
  if (!record || record.status !== 'completed' || record.storeId !== identity.storeId ||
      record.databaseName !== identity.databaseName || record.version !== INSTALLATION_VERSION) {
    throw new StoreInstallationError('INSTALLATION_REQUIRED', 'Completa y verifica store:install en la base nueva antes de iniciar esta tienda.');
  }
}

module.exports = { INSTALLATION_COLLECTION, INSTALLATION_VERSION, assertStoreInstallationReady };
