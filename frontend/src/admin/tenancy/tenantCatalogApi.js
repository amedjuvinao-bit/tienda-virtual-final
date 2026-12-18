import axios from 'axios';

const TENANT_ID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;
const ROUTES = [
  ['/api/admin/product-variants', '/variants'], ['/api/admin/inventory', '/inventory'],
  ['/api/admin/branches', '/branches'], ['/api/products', '/products'], ['/api/geo', '/geo'], ['/api/uploads', '/uploads'],
];

export function createTenantCatalogApi(tenantId, transport) {
  return createTenantWorkspaceApi(tenantId, transport, 'catalog', ROUTES);
}

export function createTenantCustomersApi(tenantId, transport) {
  return createTenantWorkspaceApi(tenantId, transport, 'customers', [
    ['/api/admin/customer-follow-ups', '/follow-ups'], ['/api/admin/customers', '/records'], ['/api/admin/branches', '/branches'],
  ]);
}


export function createTenantOrdersApi(tenantId, transport) {
  return createTenantWorkspaceApi(tenantId, transport, 'orders', [
    ['/api/cart/admin', '/carts'], ['/api/orders', '/records'], ['/api/admin/branches', '/branches'], ['/api/geo', '/geo'],
  ]);
}

export function createTenantFinanceApi(tenantId, transport) {
  return createTenantWorkspaceApi(tenantId, transport, 'finance', [
    ['/api/admin/payment-settings', '/payment-settings'], ['/api/admin/payment-attempts', '/payment-attempts'], ['/api/admin/billing', '/billing'], ['/api/admin/factus', '/factus'],
  ]);
}

function createTenantWorkspaceApi(tenantId, transport, namespace, routes) {
  if (!TENANT_ID.test(tenantId || '')) throw new Error('Elige un negocio válido.');
  const root = `/api/saas/tenants/${tenantId}/${namespace}`;
  const lifetime = new AbortController();
  let disposed = false;
  async function request(method, path, data, options = {}, direct = false) {
    if (disposed) throw new axios.CanceledError('El negocio seleccionado cambió.');
    let url;
    if (direct) url = root + path;
    else {
      const route = routes.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`));
      if (!route) throw new Error('Esta operación todavía no está disponible en el catálogo del negocio.');
      url = root + route[1] + path.slice(route[0].length);
    }
    if (/\.\.|%2e|%2f|%5c|\\|#|:\/\//i.test(url.slice(root.length))) throw new Error('La ruta del catálogo no es válida.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    for (const signal of [lifetime.signal, options.signal].filter(Boolean)) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', abort, { once: true });
    }
    const { baseURL, url: ignoredUrl, method: ignoredMethod, ...safeOptions } = options;
    try {
      const config = { ...safeOptions, signal: controller.signal };
      const response = ['get', 'delete'].includes(method) ? await transport[method](url, config) : await transport[method](url, data, config);
      if (disposed || controller.signal.aborted) throw new axios.CanceledError('El negocio seleccionado cambió.');
      return response;
    } finally {
      for (const signal of [lifetime.signal, options.signal].filter(Boolean)) signal.removeEventListener('abort', abort);
    }
  }
  const client = {
    tenantId,
    get: (url, options) => request('get', url, undefined, options),
    delete: (url, options) => request('delete', url, undefined, options),
    post: (url, data, options) => request('post', url, data, options),
    put: (url, data, options) => request('put', url, data, options),
    patch: (url, data, options) => request('patch', url, data, options),
    getContext: () => request('get', '/context', undefined, {}, true),
    initialize: () => request('post', '/initialize', {}, {}, true),
    getAutomation: options => request('get', '/automation', undefined, options, true),
    retryAutomation: id => {
      if (!/^[a-f\d]{24}$/.test(id || '')) throw new Error('Tarea inválida.');
      return request('post', `/automation/${id}/retry`, {}, {}, true);
    },
    expireReservations: () => request('post', '/reservations/expire', {}, {}, true),
    async upload(file, options) {
      const form = new FormData(); form.append('image', file);
      const response = await client.post('/api/uploads', form, { ...options, headers: { ...options?.headers, 'Content-Type': undefined } });
      if (!response.data?.url) throw new Error('No se pudo cargar la imagen.');
      return response.data.url;
    },
    dispose() { disposed = true; lifetime.abort(); },
  };
  return client;
}
