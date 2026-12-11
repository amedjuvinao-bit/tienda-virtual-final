'use strict';
const crypto = require('node:crypto');
const CALLBACK_PATH = '/api/admin/mail-settings/gmail/callback';
const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

function gmailConfiguration(environment = process.env) {
  const clientId = String(environment.GOOGLE_MAIL_CLIENT_ID || '').trim();
  const clientSecret = String(environment.GOOGLE_MAIL_CLIENT_SECRET || '').trim();
  let redirectUri = '';
  try {
    const base = new URL(environment.BACKEND_URL);
    const local = environment.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(base.hostname);
    if (base.username || base.password || base.search || base.hash || base.pathname !== '/' ||
        (base.protocol !== 'https:' && !(local && base.protocol === 'http:'))) throw new Error();
    redirectUri = new URL(CALLBACK_PATH, base).href;
  } catch { /* An incomplete installation keeps its existing SMTP transport. */ }
  const available = Boolean(clientId && clientSecret && redirectUri && String(environment.MAIL_ENCRYPTION_KEY || '').trim());
  const configurationHash = available ? crypto.createHash('sha256').update(JSON.stringify([clientId, clientSecret, redirectUri])).digest('hex') : '';
  return { available, clientId, clientSecret, redirectUri, configurationHash };
}
module.exports = { gmailConfiguration, CALLBACK_PATH, SEND_SCOPE };
