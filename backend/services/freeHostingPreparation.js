'use strict';

// Read-only preparation. This module cannot change a hosting plan, remove a
// disk, initiate a backup, send mail or write to the application's database.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { gmailConnected } = require('../lib/mail/connectionState');
const { gmailConfiguration } = require('../lib/mail/gmailConfiguration');

const MAX_BACKUP_AGE_MS = 24 * 60 * 60 * 1000;
const BLOCKED_SMTP_PORTS = new Set([25, 465, 587]);
const ARCHIVE_NAME = /^(backup-[a-f\d]{24}\.archive\.gz\.enc|media-[a-f\d]{24}\.bundle\.enc)$/;

async function digestFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function filesUnder(root) {
  const result = [];
  async function visit(directory, relative = '') {
    for (const item of await fs.promises.readdir(directory, { withFileTypes: true })) {
      const name = path.join(relative, item.name);
      const file = path.join(directory, item.name);
      if (item.isDirectory()) await visit(file, name);
      else if (item.isFile()) result.push({ name, file, bytes: (await fs.promises.stat(file)).size });
      else throw Object.assign(new Error('El inventario contiene un enlace o archivo no regular.'), { code: 'NON_REGULAR_FILE' });
    }
  }
  await visit(root);
  return result;
}

async function inventoryUploads(uploadsDirectory, imageDirectory) {
  const current = await filesUnder(uploadsDirectory);
  const original = new Map((await filesUnder(imageDirectory)).map(file => [file.name, file]));
  let additional = 0, modified = 0;
  for (const file of current) {
    const baseline = original.get(file.name);
    if (!baseline) additional += 1;
    else if (file.bytes !== baseline.bytes || await digestFile(file.file) !== await digestFile(baseline.file)) modified += 1;
  }
  return { files: current.length, bytes: current.reduce((total, file) => total + file.bytes, 0), additional, modified };
}

async function inventoryBackups(directory) {
  const records = [];
  const maintenance = await fs.promises.lstat(path.join(directory, '.backup-maintenance.json')).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  for (const name of await fs.promises.readdir(directory)) {
    const match = /^(backup|media)-([a-f\d]{24})\.json$/.exec(name);
    if (!match) continue;
    const recordFile = path.join(directory, name);
    const recordStat = await fs.promises.lstat(recordFile);
    if (!recordStat.isFile()) throw new Error('Registro de copia no regular.');
    const record = JSON.parse(await fs.promises.readFile(recordFile, 'utf8'));
    if (record.id !== match[2]) throw new Error('El identificador de la copia no coincide.');
    const fileName = match[1] === 'media' ? `media-${record.id}.bundle.enc` : `backup-${record.id}.archive.gz.enc`;
    let fileVerified = false;
    if (record.status === 'verificado' && /^[a-f\d]{64}$/.test(record.sha256 || '')) {
      const file = path.join(directory, fileName);
      try {
        const stat = await fs.promises.lstat(file);
        fileVerified = stat.isFile() && !stat.isSymbolicLink() && stat.size === record.size && await digestFile(file) === record.sha256;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    records.push({ kind: match[1] === 'media' ? 'media' : 'database', id: record.id, fileName,
      status: record.status, completedAt: record.completedAt || null, bytes: Number(record.size) || 0,
      sha256: record.sha256 || null, fileVerified, restoreTestRecorded: Boolean(record.restoreTest),
      recordFileName: name, recordBytes: recordStat.size, recordSha256: await digestFile(recordFile) });
  }
  return { maintenance, records };
}

function assessPreparation(inventory, { now = Date.now() } = {}) {
  const latest = kind => inventory.backups.records.filter(record => record.kind === kind && record.status === 'verificado')
    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt))[0];
  const fresh = record => {
    const age = now - Date.parse(record?.completedAt);
    return record?.fileVerified === true && Number.isFinite(age) && age >= -300000 && age <= MAX_BACKUP_AGE_MS;
  };
  const databaseCopy = latest('database'), mediaCopy = latest('media');
  const smtpCompatible = inventory.mail.configured && (inventory.mail.provider === 'gmail_api'
    ? inventory.mail.gmailConnected === true : !BLOCKED_SMTP_PORTS.has(Number(inventory.mail.smtpPort)));
  const checks = [
    { id: 'database', ready: inventory.database.connected === true, label: 'Base de datos externa accesible sin escrituras' },
    { id: 'uploads', ready: inventory.cloudinaryConfigured === true && inventory.uploads.additional === 0 && inventory.uploads.modified === 0, label: 'Archivos locales reproducibles e imágenes nuevas en Cloudinary' },
    { id: 'database-backup', ready: fresh(databaseCopy) && databaseCopy.restoreTestRecorded === true, label: 'Copia de base de datos reciente, íntegra y con restauración verificada' },
    { id: 'media-backup', ready: fresh(mediaCopy), label: 'Copia de archivos reciente e íntegra' },
    { id: 'maintenance', ready: inventory.backups.maintenance === false, label: 'Sin mantenimiento de respaldo pendiente' },
    { id: 'mail', ready: inventory.mail.enabled === true && inventory.mail.lastTestStatus === 'success' && smtpCompatible, label: 'Envío de correo probado por una conexión compatible con Render Free' },
    // A server-side file is never evidence that the owner has an external copy.
    { id: 'external-copies', ready: false, label: 'Descargar y verificar las copias fuera del disco que se va a retirar' },
    { id: 'future-backups', ready: false, label: 'Confirmar y probar dónde se conservarán los respaldos futuros' },
  ];
  return { readOnly: true, readyForPlanChange: false, checks, pending: checks.filter(check => !check.ready).map(check => check.id) };
}

