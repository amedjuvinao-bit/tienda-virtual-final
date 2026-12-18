import { useEffect, useRef, useState } from 'react';
import { useOrdersApi } from './useOrdersApi';

export default function TenantAutomationStatus({ canRetry = false }) {
  const api = useOrdersApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const pending = useRef(false);
  const lifetime = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    pending.current = false;
    setData(null); setError(''); setBusy(false);
    api.getAutomation({ signal: controller.signal }).then(response => {
      if (!controller.signal.aborted) setData(response.data.data);
    }).catch(() => { if (!controller.signal.aborted) setError('No se pudo consultar el proceso automático.'); });
    return () => controller.abort();
  }, [api, version]);
  async function retry() {
    if (pending.current || data?.maintenance?.status !== 'dead' || !canRetry) return;
    pending.current = true; setBusy(true); setError('');
    const controller = lifetime.current;
    try {
      await api.retryAutomation(data.maintenance._id);
      if (!controller.signal.aborted) setVersion(value => value + 1);
    } catch { if (!controller.signal.aborted) setError('No se pudo reanudar la tarea. Actualiza su estado antes de intentar nuevamente.'); }
    finally { if (!controller.signal.aborted) { pending.current = false; setBusy(false); } }
  }
  const task = data?.maintenance;
  const label = task?.status === 'dead' ? 'Necesita revisión' : task?.status === 'processing' ? 'En curso'
    : task?.attempts > 0 ? 'Reintento programado' : task?.lastSuccessAt ? 'Programado' : 'Esperando primera ejecución';
  const blocked = kind => (data?.totals || []).filter(row => row._id.kind === kind && row._id.status === 'blocked').reduce((sum, row) => sum + row.count, 0);
  return <section aria-label="Procesos automáticos del negocio" className="w-full rounded-xl border p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <strong>Procesos automáticos</strong>
      <button type="button" disabled={busy} onClick={() => setVersion(value => value + 1)} className="rounded-lg border px-3 py-2">Actualizar estado</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!data ? <p role="status">{error ? 'Estado no disponible.' : 'Consultando…'}</p> : <>
      <p role="status">Reservas vencidas: {label}.</p>
      {task?.lastSuccessAt && <p>Última ejecución: {new Date(task.lastSuccessAt).toLocaleString('es-CO')}.</p>}
      {task?.attempts > 0 && task.status === 'pending' && <p>Próximo intento: {new Date(task.nextAttemptAt).toLocaleString('es-CO')}.</p>}
      <p>Facturación pendiente de habilitación: {blocked('invoice')}. Entregas automáticas pendientes de habilitación: {blocked('fulfillment')}.</p>
      {task?.status === 'dead' && <p role="alert">El proceso se detuvo tras varios intentos. Revisa el inventario antes de reanudarlo.</p>}
      {task?.status === 'dead' && canRetry && <button type="button" disabled={busy} onClick={retry} className="mt-2 rounded-lg border px-3 py-2 font-bold">{busy ? 'Reanudando…' : 'Reanudar proceso'}</button>}
    </>}
  </section>;
}
