'use strict';
const crypto = require('node:crypto');
const { currentScope } = require('../catalog/tenantPersistence');
const { fail } = require('./policy');
const PREFIX = 'tenant-factus:v1:';
function key() {
  const secret = String(process.env.BILLING_ENCRYPTION_KEY || '').trim();
  if (secret.length < 32 || [process.env.JWT_SECRET, process.env.SAAS_SERVICE_SECRET, process.env.PAYMENT_ENCRYPTION_KEY].filter(Boolean).includes(secret)) fail('FACTUS_ENCRYPTION_KEY_REQUIRED', 'Configura una clave fiscal independiente de al menos 32 caracteres.', 503);
  return crypto.hkdfSync('sha256', secret, currentScope().tenantId, 'tenant-factus-v1', 32);
}
function encrypt(value, profileId, field) {
  if (String(value).startsWith(PREFIX) || String(value).startsWith('billing:v1:')) fail('FACTUS_CIPHERTEXT_INPUT', 'Escribe una credencial nueva o deja el campo vacío.', 400);
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(`${currentScope().tenantId}:${profileId}:${field}`));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}
function decrypt(value, profileId, field) {
  if (!String(value).startsWith(PREFIX)) fail('FACTUS_CREDENTIAL_MIGRATION_REQUIRED');
  try {
    const data = Buffer.from(value.slice(PREFIX.length), 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${currentScope().tenantId}:${profileId}:${field}`));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  } catch { fail('FACTUS_CREDENTIAL_UNREADABLE', 'No se pudieron abrir las credenciales fiscales del negocio.', 503); }
}
function open(profile) { return Object.fromEntries(['clientId', 'clientSecret', 'username', 'password'].map(field => [field, decrypt(profile.credentials[field], profile._id, field)])); }
module.exports = { encrypt, decrypt, open };