async function verifyExportedArchives(inventory, directory) {
  if (inventory?.schemaVersion !== 1 || !Array.isArray(inventory?.backups?.records)) throw new Error('Inventario de preparación inválido.');
  const required = inventory.backups.records.filter(record => record.status === 'verificado');
  const seen = new Set();
  const files = [];
  for (const record of required) {
    const prefix = record.kind === 'database' ? 'backup' : record.kind === 'media' ? 'media' : null;
    const expectedArchive = `${prefix}-${record.id}.${prefix === 'backup' ? 'archive.gz' : 'bundle'}.enc`;
    if (!prefix || !/^[a-f\d]{24}$/.test(record.id || '') || record.fileName !== expectedArchive ||
        record.recordFileName !== `${prefix}-${record.id}.json` ||
        !ARCHIVE_NAME.test(record.fileName || '') || seen.has(record.fileName) ||
        !/^[a-f\d]{64}$/.test(record.sha256 || '') || !/^[a-f\d]{64}$/.test(record.recordSha256 || '') ||
        !Number.isSafeInteger(record.bytes) || record.bytes <= 0 ||
        !Number.isSafeInteger(record.recordBytes) || record.recordBytes <= 0 || record.fileVerified !== true) {
      throw new Error('El inventario de copias contiene una entrada inválida o duplicada.');
    }
    seen.add(record.fileName);
    let archiveMatches = false, recordMatches = false;
    try {
      const file = path.join(directory, record.fileName);
      const stat = await fs.promises.lstat(file);
      archiveMatches = stat.isFile() && !stat.isSymbolicLink() && stat.size === record.bytes && await digestFile(file) === record.sha256;
      const metadata = path.join(directory, record.recordFileName);
      const metadataStat = await fs.promises.lstat(metadata);
      recordMatches = metadataStat.isFile() && !metadataStat.isSymbolicLink() && metadataStat.size === record.recordBytes &&
        await digestFile(metadata) === record.recordSha256;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    files.push({ fileName: record.fileName, archiveMatches, recordMatches, matches: archiveMatches && recordMatches });
  }
  const kinds = new Set(required.map(record => record.kind));
  return { readOnly: true, exportedFilesVerified: kinds.has('database') && kinds.has('media') && files.every(file => file.matches),
    readyForPlanChange: false, files,
    message: 'La integridad de los archivos exportados no sustituye las comprobaciones de correo, antigüedad, restauración y operación de la tienda.' };
}

async function auditFreeHosting({ connection, uploadsDirectory, imageDirectory, backupDirectory, environment = process.env, now = Date.now() }) {
  const [uploads, backups] = await Promise.all([inventoryUploads(uploadsDirectory, imageDirectory), inventoryBackups(backupDirectory)]);
  const db = connection.db;
  await db.command({ ping: 1 });
  const mail = await db.collection('mailsettings').findOne({ key: 'main' }, { projection: {
    _id: 0, enabled: 1, provider: 1, smtpPort: 1, smtpSecurity: 1, lastTestStatus: 1,
    hasGmailConnection: 1, gmailConfigurationHash: 1, gmailEmail: 1, fromEmail: 1,
  } });
  const collections = await db.listCollections({}, { nameOnly: true }).toArray();
  const counts = {};
  for (const collection of collections) {
    if (collection.type === 'collection' && !collection.name.startsWith('system.')) {
      counts[collection.name] = await db.collection(collection.name).estimatedDocumentCount();
    }
  }
  const preference = await db.collection('backup_preferences').findOne({ _id: 'primary' }, { projection: { _id: 0, strategy: 1 } });
  const inventory = { schemaVersion: 1, readOnly: true, generatedAt: new Date(now).toISOString(),
    database: { connected: true, counts }, uploads, backups,
    mail: mail ? { configured: true, enabled: mail.enabled === true, provider: mail.provider,
      smtpPort: mail.smtpPort, smtpSecurity: mail.smtpSecurity, lastTestStatus: mail.lastTestStatus,
      gmailConnected: gmailConnected(mail, gmailConfiguration(environment)),
      portBlockedOnFree: mail.provider !== 'gmail_api' && BLOCKED_SMTP_PORTS.has(Number(mail.smtpPort)) } : { configured: false },
    backupStrategy: preference?.strategy || null,
    cloudinaryConfigured: Boolean(environment.CLOUDINARY_CLOUD_NAME && environment.CLOUDINARY_API_KEY && environment.CLOUDINARY_API_SECRET),
  };
  return { ...inventory, assessment: assessPreparation(inventory, { now }) };
}

module.exports = { digestFile, inventoryUploads, inventoryBackups, assessPreparation, verifyExportedArchives, auditFreeHosting };
