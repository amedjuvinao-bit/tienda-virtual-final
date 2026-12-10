'use strict';

const { randomUUID } = require('node:crypto');
const { StoreInstallationError, installationIdentity } = require('./config');
const { INSTALLATION_COLLECTION, INSTALLATION_VERSION } = require('./startupGuard');
const { buildFreshStoreSettings, buildMainBranch, buildTechnicalGeography } = require('./defaults');
const { manifestFingerprint, createInstallationIndexes, missingInstallationIndexes } = require('./modelRegistry');

async function populatedCollections(db, session) {
  const collections = await db.listCollections({}, { nameOnly: false }).toArray();
  const populated = [];
  for (const collection of collections) {
    if (collection.name === INSTALLATION_COLLECTION || collection.name.startsWith('system.')) continue;
    if (collection.type !== 'collection' || await db.collection(collection.name).findOne({}, { projection: { _id: 1 }, session })) {
      populated.push(collection.name);
    }
  }
  return populated;
}

function validateOwnerInput(environment, AdminUser) {
  const username = String(environment.ADMIN_OWNER_USERNAME || '').trim().toLowerCase();
  const email = String(environment.ADMIN_OWNER_EMAIL || '').trim().toLowerCase();
  const password = String(environment.ADMIN_OWNER_PASSWORD || '');
  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(username)) {
    throw new StoreInstallationError('INVALID_OWNER', 'Configura ADMIN_OWNER_USERNAME con al menos 3 caracteres válidos.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    throw new StoreInstallationError('INVALID_OWNER', 'Configura ADMIN_OWNER_EMAIL con el correo del nuevo propietario.');
  }
  if (AdminUser.getPasswordPolicyError(password)) {
    throw new StoreInstallationError('INVALID_OWNER_PASSWORD', 'Configura ADMIN_OWNER_PASSWORD según la política del panel: mínimo 10 caracteres, mayúscula, minúscula, número y símbolo.');
  }
  return { username, email, password };
}

function checkIdentity(record, identity, fingerprint) {
  if (record.storeId !== identity.storeId || record.databaseName !== identity.databaseName ||
      record.version !== INSTALLATION_VERSION || record.fingerprint !== fingerprint) {
    throw new StoreInstallationError('DIFFERENT_INSTALLATION', 'La base pertenece a otra instalación o versión. El instalador no puede convertirla ni actualizarla.');
  }
}

async function verifyCompletedInstallation({ record, connection, models }) {
  const get = name => models.find(model => model.modelName === name);
  const owner = await get('AdminUser').findById(record.ownerId).select('_id').lean();
  const branch = await get('Branch').findById(record.branchId).select('_id').lean();
  const settings = await get('SiteSettings').findById(record.settingsId).select('theme.contentProfile').lean();
  let missingIndexes;
  try { missingIndexes = await missingInstallationIndexes(models); }
  catch (error) {
    if (error.code !== 26) throw error;
    missingIndexes = [{ model: 'missing-collection' }];
  }
  const ready = Boolean(owner && branch && settings?.theme?.contentProfile === 'clean' && !missingIndexes.length);
  return { mode: 'verify', status: 'completed', storeId: record.storeId,
    databaseName: connection.name, version: record.version, ready, missingIndexes };
}

