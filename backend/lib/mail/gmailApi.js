'use strict';
const { OAuth2Client } = require('google-auth-library');
const nodemailer = require('nodemailer');
const { decryptText } = require('./encryption');
const { gmailConfiguration } = require('./gmailConfiguration');
const { gmailConnected } = require('./connectionState');

class GmailConnectionError extends Error {
  constructor(message = 'No se pudo conectar Gmail. Revisa la autorización de Google e intenta nuevamente.') {
    super(message); this.name = 'GmailConnectionError';
  }
}

function createGoogleClient(configuration = gmailConfiguration()) {
  if (!configuration.available) throw new GmailConnectionError('La conexión con Google está pendiente de configuración.');
  const client = new OAuth2Client(configuration.clientId, configuration.clientSecret, configuration.redirectUri);
  client.transporter.defaults = { ...client.transporter.defaults, timeout: 15000, retry: false };
  return client;
}

function createGmailTransport(settings, { configuration = gmailConfiguration(), clientFactory = createGoogleClient, fetchFn = fetch } = {}) {
  if (!gmailConnected(settings, configuration)) throw new GmailConnectionError('Conecta el Gmail que figura como remitente antes de enviar.');
  const client = clientFactory(configuration);
  try { client.setCredentials({ refresh_token: decryptText(settings.gmailRefreshTokenEncrypted) }); }
  catch { throw new GmailConnectionError(); }
  async function accessToken() {
    try {
      const result = await client.getAccessToken();
      if (!result?.token) throw new Error();
      return result.token;
    } catch { throw new GmailConnectionError(); }
  }
  return {
    async verify() { await accessToken(); return true; },
    async sendMail(message) {
      // This composes the same text, HTML and attachments without opening SMTP.
      const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
      const composed = await composer.sendMail(message);
      const token = await accessToken();
      let data;
      try {
        const response = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ raw: composed.message.toString('base64url') }),
        });
        data = await response.json();
        if (!response.ok || !data.id) throw new Error();
      } catch {
        // Never expose Google's response, bearer token, message content or retry
        // this non-idempotent request through a second transport.
        throw new GmailConnectionError('Gmail no confirmó el envío. Revisa el estado antes de volver a enviarlo.');
      }
      return { messageId: composed.messageId, providerMessageId: data.id, accepted: composed.envelope.to, rejected: [] };
    },
  };
}
module.exports = { GmailConnectionError, createGoogleClient, createGmailTransport };
