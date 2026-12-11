'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { inventoryUploads, inventoryBackups, assessPreparation, verifyExportedArchives, auditFreeHosting, digestFile } = require('../services/freeHostingPreparation');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'store-free-preparation-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = Object.fromEntries(['uploads', 'image', 'backups', 'exports'].map(name => [name, path.join(root, name)]));
  await Promise.all(Object.values(result).map(directory => fs.mkdir(directory)));
  return result;
}

async function backup(directory, kind, { age = 0, restore = true } = {}) {
  const id = (kind === 'media' ? 'a' : 'b').repeat(24);
  const prefix = kind === 'media' ? 'media' : 'backup';
  const archive = `${prefix}-${id}.${kind === 'media' ? 'bundle' : 'archive.gz'}.enc`;
  const file = path.join(directory, archive);
  await fs.writeFile(file, `encrypted-fixture-${kind}`);
  const record = { id, status: 'verificado', completedAt: new Date(Date.now() - age).toISOString(),
    size: (await fs.stat(file)).size, sha256: await digestFile(file), ...(restore ? { restoreTest: { server: 'separado' } } : {}) };
  await fs.writeFile(path.join(directory, `${prefix}-${id}.json`), JSON.stringify(record));
  return { file, archive };
}

test('detecta archivos nuevos y cambios de contenido con el mismo tamaño, sin escribir', async t => {
  const dirs = await fixture(t);
  for (const directory of [dirs.uploads, dirs.image]) await fs.writeFile(path.join(directory, 'imagen.webp'), 'same');
  assert.deepEqual(await inventoryUploads(dirs.uploads, dirs.image), { files: 1, bytes: 4, additional: 0, modified: 0 });
  await fs.writeFile(path.join(dirs.uploads, 'imagen.webp'), 'diff');
  await fs.writeFile(path.join(dirs.uploads, 'nueva.webp'), 'new');
  assert.deepEqual(await inventoryUploads(dirs.uploads, dirs.image), { files: 2, bytes: 7, additional: 1, modified: 1 });
  assert.equal(await fs.readFile(path.join(dirs.image, 'imagen.webp'), 'utf8'), 'same');
});

test('no sigue enlaces dentro del inventario ni simula una base de imagen inexistente', async t => {
  const dirs = await fixture(t);
  await fs.symlink(dirs.image, path.join(dirs.uploads, 'enlace'));
  await assert.rejects(inventoryUploads(dirs.uploads, dirs.image), { code: 'NON_REGULAR_FILE' });
  await assert.rejects(inventoryUploads(dirs.image, path.join(dirs.image, 'no-existe')), { code: 'ENOENT' });
});

test('una copia declarada verificada debe coincidir con los bytes cifrados reales', async t => {
  const dirs = await fixture(t);
  const { file } = await backup(dirs.backups, 'database');
  assert.equal((await inventoryBackups(dirs.backups)).records[0].fileVerified, true);
  const original = await fs.readFile(file);
  original[0] ^= 1;
  await fs.writeFile(file, original);
  assert.equal((await inventoryBackups(dirs.backups)).records[0].fileVerified, false);
  await fs.writeFile(path.join(dirs.backups, '.backup-maintenance.json'), '{}');
  assert.equal((await inventoryBackups(dirs.backups)).maintenance, true);
});

test('una copia antigua o sin restauración y Gmail SMTP mantienen bloqueado el cambio', async t => {
  const dirs = await fixture(t);
  await backup(dirs.backups, 'database', { age: 25 * 60 * 60 * 1000 });
  await backup(dirs.backups, 'media');
  const inventory = { database: { connected: true }, cloudinaryConfigured: true, uploads: { additional: 0, modified: 0 },
    backups: await inventoryBackups(dirs.backups), mail: { configured: true, enabled: true, smtpPort: 465, lastTestStatus: 'success' } };
  let result = assessPreparation(inventory);
  assert.equal(result.readyForPlanChange, false);
  assert(result.pending.includes('database-backup'));
  assert(result.pending.includes('mail'));
  assert(result.pending.includes('external-copies'));
  await backup(dirs.backups, 'database', { restore: false });
  inventory.backups = await inventoryBackups(dirs.backups);
  assert(assessPreparation(inventory).pending.includes('database-backup'));
  await backup(dirs.backups, 'database');
  inventory.backups = await inventoryBackups(dirs.backups);
  inventory.mail.smtpPort = 2525;
  result = assessPreparation(inventory);
  assert(!result.pending.includes('database-backup'));
  assert(!result.pending.includes('mail'));
  assert.equal(result.readyForPlanChange, false, 'Archivos locales y puerto compatible no prueban conservación externa ni entrega de correo.');
});

