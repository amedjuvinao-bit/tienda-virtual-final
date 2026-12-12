'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Settings = require('../models/MailSettings');
const { createGmailConnectionService } = require('../services/gmailMailConnectionService');
const { encryptText, decryptText } = require('../lib/mail/encryption');
const { SEND_SCOPE } = require('../lib/mail/gmailConfiguration');
const uri = process.env.GMAIL_TEST_MONGO_URI;

test('MongoDB: authorization replay, concurrent changes, encrypted storage and SMTP preservation', { skip: !uri }, async t => {
  // Never accept the store's MONGO_URI or an existing database as a test target.
  assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/);
  process.env.MAIL_ENCRYPTION_KEY = 'isolated-mongo-test-key';
  const connection = await mongoose.createConnection(uri, { dbName: `test_gmail_${crypto.randomBytes(8).toString('hex')}`, autoIndex: false }).asPromise();
  t.after(async () => { await connection.dropDatabase(); await connection.close(); });
  const Model = connection.model('MailSettings', Settings.schema);
  const config = { available: true, clientId: 'test-client', clientSecret: 'test-secret', configurationHash: 'a'.repeat(64),
    redirectUri: 'https://api.example.com/api/admin/mail-settings/gmail/callback' };
  let nonce, beforeExchange = async () => {}, tokenCalls = 0;
  const service = createGmailConnectionService({ Model, configurationFn: () => config, clientFactory: () => ({
    generateAuthUrl(values) { nonce = values.nonce; return 'https://accounts.google.com/o/oauth2/v2/auth'; },
    async getToken() { tokenCalls++; await beforeExchange(); return { tokens: { refresh_token: 'NEW-PRIVATE-REFRESH', id_token: 'test-id', scope: SEND_SCOPE } }; },
    verifyIdToken: async () => ({ getPayload: () => ({ sub: 'google-id', email: 'sender@example.com', email_verified: true, nonce }) }),
  }) });
  async function seed() {
    await Model.deleteMany({});
    return Model.create({ key: 'main', revision: 3, provider: 'gmail', enabled: true, fromEmail: 'sender@example.com',
      smtpUser: 'sender@example.com', smtpPasswordEncrypted: encryptText('OLD-SMTP'), gmailRefreshTokenEncrypted: encryptText('OLD-REFRESH') });
  }
  async function begin() {
    const result = await service.authorize({ revision: 3 }, 'a'.repeat(24));
    const ticket = new URL(result.url).searchParams.get('ticket');
    const starts = await Promise.allSettled([service.start(ticket), service.start(ticket)]);
    assert.equal(starts.filter(value => value.status === 'fulfilled').length, 1);
    return starts.find(value => value.status === 'fulfilled').value.state;
  }
  await seed();
  const state = await begin();
  const results = await Promise.allSettled([service.callback({ state, code: 'code' }, state), service.callback({ state, code: 'code' }, state)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(tokenCalls, 1);
  const installed = await Model.getSingleton();
  assert.equal(installed.enabled, true); assert.equal(installed.provider, 'gmail'); assert.equal(installed.revision, 4);
  assert.equal(decryptText(installed.gmailRefreshTokenEncrypted), 'NEW-PRIVATE-REFRESH');
  const publicDocument = await Model.findOne().lean();
  assert.equal(publicDocument.gmailRefreshTokenEncrypted, undefined);
  assert.equal(publicDocument.gmailOAuthContextEncrypted, undefined);
  assert(!/NEW-PRIVATE|OLD-REFRESH|OLD-SMTP/.test(JSON.stringify(await Model.collection.findOne())));

  await seed(); const nextState = await begin();
  beforeExchange = async () => { await Model.updateOne({ key: 'main' }, { $inc: { revision: 1, __v: 1 }, $set: { fromEmail: 'changed@example.com' } }); };
  await assert.rejects(service.callback({ state: nextState, code: 'code' }, nextState));
  const changed = await Model.getSingleton();
  assert.equal(changed.fromEmail, 'changed@example.com'); assert.equal(decryptText(changed.gmailRefreshTokenEncrypted), 'OLD-REFRESH');
  assert.equal(changed.enabled, true);
});
