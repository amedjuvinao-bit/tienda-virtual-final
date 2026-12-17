import { useState } from 'react';
import { useOrdersApi } from './useOrdersApi';

export default function TenantReservationMaintenanceButton({ onCompleted, onError }) {
  const api = useOrdersApi();
  const [busy, setBusy] = useState(false);
  async function expire() {
    setBusy(true);
    try { await api.expireReservations(); onCompleted?.(); }
    catch { onError?.('No se pudieron liberar las reservas vencidas.'); }
    finally { setBusy(false); }
  }
  return <button type="button" disabled={busy} onClick={expire} className="rounded-xl border px-4 py-2 text-sm font-bold">
    {busy ? 'Actualizando…' : 'Liberar reservas vencidas'}
  </button>;
}