test('verifica archivos y metadatos descargados; detecta copia faltante, alterada o enlace', async t => {
  const dirs = await fixture(t);
  await backup(dirs.backups, 'database');
  const media = await backup(dirs.backups, 'media');
  const inventory = { schemaVersion: 1, backups: await inventoryBackups(dirs.backups) };
  for (const name of await fs.readdir(dirs.backups)) await fs.copyFile(path.join(dirs.backups, name), path.join(dirs.exports, name));
  assert.equal((await verifyExportedArchives(inventory, dirs.exports)).exportedFilesVerified, true);
  const metadata = inventory.backups.records.find(record => record.kind === 'media').recordFileName;
  await fs.writeFile(path.join(dirs.exports, metadata), '{}');
  assert.equal((await verifyExportedArchives(inventory, dirs.exports)).exportedFilesVerified, false);
  await fs.copyFile(path.join(dirs.backups, metadata), path.join(dirs.exports, metadata));
  await fs.rm(path.join(dirs.exports, media.archive));
  assert.equal((await verifyExportedArchives(inventory, dirs.exports)).exportedFilesVerified, false);
  await fs.symlink(media.file, path.join(dirs.exports, media.archive));
  assert.equal((await verifyExportedArchives(inventory, dirs.exports)).exportedFilesVerified, false);
});

test('rechaza rutas alteradas, identidad incoherente y entradas duplicadas en un inventario externo', async t => {
  const dirs = await fixture(t);
  await backup(dirs.backups, 'database');
  const inventory = { schemaVersion: 1, backups: await inventoryBackups(dirs.backups) };
  for (const patch of [{ fileName: '../../privado' }, { recordFileName: '../secreto.json' }, { kind: 'media' }, { id: 'otro' }]) {
    const altered = structuredClone(inventory);
    Object.assign(altered.backups.records[0], patch);
    await assert.rejects(verifyExportedArchives(altered, dirs.exports));
  }
  inventory.backups.records.push(inventory.backups.records[0]);
  await assert.rejects(verifyExportedArchives(inventory, dirs.exports));
  assert.equal((await verifyExportedArchives({ schemaVersion: 1, backups: { records: [] } }, dirs.exports)).exportedFilesVerified, false);
});

test('el diagnóstico consulta únicamente recuentos y campos permitidos, sin revelar secretos ni direcciones', async t => {
  const dirs = await fixture(t);
  const calls = [];
  const connection = { db: {
    command: async command => { assert.deepEqual(command, { ping: 1 }); },
    listCollections: () => ({ toArray: async () => [{ name: 'products', type: 'collection' }, { name: 'system.views', type: 'collection' }] }),
    collection: name => ({
      estimatedDocumentCount: async () => { calls.push('count:' + name); return 3; },
      findOne: async (_filter, { projection }) => {
        assert(!Object.keys(projection).some(key => /password|email|secret|user/i.test(key)));
        return name === 'mailsettings' ? { enabled: true, provider: 'gmail', smtpPort: 465, smtpSecurity: 'ssl', lastTestStatus: 'success',
          smtpUser: 'PRIVATE-ADDRESS', smtpPasswordEncrypted: 'PRIVATE-PASSWORD' } : { strategy: 'free_manual' };
      },
    }),
  } };
  const result = await auditFreeHosting({ connection, uploadsDirectory: dirs.uploads, imageDirectory: dirs.image, backupDirectory: dirs.backups,
    environment: { MONGO_URI: 'PRIVATE-URI', CLOUDINARY_CLOUD_NAME: 'PRIVATE-CLOUD', CLOUDINARY_API_KEY: 'PRIVATE-KEY', CLOUDINARY_API_SECRET: 'PRIVATE-SECRET' } });
  assert.deepEqual(calls, ['count:products']);
  assert.equal(result.readOnly, true);
  assert.equal(result.assessment.readyForPlanChange, false);
  assert(!/PRIVATE-/.test(JSON.stringify(result)));
});

test('el comando muestra ayuda sin conectarse y rechaza acciones de cambio sin filtrar credenciales', () => {
  const script = path.resolve(__dirname, '../scripts/prepareFreeHosting.js');
  const options = { encoding: 'utf8', env: { ...process.env, MONGO_URI: 'mongodb://private:PRIVATE-PASSWORD@127.0.0.1:1/test' } };
  const help = spawnSync(process.execPath, [script], options);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /sin escrituras/);
  const rejected = spawnSync(process.execPath, [script, '--apply'], options);
  assert.equal(rejected.status, 1);
  assert(!/PRIVATE-PASSWORD|mongodb:/.test(rejected.stderr + rejected.stdout));
});
