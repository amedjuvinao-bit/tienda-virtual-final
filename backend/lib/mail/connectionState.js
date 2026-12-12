'use strict';
const { gmailConfiguration } = require('./gmailConfiguration');

function gmailConnected(settings, configuration = gmailConfiguration()) {
  return Boolean(configuration.available && settings?.gmailConfigurationHash === configuration.configurationHash &&
    (settings.gmailRefreshTokenEncrypted || settings.hasGmailConnection) && settings.gmailEmail &&
    settings.gmailEmail.toLowerCase() === String(settings.fromEmail || '').toLowerCase());
}

function hasConfiguredMailTransport(settings, configuration) {
  if (settings?.provider === 'gmail_api') return gmailConnected(settings, configuration);
  return Boolean(settings?.fromEmail && settings.smtpHost && settings.smtpPort && settings.smtpUser &&
    (settings.smtpPasswordEncrypted || settings.hasSmtpPassword));
}
module.exports = { gmailConnected, hasConfiguredMailTransport };
