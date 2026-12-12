'use strict';
process.env.JWT_SECRET = 'isolated-http-test-secret';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { encryptText, decryptText } = require('../lib/mail/encryption');
const { gmailConfiguration, SEND_SCOPE } = require('../lib/mail/gmailConfiguration');
const { createGmailTransport } = require('../lib/mail/gmailApi');
const { gmailConnected, hasConfiguredMailTransport } = require('../lib/mail/connectionState');
const { createGmailConnectionService } = require('../services/gmailMailConnectionService');
const { buildMailSettingsResponse, buildReadiness, updateMailSettings, testMailSettings } = require('../services/mailSettingsService');
const MailSettings = require('../models/MailSettings');
process.env.MAIL_ENCRYPTION_KEY = 'isolated-unit-test-key';
const config = { available: true, clientId: 'test-client', clientSecret: 'PRIVATE-SECRET',
  redirectUri: 'https://api.example.com/api/admin/mail-settings/gmail/callback', configurationHash: 'a'.repeat(64) };
const actor = 'a'.repeat(24);
function settings(extra = {}) {
  return { key: 'main', revision: 2, __v: 0, enabled: true, provider: 'gmail', fromEmail: 'owner@example.com',
    smtpHost: 'smtp.gmail.com', smtpPort: 465, smtpUser: 'owner@example.com', hasSmtpPassword: true,
    gmailEmail: 'owner@example.com', gmailConfigurationHash: config.configurationHash,
    gmailRefreshTokenEncrypted: encryptText('PRIVATE-REFRESH'), hasGmailConnection: true,
    async save() { this.__v++; return this; }, ...extra };
}
function harness(extra = {}, clientExtra = {}) {
  const doc = settings(extra); let calls = 0;
  const Model = { getSingleton: async () => doc,
    findOneAndUpdate(filter, update) {
      const match = Object.entries(filter).every(([key, value]) => value?.$gt ? +new Date(doc[key]) > +value.$gt : doc[key] === value);
      if (match) Object.assign(doc, update.$set);
      return { select: async () => match ? doc : null };
    },
    async updateOne(filter, update) {
      if (!Object.entries(filter).every(([key, value]) => doc[key] === value)) return { modifiedCount: 0 };
      Object.assign(doc, update.$set); for (const [key, value] of Object.entries(update.$inc)) doc[key] += value;
      return { modifiedCount: 1 };
    } };
  const clientFactory = () => ({
    generateAuthUrl(values) { return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(values); },
    async getToken(values) { calls++; assert.equal(values.codeVerifier.length, 64); return { tokens: {
      refresh_token: 'NEW-PRIVATE-REFRESH', id_token: 'PRIVATE-ID', scope: SEND_SCOPE,
    } }; },
    async verifyIdToken() { const ctx = JSON.parse(decryptText(doc.gmailOAuthContextEncrypted)); return {
      getPayload: () => ({ sub: 'google-account', email_verified: true, email: doc.fromEmail, nonce: ctx.nonce }),
    }; }, ...clientExtra,
  });
  return { doc, Model, calls: () => calls, service: createGmailConnectionService({ Model, configurationFn: () => config, clientFactory }) };
}
async function begin(h) {
  const authorized = await h.service.authorize({ revision: h.doc.revision }, actor);
  const ticket = new URL(authorized.url).searchParams.get('ticket');
  const started = await h.service.start(ticket);
  return { ticket, ...started };
}

test('configuration is optional, uses a fixed HTTPS callback and binds credentials to this installation', () => {
  assert.equal(gmailConfiguration({}).available, false);
  const env = { GOOGLE_MAIL_CLIENT_ID: 'id', GOOGLE_MAIL_CLIENT_SECRET: 'secret', MAIL_ENCRYPTION_KEY: 'key', NODE_ENV: 'production' };
  for (const BACKEND_URL of ['http://example.com', 'https://x:y@example.com', 'https://example.com/path', 'https://example.com?next=evil']) assert.equal(gmailConfiguration({ ...env, BACKEND_URL }).available, false);
  const value = gmailConfiguration({ ...env, BACKEND_URL: 'https://api.example.com' });
  assert.equal(value.available, true); assert.equal(value.redirectUri, config.redirectUri);
  assert.notEqual(value.configurationHash, gmailConfiguration({ ...env, BACKEND_URL: 'https://another.example.com' }).configurationHash);
});

