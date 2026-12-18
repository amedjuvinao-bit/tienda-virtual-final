import { useEffect, useRef, useState } from 'react';
import { useFinanceWorkspace } from './useFinanceApi';
export function useTenantFactus() {
  const scope = useFinanceWorkspace(), api = scope.api, permissions = scope.profile.permissions;
  const canConfigure = permissions.includes('billing:settings');
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0), [after, setAfter] = useState('');
  const lifetime = useRef(null), pending = useRef(false), root = '/api/admin/factus';
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller; pending.current = false;
    setData(null); setError(''); setBusy(false);
    const options = { signal: controller.signal };
    Promise.all([
      api.get(root + '/jobs' + (after ? `?after=${after}` : ''), options),
      canConfigure ? api.get(root + '/profile', options) : null,
      canConfigure ? api.get(root + '/branches', options) : null,
    ]).then(([jobs, profile, branches]) => {
      if (!controller.signal.aborted) setData({ jobs: jobs.data.data, profile: profile?.data.data, branches: branches?.data.data || [] });
    }).catch(() => { if (!controller.signal.aborted) setError('No se pudo consultar Factus de este negocio.'); });
    return () => controller.abort();
  }, [api, version, after, canConfigure]);
  async function mutate(method, path, payload) {
    if (pending.current || !lifetime.current || lifetime.current.signal.aborted) return false;
    const controller = lifetime.current;
    pending.current = true; setBusy(true); setError('');
    try {
      await api[method](root + path, payload, { signal: controller.signal, timeout: 60_000 });
      if (controller.signal.aborted) return false;
      if (['/profile', '/verify', '/activation'].includes(path) && scope.refreshWorkspace) scope.refreshWorkspace();
      else setVersion(n => n + 1);
      return true;
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure?.response?.data?.message || 'No se pudo completar la operación. Actualiza su estado antes de reintentar.');
      return false;
    } finally { if (!controller.signal.aborted) { pending.current = false; setBusy(false); } }
  }
  async function download(operation, type) {
    if (pending.current) return;
    const controller = lifetime.current; pending.current = true; setBusy(true); setError('');
    try {
      const response = await api.get(`${root}/operations/${operation._id}/${type}`, { signal: controller.signal, responseType: 'blob', timeout: 30_000 });
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(response.data), link = document.createElement('a');
      try { link.href = url; link.download = `${operation.number}.${type}`; document.body.append(link); link.click(); }
      finally { link.remove(); URL.revokeObjectURL(url); }
    } catch { if (!controller.signal.aborted) setError('No se pudo verificar y descargar el documento de este negocio.'); }
    finally { if (!controller.signal.aborted) { pending.current = false; setBusy(false); } }
  }
  return { data, error, busy, canConfigure, can: p => permissions.includes(p), mutate, download,
    refresh: () => scope.refreshWorkspace ? scope.refreshWorkspace() : setVersion(v => v + 1), next: cursor => setAfter(cursor || ''), after };
}
