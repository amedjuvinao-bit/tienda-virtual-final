'use strict';

const express = require('express');

const requireAdmin = require('../middleware/requireAdmin');
const requirePermission = require('../middleware/requirePermission');
const rateLimit = require('express-rate-limit');
const { createGmailConnectionService } = require('../services/gmailMailConnectionService');
const { GmailConnectionError } = require('../lib/mail/gmailApi');
const { CALLBACK_PATH } = require('../lib/mail/gmailConfiguration');
const {
  MailSettingsError,
  getMailSettings,
  testMailSettings,
  updateMailSettings,
} = require('../services/mailSettingsService');

const router = express.Router();
const gmail = createGmailConnectionService();
const googleLimit = rateLimit({ windowMs: 60000, limit: 15, standardHeaders: true, legacyHeaders: false,
  message: { ok: false, message: 'Espera un momento antes de volver a conectar Gmail.' } });
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: CALLBACK_PATH };
function gmailPage(res, message, status = 200) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
  return res.status(status).type('html').send(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Conectar Gmail</title><body><h1>Conectar Gmail</h1><p>${message}</p><p>Cierra esta ventana y vuelve a Configuración → Correo. Pulsa Recargar para ver el estado.</p></body></html>`);
}
router.get('/gmail/start', googleLimit, async (req, res) => {
  try {
    const result = await gmail.start(req.query.ticket);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.cookie('store_gmail_oauth', result.state, { ...cookieOptions, maxAge: 10 * 60000 });
    return res.redirect(result.url);
  } catch { return gmailPage(res, 'El enlace no está disponible. Vuelve al panel para conectar Gmail.', 400); }
});
router.get('/gmail/callback', googleLimit, async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const cookie = String(req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith('store_gmail_oauth='))?.slice('store_gmail_oauth='.length) || '';
  res.clearCookie('store_gmail_oauth', cookieOptions);
  try {
    await gmail.callback(req.query, cookie);
    return res.redirect(303, '/api/admin/mail-settings/gmail/result?status=connected');
  } catch {
    // Fixed text only. Provider query strings and errors must never enter HTML.
    return res.redirect(303, '/api/admin/mail-settings/gmail/result?status=error');
  }
});
router.get('/gmail/result', (req, res) => req.query.status === 'connected'
  ? gmailPage(res, 'Gmail quedó conectado. La conexión necesita una prueba antes de activar nuevos envíos.')
  : gmailPage(res, 'No se completó la conexión. Usa el mismo Gmail guardado como remitente y acepta el permiso de envío. La conexión anterior se conserva.', 400));
for (const action of ['authorize', 'disconnect']) {
  router.post(`/gmail/${action}`, requireAdmin, requirePermission('settings:mail'), googleLimit, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { return res.json(await gmail[action](req.body || {}, actorFromRequest(req))); }
    catch (error) { return res.status(422).json({ ok: false, message: error instanceof GmailConnectionError
      ? error.message : 'No se pudo actualizar la conexión. Recarga el panel y vuelve a intentar.' }); }
  });
}

function actorFromRequest(req) {
  return req.adminUserId || null;
}

function sendMailSettingsError(res, error) {
  if (!(error instanceof MailSettingsError)) return false;
  res.status(error.status || 400).json({
    ok: false,
    error: error.code || 'MAIL_SETTINGS_ERROR',
    message: error.message,
    details: Array.isArray(error.details) ? error.details : [],
  });
  return true;
}

function unexpectedMessage(error, fallback) {
  const message = String(error?.message || '');
  if (/MAIL_ENCRYPTION_KEY|cifrad|decrypt|auth/i.test(message)) {
    return 'No fue posible proteger la clave de correo. Contacta al soporte técnico.';
  }
  return fallback;
}

router.get(
  '/',
  requireAdmin,
  requirePermission('settings:mail'),
  async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.json(await getMailSettings());
    } catch (error) {
      if (sendMailSettingsError(res, error)) return undefined;
      error.message = unexpectedMessage(error, 'No se pudo cargar la configuración de correo.');
      return next(error);
    }
  }
);

router.put(
  '/',
  requireAdmin,
  requirePermission('settings:mail'),
  async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.json(await updateMailSettings(req.body || {}, {
        actor: actorFromRequest(req),
      }));
    } catch (error) {
      if (sendMailSettingsError(res, error)) return undefined;
      return res.status(422).json({
        ok: false,
        error: 'MAIL_SETTINGS_SAVE_ERROR',
        message: unexpectedMessage(error, 'No se pudo guardar la configuración de correo.'),
        details: [],
      });
    }
  }
);

router.post(
  '/test',
  requireAdmin,
  requirePermission('settings:mail_test'),
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.json(await testMailSettings(req.body || {}, {
        actor: actorFromRequest(req),
      }));
    } catch (error) {
      if (sendMailSettingsError(res, error)) return undefined;
      return next(error);
    }
  }
);

module.exports = router;
module.exports.actorFromRequest = actorFromRequest;
module.exports.sendMailSettingsError = sendMailSettingsError;