test('HTTPS delivery composes HTML and PDF/XML attachments, renews access, and never uses SMTP', async () => {
  let request;
  const transport = createGmailTransport(settings(), { configuration: config,
    clientFactory: () => ({ setCredentials(value) { assert.equal(value.refresh_token, 'PRIVATE-REFRESH'); }, getAccessToken: async () => ({ token: 'PRIVATE-ACCESS' }) }),
    fetchFn: async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ id: 'gmail-message' }) }; },
  });
  const result = await transport.sendMail({ from: 'owner@example.com', to: 'buyer@example.com', subject: 'Factura',
    text: 'Texto', html: '<p>Factura</p>', attachments: [{ filename: 'factura.pdf', content: Buffer.from('%PDF-test') }, { filename: 'factura.xml', content: '<Invoice/>' }] });
  assert.equal(request.url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  assert.equal(request.options.method, 'POST'); assert.equal(request.options.redirect, 'error');
  const raw = Buffer.from(JSON.parse(request.options.body).raw, 'base64url').toString();
  for (const value of ['multipart/mixed', 'factura.pdf', 'factura.xml', 'buyer@example.com', '<p>Factura</p>']) assert(raw.includes(value));
  assert.equal(result.providerMessageId, 'gmail-message'); assert.deepEqual(result.accepted, ['buyer@example.com']);
  assert(!/PRIVATE-/.test(JSON.stringify(result)));
});

test('expired authorization and ambiguous delivery fail without leaking provider errors or retrying', async () => {
  let calls = 0;
  const options = { configuration: config, clientFactory: () => ({ setCredentials() {}, getAccessToken: async () => ({ token: 'PRIVATE-TOKEN' }) }),
    fetchFn: async () => { calls++; throw new Error('PRIVATE-TOKEN request body'); } };
  const transport = createGmailTransport(settings(), options);
  await assert.rejects(transport.sendMail({ from: 'owner@example.com', to: 'buyer@example.com', text: 'test' }), error => !/PRIVATE/.test(error.message));
  assert.equal(calls, 1);
  options.clientFactory = () => ({ setCredentials() {}, getAccessToken: async () => { throw new Error('PRIVATE-REFRESH'); } });
  await assert.rejects(createGmailTransport(settings(), options).verify(), error => !/PRIVATE/.test(error.message));
  assert.equal(calls, 1);
  assert.equal(gmailConnected(settings({ fromEmail: 'different@example.com' }), config), false);
  assert.equal(hasConfiguredMailTransport(settings({ provider: 'gmail_api', gmailConfigurationHash: 'changed' }), config), false);
  assert.equal(hasConfiguredMailTransport(settings({ provider: 'gmail_api' }), config), true);
});

test('OAuth uses one-use start, browser state, PKCE and identity scopes without changing active SMTP', async () => {
  const h = harness(); const result = await begin(h); const url = new URL(result.url);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), crypto.createHash('sha256').update(JSON.parse(decryptText(h.doc.gmailOAuthContextEncrypted)).verifier).digest('base64url'));
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert(!url.searchParams.get('scope').includes('gmail.read'));
  await assert.rejects(h.service.start(result.ticket));
  await assert.rejects(h.service.callback({ state: result.state, code: 'test' }, 'b'.repeat(64)));
  assert.equal(h.calls(), 0);
  await h.service.callback({ state: result.state, code: 'test' }, result.state);
  assert.equal(h.doc.provider, 'gmail'); assert.equal(h.doc.enabled, true); assert.equal(h.doc.revision, 3);
  assert.equal(decryptText(h.doc.gmailRefreshTokenEncrypted), 'NEW-PRIVATE-REFRESH');
  await assert.rejects(h.service.callback({ state: result.state, code: 'test' }, result.state));
  assert.equal(h.calls(), 1);
});

test('cancellation, expired state, changed settings and wrong Google identity never replace the connection', async () => {
  for (const scenario of ['cancel', 'expired', 'revision', 'wrong-account', 'wrong-nonce', 'unverified']) {
    const h = harness({}, { async verifyIdToken() { const ctx = JSON.parse(decryptText(h.doc.gmailOAuthContextEncrypted)); return { getPayload: () => ({ sub: 'account', email: scenario === 'wrong-account' ? 'other@example.com' : ctx.email,
      nonce: scenario === 'wrong-nonce' ? 'bad' : ctx.nonce, email_verified: scenario !== 'unverified' }) }; } });
    const result = await begin(h); const original = h.doc.gmailRefreshTokenEncrypted;
    if (scenario === 'expired') h.doc.gmailOAuthExpiresAt = new Date(0);
    if (scenario === 'revision') h.doc.revision++;
    await assert.rejects(h.service.callback({ state: result.state, code: 'test', ...(scenario === 'cancel' ? { error: 'access_denied' } : {}) }, result.state));
    assert.equal(h.doc.gmailRefreshTokenEncrypted, original); assert.equal(h.doc.enabled, true);
  }
});

