import React, { useState } from 'react';
import { Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { authorizeAdminGmail, disconnectAdminGmail } from '../../api/adminMailSettingsApi';

export default function GmailConnectionCard({ connection = {}, revision, dirty, onReload, onFeedback }) {
  const [busy, setBusy] = useState(false);
  async function connect() {
    if (dirty) { onFeedback({ type: 'warning', message: 'Guarda primero los cambios antes de conectar Gmail.' }); return; }
    // Open synchronously so browsers do not block the authorization window.
    const popup = window.open('about:blank', '_blank');
    if (!popup) { onFeedback({ type: 'warning', message: 'Permite abrir la ventana de Google para conectar la cuenta.' }); return; }
    popup.opener = null;
    try {
      setBusy(true);
      const result = await authorizeAdminGmail({ revision });
      const url = new URL(result.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/api/admin/mail-settings/gmail/start' || !/^[a-f\d]{64}$/.test(url.searchParams.get('ticket') || '')) throw new Error();
      popup.location.href = url.href;
      onFeedback({ type: 'info', message: 'Autoriza el Gmail remitente en Google. Al terminar, vuelve aquí y pulsa Recargar conexión.' });
    } catch (error) {
      popup.close();
      onFeedback({ type: 'error', message: error.userMessage || 'No se pudo abrir la conexión con Google.' });
    } finally { setBusy(false); }
  }
  async function disconnect() {
    if (dirty) { onFeedback({ type: 'warning', message: 'Guarda o descarta los cambios antes de desconectar.' }); return; }
    try { setBusy(true); await disconnectAdminGmail({ revision }); await onReload(); }
    catch (error) { onFeedback({ type: 'error', message: error.userMessage || 'No se pudo desconectar Gmail.' }); }
    finally { setBusy(false); }
  }
  return (
    <div className="mail-google-card">
      <ShieldCheck aria-hidden="true" />
      <div>
        <h3>Conectar con Google</h3>
        <p>Autoriza el envío desde tu Gmail. La tienda no necesita tu contraseña de Google.</p>
        {connection.connected ? <p><b>Cuenta conectada:</b> {connection.email}</p> : null}
        {!connection.available ? <p role="status">La conexión con Google está pendiente de preparación por soporte.</p> : null}
        <div className="mail-google-card__actions">
          <button type="button" className="mail-button mail-button--primary" onClick={connect} disabled={busy || !connection.available || dirty}>
            {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} {connection.connected ? 'Volver a conectar Gmail' : 'Conectar Gmail'}
          </button>
          <button type="button" className="mail-button" onClick={onReload} disabled={busy || dirty}><RefreshCw /> Recargar conexión</button>
          {connection.connected ? <button type="button" className="mail-button" onClick={disconnect} disabled={busy || dirty}>Desconectar Gmail de la tienda</button> : null}
        </div>
        <small>Conecta el mismo correo guardado como remitente. Después selecciona Gmail con Google, guarda, envía una prueba y activa los correos.</small>
      </div>
    </div>
  );
}