async function installStore({ connection, models, storeId, databaseName, mode = 'plan', environment = {} }) {
  const identity = installationIdentity({ storeId, databaseName });
  if (!['plan', 'apply', 'verify'].includes(mode)) throw new StoreInstallationError('INVALID_MODE', 'Modo de instalación inválido.');
  if (connection.name !== databaseName) throw new StoreInstallationError('DATABASE_MISMATCH', 'La base conectada no coincide con el destino indicado.');
  const db = connection.db;
  const control = db.collection(INSTALLATION_COLLECTION);
  const fingerprint = manifestFingerprint(models);
  const record = await control.findOne({ _id: 'initial' });
  if (record) {
    checkIdentity(record, identity, fingerprint);
    if (record.status === 'completed') {
      const result = await verifyCompletedInstallation({ record, connection, models });
      if (mode === 'apply' && !result.ready) throw new StoreInstallationError('INSTALLATION_DRIFT', 'La instalación existente requiere revisión; no se modificará al repetir el comando.');
      return result;
    }
    if (record.status !== 'failed') throw new StoreInstallationError('INSTALLATION_LOCKED', 'Hay una instalación en curso o interrumpida. Revisa su estado antes de volver a ejecutarla.');
  }
  const foreignRecords = await control.find({ _id: { $ne: 'initial' } }).limit(1).toArray();
  const populated = await populatedCollections(db);
  if (foreignRecords.length || populated.length) {
    throw new StoreInstallationError('DATABASE_NOT_EMPTY', 'La base ya contiene datos. Selecciona una base nueva: el instalador no borra ni modifica tiendas existentes.');
  }
  if (mode === 'verify') return { mode, status: 'not-installed', ...identity, ready: false };
  const hello = await db.admin().command({ hello: 1 });
  const transactionsAvailable = Boolean(hello.setName || hello.msg === 'isdbgrid');
  if (mode === 'plan') return { mode, status: 'empty', ...identity, transactionsAvailable,
    collections: models.length, indexes: models.reduce((count, model) => count + model.schema.indexes().length, 0),
    requiredOwnerVariables: ['ADMIN_OWNER_USERNAME', 'ADMIN_OWNER_EMAIL', 'ADMIN_OWNER_PASSWORD'] };
  if (!transactionsAvailable) throw new StoreInstallationError('TRANSACTIONS_REQUIRED', 'La instalación necesita MongoDB con transacciones: replica set o Atlas.');

  const get = name => models.find(model => model.modelName === name);
  const ownerInput = validateOwnerInput(environment, get('AdminUser'));
  const geography = buildTechnicalGeography();
  const token = randomUUID();
  const initial = { _id: 'initial', ...identity, version: INSTALLATION_VERSION, fingerprint,
    status: 'running', token, startedAt: new Date() };
  try {
    if (record) {
      const { _id, ...retryRecord } = initial;
      const acquired = await control.updateOne({ _id: 'initial', status: 'failed', token: record.token }, { $set: retryRecord });
      if (acquired.matchedCount !== 1) throw new StoreInstallationError('INSTALLATION_LOCKED', 'Otro proceso adquirió la instalación.');
    } else {
      await control.insertOne(initial);
    }
  } catch (error) {
    if (error.code === 11000) throw new StoreInstallationError('INSTALLATION_LOCKED', 'Otro proceso adquirió la instalación.');
    throw error;
  }

  try {
    if ((await populatedCollections(db)).length) throw new StoreInstallationError('DATABASE_CHANGED', 'La base recibió datos durante la revisión. Se detuvo la instalación.');
    // Index creation is intentionally outside the data transaction. Failed
    // attempts may leave empty collections/indexes, never partial shop data.
    await createInstallationIndexes(models);
    const missingIndexes = await missingInstallationIndexes(models);
    if (missingIndexes.length) throw new StoreInstallationError('INDEX_VERIFICATION_FAILED', 'No se pudieron verificar todos los índices requeridos.');
    await connection.transaction(async session => {
      if ((await populatedCollections(db, session)).length) throw new StoreInstallationError('DATABASE_CHANGED', 'La base dejó de estar vacía. Se canceló la instalación.');
      const roles = await get('AdminRole').create(get('AdminRole').getDefaultRoles(), { session, ordered: true });
      const [branch] = await get('Branch').create([buildMainBranch()], { session });
      const [settings] = await get('SiteSettings').create([buildFreshStoreSettings()], { session });
      const role = roles.find(item => item.code === 'owner');
      const owner = new (get('AdminUser'))({
        firstName: 'Propietario', lastName: 'Principal', username: ownerInput.username, email: ownerInput.email,
        role: 'owner', roleRef: role._id, permissions: role.permissions,
        status: 'active', active: true, emailVerified: false,
        branches: [{ branch: branch._id, branchName: branch.name, branchCode: branch.code,
          isDefault: true, canSell: true, canManageInventory: true, canInvoice: false }],
        defaultBranch: branch._id, notes: 'Propietario inicial de la instalación independiente.',
      });
      await owner.setPassword(ownerInput.password, { mustChangePassword: true });
      await owner.save({ session });
      await get('Country').insertMany(geography.countries, { session, ordered: true });
      await get('Region').insertMany(geography.regions, { session, ordered: true });
      await get('City').insertMany(geography.cities, { session, ordered: true });
      const completed = await control.updateOne({ _id: 'initial', status: 'running', token }, {
        $set: { status: 'completed', completedAt: new Date(), ownerId: owner._id, branchId: branch._id, settingsId: settings._id },
      }, { session });
      if (completed.matchedCount !== 1) throw new StoreInstallationError('INSTALLATION_LOCKED', 'Se perdió el control de la instalación.');
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } catch (error) {
    await control.updateOne({ _id: 'initial', token, status: 'running' }, { $set: { status: 'failed', failedAt: new Date() } }).catch(() => {});
    throw error;
  } finally {
    ownerInput.password = '';
  }
  return verifyCompletedInstallation({ record: await control.findOne({ _id: 'initial' }), connection, models });
}

module.exports = { installStore, populatedCollections, validateOwnerInput };