test('disconnecting API delivery disables it, while disconnecting a staged Google account preserves SMTP', async () => {
  for (const provider of ['gmail', 'gmail_api']) {
    const h = harness({ provider }); await h.service.disconnect({ revision: 2 }, actor);
    assert.equal(h.doc.enabled, provider === 'gmail'); assert.equal(h.doc.gmailRefreshTokenEncrypted, '');
    assert.equal(h.doc.hasGmailConnection, false);
  }
});

test('admin responses remove OAuth secrets and API activation requires a successful connection test', async () => {
  const doc = new MailSettings({ ...settings({ provider: 'gmail_api' }), gmailOAuthContextEncrypted: 'PRIVATE-CONTEXT' });
  const response = buildMailSettingsResponse(doc, { name: 'Store' });
  assert(!/PRIVATE-|gmailConfigurationHash|gmailOAuthContextEncrypted|gmailRefreshTokenEncrypted/.test(JSON.stringify(response)));
  assert.equal(buildReadiness(doc, { name: 'Store' }).ready, false);
  const Model = { getSingleton: async () => doc }; const Site = { findOne: () => ({ select: () => ({ lean: async () => ({ store: { name: 'Store' } }) }) }) };
  await assert.rejects(testMailSettings({ revision: 2 }, { MailSettingsModel: Model, SiteSettingsModel: Site, sendTestMailFn: () => assert.fail('Must not send an unconnected message') }));
  assert.equal(doc.toSafeObject().gmailOAuthContextEncrypted, undefined);
});

test('a connected Gmail API can be tested and activated without any SMTP credentials', async t => {
  const names = ['GOOGLE_MAIL_CLIENT_ID', 'GOOGLE_MAIL_CLIENT_SECRET', 'BACKEND_URL'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => names.forEach(name => previous[name] === undefined ? delete process.env[name] : process.env[name] = previous[name]));
  Object.assign(process.env, { GOOGLE_MAIL_CLIENT_ID: config.clientId, GOOGLE_MAIL_CLIENT_SECRET: config.clientSecret, BACKEND_URL: 'https://api.example.com' });
  const current = gmailConfiguration();
  const doc = settings({ provider: 'gmail_api', enabled: false, smtpHost: '', smtpUser: '', hasSmtpPassword: false,
    gmailConfigurationHash: current.configurationHash, lastTestStatus: 'none' });
  const Model = { getSingleton: async () => doc };
  const Site = { findOne: () => ({ select: () => ({ lean: async () => ({ store: { name: 'Store' } }) }) }) };
  let sent = 0;
  const tested = await testMailSettings({ revision: 2, testEmail: 'owner@example.com' }, { MailSettingsModel: Model,
    SiteSettingsModel: Site, sendTestMailFn: async () => { sent++; } });
  assert.equal(tested.readiness.ready, true); assert.equal(sent, 1); assert.equal(doc.enabled, false);
  const activated = await updateMailSettings({ revision: 3, enabled: true, settings: { provider: 'gmail_api', fromEmail: doc.fromEmail,
    testEmail: doc.testEmail, smtpUser: '' } }, { MailSettingsModel: Model, SiteSettingsModel: Site });
  assert.equal(activated.readiness.active, true);
});

test('HTTP endpoints reject unauthenticated changes and never reflect OAuth query parameters', async t => {
  const app = require('express')();
  app.use(require('express').json());
  app.use('/api/admin/mail-settings', require('../routes/adminMailSettings'));
  const server = await new Promise(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/admin/mail-settings`;
  const start = await fetch(`${base}/gmail/start?ticket=invalid`);
  assert.equal(start.status, 400); assert.equal(start.headers.get('referrer-policy'), 'no-referrer');
  const callback = await fetch(`${base}/gmail/callback?state=invalid&error=${encodeURIComponent('<script>PRIVATE-QUERY</script>')}`);
  assert.equal(callback.status, 400); assert(!/PRIVATE-QUERY|<script>/.test(await callback.text()));
  for (const action of ['authorize', 'disconnect']) {
    const response = await fetch(`${base}/gmail/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"revision":2}' });
    assert([401, 403].includes(response.status));
  }
});
