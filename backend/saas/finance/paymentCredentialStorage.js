'use strict';
const crypto = require('node:crypto');
const { currentTenant } = require('../catalog/tenantPersistence');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const PREFIX = 'tenant-payment:v1:';
function key() {
  const secret = String(process.env.PAYMENT_ENCRYPTION_KEY || '').trim();
  if (secret.length < 32) throw new TenantAccessError('PAYMENT_ENCRYPTION_KEY_REQUIRED', 'Configura una clave independiente de al menos 32 caracteres para proteger Pagos.', 503);
  if ([process.env.JWT_SECRET, process.env.SAAS_SERVICE_SECRET].filter(Boolean).includes(secret)) throw new TenantAccessError('PAYMENT_ENCRYPTION_KEY_NOT_INDEPENDENT', 'La clave de Pagos debe ser diferente de las claves de sesión y del servicio SaaS.', 503);
  return crypto.hkdfSync('sha256', secret, currentTenant().tenantId, 'payment-credentials-v1', 32);
}
function aad(path) { return Buffer.from(`${currentTenant().tenantId}:${path}`); }
function encrypt(value, path) {
  if (!value) return '';
  if (String(value).startsWith(PREFIX)) throw new TenantAccessError('PAYMENT_CIPHERTEXT_INPUT', 'Escribe una credencial nueva o deja el campo vacío para conservarla.', 400);
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(aad(path));
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}
function decrypt(value, path) {
  if (!value) return '';
  if (!String(value).startsWith(PREFIX)) throw new TenantAccessError('PAYMENT_CREDENTIAL_MIGRATION_REQUIRED', 'Revisa la migración de las credenciales de este negocio.', 409);
  try {
    const data = Buffer.from(value.slice(PREFIX.length), 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
    decipher.setAAD(aad(path)); decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof TenantAccessError) throw error;
    throw new TenantAccessError('PAYMENT_CREDENTIAL_UNREADABLE', 'No se pudieron abrir las credenciales del negocio.', 503);
  }
}
function transform(config, providers, operation) {
  const result = structuredClone(config || {});
  result.credentials ||= {};
  for (const [provider, meta] of Object.entries(providers)) {
    result.credentials[provider] ||= {};
    for (const field of meta.secret) result.credentials[provider][field] = operation(result.credentials[provider][field], `${provider}.${field}`);
  }
  return result;
}
module.exports = { encrypt, decrypt, transform };
