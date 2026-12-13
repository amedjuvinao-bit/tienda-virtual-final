'use strict';
const crypto = require('node:crypto');
const MailSettings = require('../models/MailSettings');
const { encryptText, decryptText } = require('../lib/mail/encryption');
const { gmailConfiguration, SEND_SCOPE } = require('../lib/mail/gmailConfiguration');
const { gmailConnected } = require('../lib/mail/connectionState');
const { createGoogleClient, GmailConnectionError } = require('../lib/mail/gmailApi');
const SECRET_FIELDS = '+gmailRefreshTokenEncrypted +gmailConfigurationHash +gmailOAuthContextEncrypted +gmailOAuthStateHash +gmailOAuthStartHash +gmailOAuthExpiresAt';
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const random = () => crypto.randomBytes(32).toString('hex');
const validTicket = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);

function connectionSummary(settings, configuration = gmailConfiguration()) {
  return { available: configuration.available, connected: gmailConnected(settings, configuration),
    email: settings.gmailEmail || '', redirectUri: configuration.redirectUri,
    message: configuration.available ? '' : 'La conexión con Google está pendiente de preparación por soporte.' };
}

function createGmailConnectionService({ Model = MailSettings, configurationFn = gmailConfiguration,
  clientFactory = createGoogleClient, now = () => new Date() } = {}) {
  function configuration() {
    const result = configurationFn();
    if (!result.available) throw new GmailConnectionError('La conexión con Google está pendiente de preparación por soporte.');
    return result;
  }
  function assertRevision(settings, input) {
    if (!Number.isInteger(input.revision) || input.revision !== Number(settings.revision || 0)) {
      throw new GmailConnectionError('Los ajustes cambiaron en otra sesión. Recarga antes de conectar Gmail.');
    }
  }
  async function authorize(input, actor) {
    const config = configuration();
    if (!/^[a-f\d]{24}$/i.test(String(actor || ''))) throw new GmailConnectionError('Inicia sesión con una cuenta administrativa para conectar Gmail.');
    const settings = await Model.getSingleton(); assertRevision(settings, input);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(settings.fromEmail || '')) {
      throw new GmailConnectionError('Guarda primero el correo remitente que vas a conectar.');
    }
    const state = random(), ticket = random(), verifier = random(), nonce = random();
    const context = { state, verifier, nonce, revision: input.revision, actor,
      email: settings.fromEmail.toLowerCase(), configurationHash: config.configurationHash };
    settings.gmailOAuthContextEncrypted = encryptText(JSON.stringify(context));
    settings.gmailOAuthStateHash = digest(state); settings.gmailOAuthStartHash = digest(ticket);
    settings.gmailOAuthExpiresAt = new Date(+now() + 10 * 60000);
    await settings.save();
    const url = new URL('/api/admin/mail-settings/gmail/start', config.redirectUri);
    url.searchParams.set('ticket', ticket);
    return { ok: true, url: url.href };
  }
  async function start(ticket) {
    if (!validTicket(ticket)) throw new GmailConnectionError('El enlace de conexión no es válido. Vuelve a conectar Gmail.');
    const config = configuration();
    const settings = await Model.findOneAndUpdate({ key: 'main', gmailOAuthStartHash: digest(ticket),
      gmailOAuthExpiresAt: { $gt: now() } }, { $set: { gmailOAuthStartHash: '' } }, { new: true }).select(SECRET_FIELDS);
    if (!settings) throw new GmailConnectionError('El enlace venció o ya fue utilizado. Vuelve a conectar Gmail.');
    const context = JSON.parse(decryptText(settings.gmailOAuthContextEncrypted));
    if (context.configurationHash !== config.configurationHash) throw new GmailConnectionError();
    const url = clientFactory(config).generateAuthUrl({ access_type: 'offline', prompt: 'consent select_account',
      scope: ['openid', 'email', SEND_SCOPE], state: context.state, nonce: context.nonce,
      login_hint: context.email, code_challenge_method: 'S256',
      code_challenge: crypto.createHash('sha256').update(context.verifier).digest('base64url') });
    return { state: context.state, url };
  }
  async function callback(query, cookieState) {
    if (!validTicket(query.state) || !validTicket(cookieState) ||
        !crypto.timingSafeEqual(Buffer.from(query.state), Buffer.from(cookieState))) {
      throw new GmailConnectionError('La autorización no pertenece a este navegador. Vuelve a conectar Gmail.');
    }
    const config = configuration();
    // Consume once before contacting Google. A replay can never install tokens.
    const settings = await Model.findOneAndUpdate({ key: 'main', gmailOAuthStateHash: digest(query.state),
      gmailOAuthStartHash: '', gmailOAuthExpiresAt: { $gt: now() } }, {
      $set: { gmailOAuthStateHash: '', gmailOAuthExpiresAt: null },
    }, { new: true }).select(SECRET_FIELDS);
    if (!settings) throw new GmailConnectionError('La autorización venció o ya fue utilizada. Vuelve a conectar Gmail.');
    const context = JSON.parse(decryptText(settings.gmailOAuthContextEncrypted));
    if (query.error || typeof query.code !== 'string' || !query.code || query.code.length > 4096) {
      throw new GmailConnectionError('La autorización fue cancelada. La conexión anterior se conserva.');
    }
    if (context.configurationHash !== config.configurationHash || context.revision !== settings.revision ||
        context.email !== settings.fromEmail.toLowerCase()) throw new GmailConnectionError('Los ajustes cambiaron. Recarga y vuelve a conectar Gmail.');
    let tokens, identity;
    try {
      const client = clientFactory(config);
      ({ tokens } = await client.getToken({ code: query.code, codeVerifier: context.verifier, redirect_uri: config.redirectUri }));
      if (!tokens?.refresh_token || !tokens.id_token || !String(tokens.scope || '').split(/\s+/).includes(SEND_SCOPE)) throw new Error();
      identity = (await client.verifyIdToken({ idToken: tokens.id_token, audience: config.clientId })).getPayload();
      if (!identity?.sub || identity.email_verified !== true || identity.nonce !== context.nonce ||
          String(identity.email || '').toLowerCase() !== context.email) throw new Error();
    } catch { throw new GmailConnectionError('Google no confirmó el permiso o la cuenta remitente. Conecta exactamente el correo guardado y permite enviar mensajes.'); }
    const changes = { gmailRefreshTokenEncrypted: encryptText(tokens.refresh_token), hasGmailConnection: true,
      gmailEmail: context.email, gmailConfigurationHash: config.configurationHash, gmailConnectedAt: now(),
      gmailOAuthContextEncrypted: '', updatedBy: context.actor };
    // Connecting Google while SMTP is selected preserves the current delivery.
    // Selecting Gmail API separately still requires its own successful test.
    if (settings.provider === 'gmail_api') Object.assign(changes, { enabled: false, lastTestStatus: 'none',
      lastTestMessage: '', lastTestAt: null, lastTestFingerprint: '' });
    const result = await Model.updateOne({ key: 'main', revision: context.revision, __v: settings.__v,
      gmailOAuthStateHash: '' }, { $set: changes, $inc: { revision: 1, __v: 1 } });
    if (result.modifiedCount !== 1) throw new GmailConnectionError('Los ajustes cambiaron durante la conexión. Recarga antes de intentar de nuevo.');
    return { ok: true };
  }
  async function disconnect(input, actor) {
    const settings = await Model.getSingleton(); assertRevision(settings, input);
    settings.gmailRefreshTokenEncrypted = ''; settings.hasGmailConnection = false; settings.gmailEmail = '';
    settings.gmailConfigurationHash = ''; settings.gmailConnectedAt = null;
    settings.gmailOAuthStateHash = ''; settings.gmailOAuthStartHash = ''; settings.gmailOAuthContextEncrypted = '';
    settings.gmailOAuthExpiresAt = null;
    if (settings.provider === 'gmail_api') {
      settings.enabled = false; settings.lastTestStatus = 'none'; settings.lastTestFingerprint = '';
      settings.lastTestAt = null; settings.lastTestMessage = '';
    }
    settings.revision = Number(settings.revision || 0) + 1; settings.updatedBy = actor || null;
    await settings.save(); return { ok: true };
  }
  return { authorize, start, callback, disconnect };
}
module.exports = { createGmailConnectionService, connectionSummary, SECRET_FIELDS };
