'use strict';

// backend/security/adminRoutePermissionMap.js
// Mapa global de rutas administrativas protegidas.
// Este archivo NO autentica y NO bloquea por sí solo.
// Solo define qué permiso exige cada ruta administrativa.
// El middleware global lo usará en el siguiente paso.

const {
  canonicalPermission,
  isKnownPermission,
} = require('./adminPermissionCatalog');
const {
  resolveSiteSettingsWritePermissions,
} = require('./siteSettingsWritePermissions');
const { requiredUserWritePermissions } = require('./adminUserWritePolicy');

const ADMIN_ROUTE_PERMISSION_RULES = [
  ...[
    ['PUT', '/profile', 'billing:settings'], ['POST', '/verify', 'billing:settings'], ['POST', '/activation', 'billing:settings'],
    ['POST', '/orders/:id/invoice', 'billing:create'], ['POST', '/invoices/:id/credit-note', 'billing:credit_note'], ['POST', '/jobs/:id/retry', 'billing:retry'],
  ].map(([method, path, permission]) => ({ method, path: '/api/saas/tenants/:tenantId/finance/factus' + path, permission, audit: true, sensitive: true, description: 'Administrar Factus del negocio y su entorno fiscal autorizado.' })),
  { method: 'POST', path: '/api/saas/tenants/:tenantId/orders/automation/:id/retry', permission: 'orders:status', audit: true, description: 'Reanudar el mantenimiento automático detenido del negocio.' },
  { method: 'POST', path: '/api/saas/tenants/:tenantId/orders/reservations/expire', permission: 'orders:status', audit: true, description: 'Liberar las reservas vencidas del negocio autorizado.' },
  { method: 'GET', path: '/api/admin/tiktok-settings/feed', permission: 'appearance:view', description: 'Consultar publicaciones desde Apariencia.' },
  { method: 'POST', path: '/api/admin/tiktok-settings/refresh-feed', permission: 'appearance:view', description: 'Actualizar publicaciones desde Apariencia.' },
  { method: 'GET', path: '/api/tiktok/admin/feed', permission: 'appearance:view', description: 'Consultar publicaciones para la selección de Apariencia.' },
  { method: 'POST', path: '/api/tiktok/admin/refresh', permission: 'appearance:view', description: 'Actualizar publicaciones para la selección de Apariencia.' },
  ...['GET', 'PUT'].map(method => ({ method, path: '/api/admin/tiktok-settings', permission: 'settings:tiktok', audit: method !== 'GET', danger: method !== 'GET', description: 'Administrar la conexión privada de TikTok.' })),
  ...['authorize', 'sync', 'disconnect'].map(action => ({ method: 'POST', path: `/api/admin/tiktok-settings/${action}`, permission: 'settings:tiktok', audit: true, danger: true, description: 'Gestionar la cuenta conectada de TikTok.' })),
  ...['qr', 'qr/cancel', 'qr/check'].map(action => ({ method: 'POST', path: `/api/admin/tiktok-settings/${action}`, permission: 'settings:tiktok', audit: action !== 'qr/check', danger: action !== 'qr/check', description: 'Autorizar la cuenta de TikTok por QR.' })),
  { method: 'GET', path: '/api/admin/instagram-settings/feed', permission: 'appearance:view', description: 'Consultar publicaciones desde Apariencia.' },
  { method: 'POST', path: '/api/admin/instagram-settings/refresh-feed', permission: 'appearance:view', description: 'Actualizar publicaciones desde Apariencia.' },
  { method: 'GET', path: '/api/instagram/admin/feed', permission: 'appearance:view', description: 'Consultar publicaciones para la selección de Apariencia.' },
  { method: 'POST', path: '/api/instagram/admin/refresh', permission: 'appearance:view', description: 'Actualizar publicaciones para la selección de Apariencia.' },
  ...['GET', 'PUT'].map(method => ({ method, path: '/api/admin/instagram-settings', permission: 'settings:instagram', audit: method !== 'GET', danger: method !== 'GET', description: 'Administrar la conexión privada de Instagram.' })),
  ...['authorize', 'connect-token', 'sync', 'disconnect'].map(action => ({ method: 'POST', path: `/api/admin/instagram-settings/${action}`, permission: 'settings:instagram', audit: true, danger: true, description: 'Gestionar la cuenta conectada de Instagram.' })),

  /* =========================================================
   * DASHBOARD / REPORTES
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/dashboard',
    permission: 'dashboard:view',
    description: 'Ver dashboard administrativo.',
  },
  {
    method: 'GET',
    path: '/api/admin/reports',
    permission: 'reports:view',
    description: 'Ver reportes administrativos.',
  },
  {
    method: 'GET',
    path: '/api/admin/reports/export',
    permission: 'reports:export',
    description: 'Exportar reportes administrativos.',
    audit: true,
  },

  /* =========================================================
   * PRODUCTOS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/products/admin/list',
    permission: 'products:view',
    description: 'Listar productos con paginación administrativa.',
  },
  {
    method: 'POST',
    path: '/api/products/admin/bulk/update',
    permission: 'products:update',
    description: 'Actualizar productos seleccionados en bloque.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/products/admin/bulk/archive',
    permission: 'products:delete',
    description: 'Retirar productos seleccionados en bloque.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/products/admin/reviews',
    permission: 'products:reviews',
    description: 'Ver reseñas administrativas de productos.',
  },
  {
    method: 'GET',
    path: '/api/products/admin/taxonomy',
    permission: 'products:view',
    description: 'Ver categorías y colecciones de productos.',
  },
  {
    method: 'POST',
    path: '/api/products/admin/taxonomy',
    permission: 'products:update',
    description: 'Crear categorías o colecciones de productos.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/products/admin/taxonomy/:taxonomyId',
    permission: 'products:update',
    description: 'Editar categorías o colecciones de productos.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/products/admin/taxonomy/:taxonomyId',
    permission: 'products:update',
    description: 'Retirar categorías o colecciones de productos.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/products/admin/:id',
    permission: 'products:view',
    description: 'Ver detalle administrativo de un producto.',
  },
  {
    method: 'PATCH',
    path: '/api/products/:id/reviews/:reviewId',
    permission: 'products:reviews',
    description: 'Moderar reseña de producto.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/products/:id/reviews/:reviewId',
    permission: 'products:reviews',
    description: 'Eliminar reseña de producto.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/products',
    permission: 'products:create',
    description: 'Crear producto.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/products/:id',
    permission: 'products:update',
    description: 'Editar producto.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/products/:id',
    permission: 'products:update',
    description: 'Editar parcialmente producto.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/products/:id',
    permission: 'products:delete',
    description: 'Eliminar producto.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * INVENTARIO POR SEDES
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/inventory/meta',
    permission: 'inventory:view',
    description: 'Ver información base del módulo de inventario por sedes.',
  },
  {
    method: 'GET',
    path: '/api/admin/inventory/stock',
    permission: 'inventory:view',
    description: 'Ver stock actual por sede, producto y variante.',
  },
  {
    method: 'GET',
    path: '/api/admin/inventory/branches/:branchId/stock',
    permission: 'inventory:view',
    description: 'Ver resumen de stock de una sede.',
  },
  {
    method: 'GET',
    path: '/api/admin/inventory/movements',
    permission: 'inventory:view',
    description: 'Ver historial de movimientos de inventario.',
  },
  {
    method: 'GET',
    path: '/api/admin/inventory/movements/:id',
    permission: 'inventory:view',
    description: 'Ver detalle de movimiento de inventario.',
  },
  {
    method: 'POST',
    path: '/api/admin/inventory/movements',
    permission: 'inventory:adjust',
    description: 'Crear movimiento de entrada, salida o ajuste de inventario.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/inventory/approvals',
    permission: 'inventory:view',
    description: 'Ver solicitudes pendientes de aprobación de inventario.',
  },
  {
    method: 'POST',
    path: '/api/admin/inventory/movements/:id/approve',
    permission: 'inventory:approve',
    description: 'Aprobar y aplicar una solicitud de inventario.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/inventory/movements/:id/reject',
    permission: 'inventory:approve',
    description: 'Rechazar una solicitud de inventario sin afectar existencias.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * ÓRDENES
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/orders/admin',
    query: { format: 'csv' },
    permission: 'orders:export',
    additionalPermissions: ['orders:view'],
    description: 'Exportar el listado filtrado de órdenes.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/admin',
    permission: 'orders:view',
    description: 'Listar órdenes en administración.',
  },
  {
    method: 'GET',
    path: '/api/orders/admin/operations/health',
    permission: 'orders:view',
    description: 'Consultar métricas, umbrales y alertas operativas de órdenes.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/admin/export',
    permission: 'orders:export',
    additionalPermissions: ['orders:view'],
    description: 'Exportar órdenes con filtros avanzados.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/admin/bulk',
    permission: 'orders:bulk',
    description: 'Ejecutar acciones masivas sobre órdenes.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/status',
    permission: 'orders:status',
    description: 'Cambiar estado de orden.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/payments/manual-confirmation',
    permission: 'orders:confirm_manual_payment',
    description: 'Confirmar un pago manual con evidencia financiera persistida.',
    audit: true,
    danger: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/fulfillment/services/:serviceId',
    permission: 'orders:fulfillment',
    description: 'Actualizar la programación y estado de una prestación.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/fulfillment/logistics',
    permission: 'orders:view',
    description: 'Consultar preparación, envíos, seguimiento, SLA e incidencias.',
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/initialize',
    permission: 'orders:fulfillment',
    description: 'Crear envíos por sede desde las asignaciones confirmadas.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId',
    permission: 'orders:fulfillment',
    description: 'Operar picking, packing, despacho, entrega e incidencias.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/admin/shipping/providers',
    permission: 'orders:view',
    description: 'Consultar transportadoras disponibles sin exponer credenciales.',
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId/rates',
    permission: 'orders:fulfillment',
    description: 'Cotizar un envío con una transportadora configurada.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId/label',
    permission: 'orders:fulfillment',
    description: 'Generar una guía externa con idempotencia.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId/tracking/sync',
    permission: 'orders:fulfillment',
    description: 'Sincronizar el seguimiento de una guía externa.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId/pickup',
    permission: 'orders:fulfillment',
    description: 'Programar una recolección de transportadora con idempotencia.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId/webhook/test',
    permission: 'orders:fulfillment',
    description: 'Simular un evento de seguimiento para una guía Sandbox.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId/handoff/dropoff',
    permission: 'orders:fulfillment',
    description: 'Confirmar que una guía se entregará en un punto autorizado.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/fulfillment/logistics/shipments/:shipmentId/label/cancel',
    permission: 'orders:fulfillment',
    description: 'Cancelar una guía externa con idempotencia.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/printed',
    permission: 'orders:mark_printed',
    description: 'Marcar o desmarcar orden como impresa.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/archived',
    permission: 'orders:archive',
    description: 'Archivar o desarchivar orden.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/customer-data',
    permission: 'orders:customer_data',
    description: 'Editar datos de cliente o facturación de la orden.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/orders/:id/tags',
    permission: 'orders:tags',
    description: 'Editar etiquetas internas de la orden.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/notes',
    permission: 'orders:view',
    description: 'Ver notas internas de la orden.',
  },
  {
    method: 'POST',
    path: '/api/orders/:id/notes',
    permission: 'orders:notes',
    description: 'Crear nota interna de orden.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/notes/:noteId',
    permission: 'orders:notes',
    description: 'Editar nota interna de orden.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/orders/:id/notes/:noteId',
    permission: 'orders:notes',
    description: 'Eliminar nota interna de orden.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/timeline',
    permission: 'orders:view',
    description: 'Ver historial de la orden.',
  },
  {
    method: 'GET',
    path: '/api/orders/:id',
    permission: 'orders:view',
    description: 'Consultar el detalle administrativo de una orden.',
  },
  {
    method: 'POST',
    path: '/api/orders/:id/email',
    permission: 'orders:email',
    description: 'Enviar correo relacionado con la orden.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/customer-notifications/whatsapp/preview',
    permission: 'orders:email',
    description: 'Preparar la vista previa del estado de una orden para WhatsApp.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/customer-notifications/whatsapp/opened',
    permission: 'orders:email',
    description: 'Registrar la apertura asistida del informe de una orden en WhatsApp.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/pdf',
    permission: 'billing:download',
    description: 'Descargar PDF de orden/factura.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/receipt-pdf',
    permission: 'billing:download',
    description: 'Descargar el comprobante comercial interno de la orden.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/invoice-xml',
    permission: 'billing:download',
    description: 'Descargar XML de factura electrónica.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/orders/returns/policy',
    permission: 'orders:view',
    description: 'Consultar la política versionada de devoluciones.',
  },
  {
    method: 'PUT',
    path: '/api/orders/returns/policy',
    permission: 'settings:store',
    description: 'Editar la política global de devoluciones y cambios.',
    audit: true,
    sensitive: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/returns',
    permission: 'orders:view',
    description: 'Consultar elegibilidad y expedientes RMA de la orden.',
  },
  {
    method: 'POST',
    path: '/api/orders/:id/returns',
    permission: 'orders:returns',
    description: 'Crear una solicitud de devolución o cambio RMA.',
    audit: true,
    danger: true,
  },
  {
    method: 'PATCH',
    path: '/api/orders/:id/returns/:returnId',
    permission: 'orders:returns',
    description: 'Autorizar, recibir, inspeccionar o cancelar un RMA.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/returns/:returnId/refund',
    permission: 'orders:refund',
    description: 'Resolver un RMA inspeccionado mediante reembolso.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/returns/:returnId/exchange',
    permission: 'orders:returns',
    description: 'Resolver un RMA mediante una orden de reemplazo real.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/returns/:returnId/exchange/automatic',
    permission: 'orders:returns',
    description: 'Crear una orden de cambio y reservar su inventario automáticamente.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/returns/:returnId/store-credit',
    permission: 'orders:refund',
    description: 'Resolver un RMA mediante saldo a favor trazable.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/refund',
    permission: 'orders:refund',
    description: 'Registrar reembolso o devolución.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/orders/:id/refunds',
    permission: 'orders:view',
    description: 'Consultar reembolsos y conciliación de la orden.',
  },
  {
    method: 'POST',
    path: '/api/orders/:id/refunds/:refundId/confirm-payment',
    permission: 'orders:refund',
    description: 'Confirmar manualmente el desembolso de un reembolso.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/orders/:id/refunds/:refundId/automate',
    permission: 'orders:refund',
    description: 'Automatizar reembolso y conciliación con nota crédito.',
    audit: true,
    danger: true,
  },
  /* =========================================================
   * CUPONES / PROMOCIONES
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/coupons/summary',
    permission: 'coupons:view',
    description: 'Consultar métricas y alertas operativas de cupones.',
  },
  {
    method: 'GET',
    path: '/api/admin/coupons/export',
    permission: 'coupons:export',
    additionalPermissions: ['coupons:view'],
    description: 'Exportar redenciones de cupones con los filtros activos.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/coupons/:id/operations',
    permission: 'coupons:view',
    description: 'Consultar trazabilidad y auditoría de un cupón.',
  },
  {
    method: 'GET',
    path: '/api/admin/coupons/:id/redemptions',
    permission: 'coupons:view',
    description: 'Listar redenciones de un cupón.',
  },
  {
    method: 'GET',
    path: '/api/admin/coupons/:id',
    permission: 'coupons:view',
    description: 'Consultar el detalle de un cupón.',
  },
  {
    method: 'GET',
    path: '/api/admin/coupons',
    permission: 'coupons:view',
    description: 'Listar cupones con filtros y paginación.',
  },
  {
    method: 'POST',
    path: '/api/admin/coupons',
    permission: 'coupons:create',
    description: 'Crear un cupón.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/coupons/:id',
    permission: 'coupons:update',
    description: 'Editar reglas y vigencia de un cupón.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/coupons/:id/status',
    permission: 'coupons:update',
    description: 'Cambiar el estado de un cupón.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/admin/coupons/:id',
    permission: 'coupons:delete',
    description: 'Eliminar lógicamente un cupón.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * CARRITOS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/cart/admin/summary',
    permission: 'carts:view',
    description: 'Consultar resumen ejecutivo de carritos.',
  },
  {
    method: 'POST',
    path: '/api/cart/admin/export',
    permission: 'carts:export',
    description: 'Exportar carritos filtrados o seleccionados.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/cart/admin/follow-ups',
    permission: 'carts:recover',
    description: 'Registrar seguimientos comerciales seleccionados.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/cart/admin',
    permission: 'carts:view',
    description: 'Listar carritos administrativos.',
  },
  {
    method: 'PATCH',
    path: '/api/cart/admin/:id/items',
    permission: 'carts:delete',
    description: 'Actualizar articulos de un carrito desde administracion.',
    audit: true,
    danger: true,
  },
  {
    method: 'PUT',
    path: '/api/cart/admin/:id',
    permission: 'carts:delete',
    description: 'Modificar o vaciar un carrito desde administración.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/cart/admin/export',
    permission: 'carts:export',
    description: 'Exportar carritos.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/cart/admin/:id/notes',
    permission: 'carts:recover',
    description: 'Agregar una nota interna a un carrito.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/cart/admin/:id/tags',
    permission: 'carts:recover',
    description: 'Actualizar etiquetas administrativas de un carrito.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/cart/admin/:id/recovery-link',
    permission: 'carts:recover',
    description: 'Generar un enlace seguro de recuperacion de carrito.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/cart/admin/:id/recoveries',
    permission: 'carts:recover',
    description: 'Enviar o registrar una recuperacion de carrito.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/cart/admin/:id',
    permission: 'carts:view',
    description: 'Consultar el detalle administrativo de un carrito.',
  },
  {
    method: 'DELETE',
    path: '/api/cart/admin/:id',
    permission: 'carts:delete',
    description: 'Eliminar carrito desde administración.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * FAVORITOS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/favorites/admin',
    permission: 'favorites:view',
    description: 'Listar favoritos administrativos.',
  },
  {
    method: 'GET',
    path: '/api/favorites/admin/export',
    permission: 'favorites:export',
    description: 'Exportar favoritos.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/favorites/admin/summary',
    permission: 'favorites:view',
    description: 'Consultar indicadores administrativos de favoritos.',
  },
  {
    method: 'GET',
    path: '/api/favorites/admin/:id',
    permission: 'favorites:view',
    description: 'Consultar detalle administrativo de favoritos.',
  },
  {
    method: 'DELETE',
    path: '/api/favorites/admin/:id/items/:itemId',
    permission: 'favorites:delete',
    description: 'Retirar un producto de favoritos desde administración.',
    audit: true,
    danger: true,
  },
  {
    method: 'DELETE',
    path: '/api/favorites/admin/:id',
    permission: 'favorites:delete',
    description: 'Eliminar favoritos desde administración.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * FACTURACIÓN ELECTRÓNICA / DIAN / FACTUS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/billing/summary',
    permission: 'billing:view',
    description: 'Consultar resumen de facturación electrónica.',
  },
  {
    method: 'GET',
    path: '/api/admin/billing/operations/health',
    permission: 'billing:view',
    description: 'Consultar monitoreo operativo de facturación electrónica.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/billing/documents',
    permission: 'billing:view',
    description: 'Listar documentos de facturación electrónica.',
  },
  {
    method: 'GET',
    path: '/api/admin/billing/credit-notes',
    permission: 'billing:view',
    description: 'Listar notas crédito electrónicas.',
  },
  {
    method: 'GET',
    path: '/api/admin/billing/pending-orders',
    permission: 'billing:view',
    description: 'Listar órdenes pendientes por facturar.',
  },
  {
    method: 'GET',
    path: '/api/admin/billing/orders/:orderId/preflight',
    permission: 'billing:create',
    description: 'Revisar la fotografía fiscal exacta antes de emitir una factura electrónica.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/billing/orders/:orderId/generate',
    permission: 'billing:create',
    description: 'Generar factura electrónica desde una orden.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/billing/settings',
    permission: 'billing:settings',
    description: 'Consultar configuración técnica de facturación.',
  },
  {
    method: 'GET',
    path: '/api/dian-provider-test',
    permission: 'billing:view',
    description: 'Consultar estado de proveedor de facturación electrónica.',
  },
  {
    method: 'POST',
    path: '/api/dian-provider-test',
    permission: 'billing:settings',
    description: 'Probar o configurar proveedor de facturación electrónica.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/dian-provider-test/sync',
    permission: 'billing:settings',
    description: 'Sincronizar configuración de proveedor de facturación.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/dian-provider-test/send',
    permission: 'billing:create',
    description: 'Enviar factura electrónica al proveedor.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/dian-provider-test/retry',
    permission: 'billing:retry',
    description: 'Reintentar facturación electrónica.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/billing/documents/:invoiceId/sync',
    permission: 'billing:retry',
    description: 'Consultar y actualizar el estado de una factura en el proveedor.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/billing/credit-notes/:invoiceId/:noteId/sync',
    permission: 'billing:retry',
    description: 'Consultar y actualizar el estado de una nota crédito en el proveedor.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/payments/admin/delete-factus-invoice/:orderId',
    permission: 'billing:retry',
    description: 'Eliminar en Factus una factura todavía no validada.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/payments/admin/create-credit-note/:orderId',
    permission: 'billing:credit_note',
    description: 'Crear una nota crédito electrónica desde una factura.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/payments/admin/retry-electronic-invoice/:orderId',
    permission: 'billing:retry',
    description: 'Reintentar la emisión de una factura electrónica.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/dian-provider/test-provider',
    permission: 'billing:settings',
    description: 'Validar la configuración del proveedor electrónico.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/dian-provider/numbering-ranges/credit-note',
    permission: 'billing:settings',
    description: 'Crear un rango oficial de notas crédito en Factus.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/dian-provider-test/:id/pdf',
    permission: 'billing:download',
    description: 'Descargar PDF electrónico.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/dian-provider-test/:id/xml',
    permission: 'billing:download',
    description: 'Descargar XML electrónico.',
    audit: true,
  },

  /* =========================================================
   * PAGOS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/payments/admin',
    permission: 'payments:view',
    description: 'Ver pagos administrativos.',
  },
  {
    method: 'POST',
    path: '/api/payments/admin/wompi/test-merchant',
    permission: 'settings:payments',
    description: 'Validar la configuración comercial de Wompi.',
    audit: true,
    sensitive: true,
  },
  {
    method: 'POST',
    path: '/api/payments/admin/sync',
    permission: 'payments:sync',
    description: 'Sincronizar pagos.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/payments/admin/refund',
    permission: 'payments:refund',
    description: 'Reembolsar pago.',
    audit: true,
    danger: true,
  },
  {
    method: 'PUT',
    path: '/api/payments/admin/settings',
    permission: 'payments:settings',
    description: 'Configurar proveedor de pagos.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * FINANZAS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/finance/branches',
    permission: 'finance:view',
    description: 'Listar únicamente las sedes disponibles para el usuario financiero.',
  },
  {
    method: 'GET',
    path: '/api/admin/finance/cost-centers',
    permission: 'finance:view',
    description: 'Consultar centros de costo financieros.',
  },
  {
    method: 'POST',
    path: '/api/admin/finance/cost-centers',
    permission: 'finance:budgets:manage',
    description: 'Crear un centro de costo financiero.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/finance/cost-centers/:id',
    permission: 'finance:budgets:manage',
    description: 'Actualizar un centro de costo financiero.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/finance/budgets',
    permission: 'finance:view',
    description: 'Consultar presupuestos dentro de las sedes autorizadas.',
  },
  {
    method: 'POST',
    path: '/api/admin/finance/budgets',
    permission: 'finance:budgets:manage',
    description: 'Crear un presupuesto mensual por sede y centro de costo.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/finance/budgets/:id',
    permission: 'finance:budgets:manage',
    description: 'Ajustar un presupuesto mensual con control de versión.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/finance/budget-control',
    permission: 'finance:view',
    description: 'Consultar comprometido, ejecutado y disponible del presupuesto.',
  },
  {
    method: 'GET',
    path: '/api/admin/finance/treasury',
    permission: 'finance:view',
    description: 'Consultar cartera, cuentas por pagar y vencimientos dentro de las sedes autorizadas.',
  },
  {
    method: 'POST',
    path: '/api/admin/finance/payables/:id/payments',
    permission: 'finance:treasury:manage',
    description: 'Registrar un abono auditable sobre una cuenta por pagar autorizada.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/admin/finance/closing-control',
    permission: 'finance:view',
    description: 'Consultar controles, diferencias y certificaciones del cierre financiero.',
  },
  {
    method: 'GET',
    path: '/api/admin/finance/closing-export',
    permission: 'finance:export',
    description: 'Exportar el informe ejecutivo del cierre financiero.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/finance/period-closes',
    permission: 'finance:periods:certify',
    description: 'Certificar un corte financiero mensual con versión y huella de integridad.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/admin/finance/summary',
    permission: 'finance:view',
    description: 'Consultar el resumen financiero dentro de las sedes autorizadas.',
  },
  {
    method: 'GET',
    path: '/api/admin/finance/sales',
    permission: 'finance:view',
    description: 'Consultar ventas financieras dentro de las sedes autorizadas.',
  },
  {
    method: 'GET',
    path: '/api/admin/finance/profit',
    permission: 'finance:view',
    description: 'Consultar rentabilidad y costos históricos autorizados.',
  },
  {
    method: 'GET',
    path: '/api/admin/finance/cash',
    permission: 'finance:view',
    description: 'Consultar consolidado financiero de caja por sedes autorizadas.',
  },
  {
    method: 'GET',
    path: '/api/admin/finance/expenses',
    permission: 'finance:view',
    description: 'Consultar gastos dentro de las sedes autorizadas.',
  },
  {
    method: 'POST',
    path: '/api/admin/finance/expenses',
    permission: 'finance:expenses',
    description: 'Registrar un gasto en una sede autorizada.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/finance/expenses/:id',
    permission: 'finance:expenses',
    description: 'Modificar un gasto dentro de las sedes autorizadas.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/admin/finance/expenses/:id',
    permission: 'finance:expenses:cancel',
    description: 'Anular justificadamente un gasto dentro de las sedes autorizadas.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/finance/expenses/:id/review',
    permission: 'finance:expenses:approve',
    description: 'Aprobar o rechazar una solicitud de gasto dentro de las sedes autorizadas.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/admin/finance/export',
    permission: 'finance:export',
    description: 'Exportar información financiera de sedes autorizadas.',
    audit: true,
  },

  /* =========================================================
   * PÁGINAS
   * ======================================================= */
  {
    method: 'POST',
    path: '/api/pages',
    permission: 'pages:create',
    description: 'Crear página.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/pages/:id',
    permission: 'pages:update',
    description: 'Editar página.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/pages/:id',
    permission: 'pages:update',
    description: 'Editar parcialmente página.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/pages/:id',
    permission: 'pages:delete',
    description: 'Eliminar página.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * POS / VENTAS FÍSICAS Y CAJA
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/pos/bootstrap',
    permission: 'pos:view',
    description: 'Consultar sedes, pagos y capacidades disponibles del POS.',
  },
  {
    method: 'GET',
    path: '/api/admin/pos/products',
    permission: 'pos:view',
    description: 'Buscar productos disponibles para venta física.',
  },
  {
    method: 'POST',
    path: '/api/admin/pos/sales/preview',
    permission: 'pos:view',
    description: 'Validar y calcular una venta POS antes de confirmarla.',
  },
  {
    method: 'POST',
    path: '/api/admin/pos/sales',
    permission: 'pos:sell',
    description: 'Confirmar una venta POS con inventario y caja transaccionales.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/pos/sales/:id/receipt',
    permission: 'pos:receipt',
    description: 'Consultar el comprobante de una venta POS.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/pos/sales/:id/receipt/pdf',
    permission: 'pos:receipt',
    description: 'Generar el PDF del comprobante POS sin emitir factura electrónica.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/pos/sales/:id/send-email',
    permission: 'pos:receipt',
    description: 'Enviar el comprobante POS por correo sin emitir factura electrónica.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/cash-sessions/current',
    permission: 'pos:view',
    description: 'Consultar la caja abierta de una sede autorizada.',
  },
  {
    method: 'GET',
    path: '/api/admin/cash-sessions/journey-summary',
    permission: 'pos:view',
    description: 'Consultar el consolidado conciliado de jornadas de caja como supervisor.',
  },
  {
    method: 'POST',
    path: '/api/admin/cash-sessions/journey-close',
    permission: 'pos:sell',
    description: 'Certificar el cierre diario consolidado de una sede como supervisor.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/cash-sessions',
    permission: 'pos:view',
    description: 'Listar sesiones de caja dentro de las sedes autorizadas.',
  },
  {
    method: 'GET',
    path: '/api/admin/cash-sessions/:id',
    permission: 'pos:view',
    description: 'Consultar una sesión de caja autorizada.',
  },
  {
    method: 'POST',
    path: '/api/admin/cash-sessions/open',
    permission: 'pos:sell',
    description: 'Abrir una caja en una sede autorizada.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/cash-sessions/:id/close',
    permission: 'pos:sell',
    description: 'Cerrar una caja como responsable o supervisor.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/cash-sessions/:id/movements',
    permission: 'pos:sell',
    description: 'Registrar un movimiento en una caja autorizada.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/cash-sessions/:id/movements/:movementId/review',
    permission: 'pos:sell',
    description: 'Aprobar o rechazar un movimiento pendiente como supervisor de caja.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/cash-sessions/:id/closing-reviews/:reviewId/review',
    permission: 'pos:sell',
    description: 'Aprobar o rechazar un arqueo extraordinario como supervisor de caja.',
    audit: true,
  },

  /* =========================================================
   * CONFIGURACIÓN / APARIENCIA / SITE SETTINGS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/site-settings/admin',
    permission: 'settings:view',
    description: 'Consultar configuración administrativa sin exponer secretos.',
  },
  {
    method: 'GET',
    path: '/api/site-settings/appearance',
    permission: 'appearance:view',
    description: 'Consultar Apariencia con revisión para el editor.',
  },
  {
    method: 'GET',
    path: '/api/admin/store-setup',
    permission: 'settings:store',
    description: 'Consultar el asistente de preparación del propietario.',
  },
  {
    method: 'PUT',
    path: '/api/admin/store-setup',
    permission: 'settings:store',
    description: 'Guardar el paso del asistente sin modificar datos del negocio.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/store-setup/open',
    permission: 'settings:store',
    description: 'Abrir una tienda nueva por confirmación del propietario con configuración comprobada.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/store-settings',
    permission: 'settings:store',
    description: 'Consultar los datos operativos del módulo Tienda.',
  },
  {
    method: 'PUT',
    path: '/api/admin/store-settings',
    permission: 'settings:store',
    description: 'Actualizar los datos operativos del módulo Tienda.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/backup-preferences',
    permission: 'settings:store',
    description: 'Consultar método de respaldo elegido por el propietario.',
  },
  {
    method: 'PUT',
    path: '/api/admin/backup-preferences',
    permission: 'settings:store',
    description: 'Elegir método de respaldo sin ejecutar copias ni cambiar el plan de Atlas.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/backup-preferences/runs',
    permission: 'settings:store',
    description: 'Consultar la trazabilidad de los respaldos del propietario.',
  },
  {
    method: 'GET',
    path: '/api/admin/backup-preferences/readiness',
    permission: 'settings:store',
    description: 'Comprobar si el servidor puede iniciar un respaldo desde el panel.',
  },
  {
    method: 'GET', path: '/api/admin/backup-preferences/media-readiness',
    permission: 'settings:store', description: 'Comprobar la preparación de la copia de archivos.',
  },
  {
    method: 'GET', path: '/api/admin/backup-preferences/media-runs',
    permission: 'settings:store', description: 'Consultar el historial de copias de archivos.',
  },
  {
    method: 'GET', path: '/api/admin/backup-preferences/media-runs/:id/record',
    permission: 'settings:store', description: 'Consultar el inventario verificado de una copia de archivos.',
  },
  {
    method: 'POST', path: '/api/admin/backup-preferences/media-start',
    permission: 'settings:store', description: 'Pausar la tienda y crear una copia cifrada de archivos.',
    audit: true, danger: true,
  },
  {
    method: 'POST', path: '/api/admin/backup-preferences/media-runs/:id/download',
    permission: 'settings:store', description: 'Descargar una copia cifrada de archivos con reautenticación.',
    audit: true, danger: true,
  },
  {
    method: 'POST', path: '/api/admin/backup-preferences/media-runs/:id/native-download',
    permission: 'settings:store', description: 'Autorizar una descarga de archivos del navegador con contraseña y 2FA.',
    audit: true, danger: true,
  },
  {
    method: 'GET', path: '/api/admin/backup-preferences/media-runs/:id/file',
    permission: 'settings:store', description: 'Transmitir un archivo cifrado con autorización de un solo uso.',
    audit: true, danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/backup-preferences/start',
    permission: 'settings:store',
    description: 'Pausar la tienda e iniciar una copia verificada con credenciales del propietario.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/backup-preferences/recover',
    permission: 'settings:store',
    description: 'Reabrir tras revisar una copia interrumpida.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/backup-preferences/runs/:id/download',
    permission: 'settings:store',
    description: 'Descargar un respaldo cifrado verificado con reautenticación.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/admin/payment-settings',
    permission: 'settings:payments',
    description: 'Consultar la configuración protegida de proveedores de pago.',
  },
  {
    method: 'PUT',
    path: '/api/admin/payment-settings',
    permission: 'settings:payments',
    description: 'Actualizar la configuración protegida de proveedores de pago.',
    audit: true,
    sensitive: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/admin/shipping-rates',
    permission: 'settings:shipping',
    description: 'Consultar las tarifas de envío y su preparación operativa.',
  },
  {
    method: 'PUT',
    path: '/api/admin/shipping-rates',
    permission: 'settings:shipping',
    description: 'Actualizar tarifas de checkout con control de versión.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/site-settings',
    permission: 'settings:view',
    description:
      'Ruta global de configuración. El middleware avanzado validará permisos específicos según el payload.',
    audit: true,
    dynamic: true,
    resolvePermissions: (req) => resolveSiteSettingsWritePermissions(req?.body),
  },
  {
    method: 'GET',
    path: '/api/admin/login-settings',
    permission: 'settings:login',
    description: 'Consultar el diseño persistente del acceso administrativo.',
  },
  {
    method: 'PUT',
    path: '/api/admin/login-settings',
    permission: 'settings:login',
    description: 'Actualizar el diseño persistente del acceso administrativo.',
    audit: true,
  },
  /* =========================================================
   * CORREO ADMINISTRATIVO
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/mail-settings',
    permission: 'settings:mail',
    description: 'Ver configuración de correo.',
  },
  {
    method: 'PUT',
    path: '/api/admin/mail-settings',
    permission: 'settings:mail',
    description: 'Editar configuración de correo.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/mail-settings/test',
    permission: 'settings:mail_test',
    description: 'Enviar correo de prueba.',
    audit: true,
  },

  { method: 'POST', path: '/api/admin/mail-settings/gmail/authorize', permission: 'settings:mail', description: 'Autorizar conexión de Gmail.', audit: true, danger: true },
  { method: 'POST', path: '/api/admin/mail-settings/gmail/disconnect', permission: 'settings:mail', description: 'Desconectar Gmail de esta tienda.', audit: true, danger: true },

  /* =========================================================
   * TRANSPORTADORAS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/shipping-settings',
    permission: 'settings:shipping',
    description: 'Ver configuración segura de transportadoras.',
  },
  {
    method: 'PUT',
    path: '/api/admin/shipping-settings',
    permission: 'settings:shipping',
    description: 'Guardar ambiente y credenciales cifradas de transportadoras.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/shipping-settings/test',
    permission: 'settings:shipping',
    description: 'Probar la autenticación con la transportadora.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/shipping-settings/webhook/confirm',
    permission: 'settings:shipping',
    description: 'Registrar el webhook firmado de seguimiento.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/admin/shipping-settings/webhook/candidates',
    permission: 'settings:shipping',
    description: 'Consultar guías Sandbox disponibles para probar el webhook.',
  },
  {
    method: 'POST',
    path: '/api/admin/shipping-settings/webhook/test',
    permission: 'settings:shipping',
    description: 'Solicitar a Envia la prueba oficial del webhook Sandbox.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/shipping-settings/activate',
    permission: 'settings:shipping',
    description: 'Activar la transportadora como proveedor predeterminado.',
    audit: true,
    danger: true,
  },
  {
    method: 'POST',
    path: '/api/admin/shipping-settings/disable',
    permission: 'settings:shipping',
    description: 'Volver a la operación logística manual.',
    audit: true,
  },

  /* =========================================================
   * USUARIOS ADMINISTRATIVOS
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/users',
    permission: 'admin-users:view',
    description: 'Listar usuarios administrativos.',
  },
  {
    method: 'GET',
    path: '/api/admin/users/:id',
    permission: 'admin-users:view',
    description: 'Ver usuario administrativo.',
  },
  {
    method: 'GET',
    path: '/api/admin/users/:id/activity',
    permission: 'admin-users:view',
    additionalPermissions: ['logs:view'],
    description: 'Ver actividad administrativa de un usuario.',
  },
  {
    method: 'POST',
    path: '/api/admin/users',
    permission: 'admin-users:create',
    additionalPermissions: ['admin-users:assign_role'],
    description: 'Crear usuario administrativo.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/users/:id',
    permission: 'admin-users:update',
    dynamic: true,
    resolvePermissions: (req) => requiredUserWritePermissions('PUT', req.body),
    description: 'Editar usuario administrativo.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/users/:id',
    permission: 'admin-users:update',
    description: 'Editar parcialmente usuario administrativo.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/users/:id/status',
    permission: 'admin-users:disable',
    description: 'Cambiar el estado de acceso de un usuario administrativo.',
    audit: true,
    danger: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/users/:id/password',
    permission: 'admin-users:password',
    description: 'Resetear contraseña de usuario administrativo.',
    audit: true,
    danger: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/users/:id/role',
    permission: 'admin-users:assign_role',
    description: 'Asignar perfil a usuario administrativo.',
    audit: true,
    danger: true,
  },
  {
    method: 'DELETE',
    path: '/api/admin/users/:id',
    permission: 'admin-users:disable',
    description: 'Desactivar o eliminar usuario administrativo.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * PERFILES / ROLES
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/roles',
    permission: 'roles:view',
    description: 'Listar perfiles administrativos.',
  },
  {
    method: 'GET',
    path: '/api/admin/roles/:id',
    permission: 'roles:view',
    description: 'Ver perfil administrativo.',
  },
  {
    method: 'POST',
    path: '/api/admin/roles',
    permission: 'roles:create',
    description: 'Crear perfil administrativo.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/roles/:id',
    permission: 'roles:update',
    description: 'Editar perfil administrativo.',
    audit: true,
    danger: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/roles/:id/status',
    permission: 'roles:disable',
    description: 'Cambiar estado de perfil administrativo.',
    audit: true,
    danger: true,
  },
  {
    method: 'DELETE',
    path: '/api/admin/roles/:id',
    permission: 'roles:disable',
    description: 'Desactivar o eliminar perfil administrativo.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * SEDES
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/branches',
    permission: 'branches:view',
    description: 'Listar sedes.',
  },
  {
    method: 'GET',
    path: '/api/admin/branches/meta',
    permission: 'branches:view',
    description: 'Ver información base de sedes.',
  },
  {
    method: 'GET',
    path: '/api/admin/branches/:id',
    permission: 'branches:view',
    description: 'Ver sede.',
  },
  {
    method: 'POST',
    path: '/api/admin/branches',
    permission: 'branches:create',
    description: 'Crear sede.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/branches/:id',
    permission: 'branches:update',
    description: 'Editar sede.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/branches/:id/main',
    permission: 'branches:update',
    description: 'Marcar sede como principal.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/branches/:id/online-default',
    permission: 'branches:update',
    description: 'Marcar sede como predeterminada para pedidos online.',
    audit: true,
  },
  {
    method: 'PATCH',
    path: '/api/admin/branches/:id/status',
    permission: 'branches:disable',
    description: 'Activar o desactivar sede.',
    audit: true,
    danger: true,
  },
  {
    method: 'DELETE',
    path: '/api/admin/branches/:id',
    permission: 'branches:disable',
    description: 'Eliminar sede.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * MEDIA / UPLOADS
   * ======================================================= */
  {
    method: 'POST',
    path: '/api/uploads/many',
    permission: 'media:upload',
    description: 'Subir varios archivos o imágenes.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/uploads',
    permission: 'media:upload',
    description: 'Subir archivo o imagen.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/uploads/:id',
    permission: 'media:delete',
    description: 'Eliminar archivo o imagen.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * GEO ADMINISTRATIVO
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/geo/admin',
    permission: 'geo:view',
    description: 'Ver datos geográficos administrativos.',
  },
  {
    method: 'POST',
    path: '/api/geo/admin',
    permission: 'geo:update',
    description: 'Crear dato geográfico administrativo.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/geo/admin/:id',
    permission: 'geo:update',
    description: 'Editar dato geográfico administrativo.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/geo/admin/:id',
    permission: 'geo:update',
    description: 'Eliminar dato geográfico administrativo.',
    audit: true,
    danger: true,
  },

  /* =========================================================
   * CLIENTES / CRM / PRIVACIDAD
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/customers/segments/saved',
    permission: 'customers:view',
    description: 'Listar segmentos personales guardados de Clientes.',
  },
  {
    method: 'POST',
    path: '/api/admin/customers/segments/saved',
    permission: 'customers:view',
    description: 'Guardar un segmento personal de Clientes.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/customers/segments/saved/:segmentId',
    permission: 'customers:view',
    description: 'Actualizar un segmento personal de Clientes.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/admin/customers/segments/saved/:segmentId',
    permission: 'customers:view',
    description: 'Eliminar un segmento personal de Clientes.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customers/:id/360',
    permission: 'customers:view',
    description: 'Consultar la ficha 360 de un cliente.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customers/:id/privacy',
    permission: 'customers:audit',
    description: 'Consultar privacidad y conservación de un cliente.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customers/:id/audit',
    permission: 'customers:audit',
    description: 'Consultar historial inmutable de un cliente.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customers/:id/export',
    permission: 'customers:export',
    additionalPermissions: ['customers:sensitive'],
    description: 'Exportar expediente personal de un cliente.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/customers/:id/consent',
    permission: 'customers:consent',
    description: 'Registrar consentimiento comercial de un cliente.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/customers/:id/anonymize',
    permission: 'customers:anonymize',
    additionalPermissions: ['customers:sensitive'],
    description: 'Anonimizar datos personales de un cliente elegible.',
    audit: true,
    danger: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customers',
    permission: 'customers:view',
    description: 'Listar clientes con alcance administrativo.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/customers',
    permission: 'customers:create',
    description: 'Crear un cliente.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customers/:id',
    permission: 'customers:view',
    description: 'Consultar el detalle de un cliente.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/customers/:id',
    permission: 'customers:update',
    description: 'Actualizar un cliente.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customer-follow-ups/meta/assignees',
    permission: 'customers:view',
    description: 'Listar responsables disponibles para CRM.',
  },
  {
    method: 'GET',
    path: '/api/admin/customer-follow-ups/queue',
    permission: 'customers:view',
    description: 'Consultar la bandeja general CRM.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/customer-follow-ups/:customerId',
    permission: 'customers:view',
    description: 'Consultar seguimientos de un cliente.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/customer-follow-ups/:customerId',
    permission: 'customers:update',
    description: 'Crear seguimiento de un cliente.',
    audit: true,
  },
  {
    method: 'POST',
    path: '/api/admin/customer-follow-ups/:customerId/:followUpId/result',
    permission: 'customers:update',
    description: 'Registrar el resultado verificable de una gestión CRM.',
    audit: true,
  },
  {
    method: 'PUT',
    path: '/api/admin/customer-follow-ups/:customerId/:followUpId',
    permission: 'customers:update',
    description: 'Actualizar seguimiento de un cliente.',
    audit: true,
  },
  {
    method: 'DELETE',
    path: '/api/admin/customer-follow-ups/:customerId/:followUpId',
    permission: 'customers:update',
    description: 'Eliminar lógicamente seguimiento de un cliente.',
    audit: true,
  },

  /* =========================================================
   * LOGS / AUDITORÍA
   * ======================================================= */
  {
    method: 'GET',
    path: '/api/admin/audit-logs',
    permission: 'logs:view',
    description: 'Ver logs de auditoría.',
    audit: true,
  },
  {
    method: 'GET',
    path: '/api/admin/audit-logs/export',
    permission: 'logs:export',
    additionalPermissions: ['logs:view'],
    description: 'Exportar logs de auditoría.',
    audit: true,
  },
];

function normalizeMethod(method) {
  return String(method || '').trim().toUpperCase();
}

function normalizePath(pathname) {
  const clean = String(pathname || '')
    .split('?')[0]
    .replace(/\/+$/g, '')
    .trim();

  return clean || '/';
}

function normalizeQueryValue(value) {
  return String(value ?? '').trim().toLowerCase();
}

function queryFromPath(pathname) {
  const raw = String(pathname || '');
  const questionMark = raw.indexOf('?');
  if (questionMark < 0) return {};

  const params = new URLSearchParams(raw.slice(questionMark + 1));
  const query = {};

  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    query[key] = values.length > 1 ? values : values[0];
  }

  return query;
}

function matchRouteQuery(ruleQuery, requestQuery = {}) {
  const expectedEntries = Object.entries(ruleQuery || {});
  if (!expectedEntries.length) return true;

  return expectedEntries.every(([key, expected]) => {
    return (
      normalizeQueryValue(requestQuery?.[key]) === normalizeQueryValue(expected)
    );
  });
}

function splitPath(pathname) {
  return normalizePath(pathname)
    .split('/')
    .filter(Boolean);
}

function isParamSegment(segment) {
  return String(segment || '').startsWith(':');
}

function isWildcardSegment(segment) {
  return segment === '*';
}

function matchRoutePath(rulePath, requestPath) {
  const ruleSegments = splitPath(rulePath);
  const requestSegments = splitPath(requestPath);

  if (ruleSegments.length !== requestSegments.length) {
    return false;
  }

  for (let index = 0; index < ruleSegments.length; index += 1) {
    const ruleSegment = ruleSegments[index];
    const requestSegment = requestSegments[index];

    if (isWildcardSegment(ruleSegment)) {
      return true;
    }

    if (isParamSegment(ruleSegment)) {
      continue;
    }

    if (ruleSegment !== requestSegment) {
      return false;
    }
  }

  return true;
}

function normalizeRule(rule) {
  const permission = canonicalPermission(rule.permission);
  const additionalPermissions = Array.from(
    new Set(
      (Array.isArray(rule.additionalPermissions)
        ? rule.additionalPermissions
        : [])
        .map(canonicalPermission)
        .filter(Boolean)
    )
  );
  const requiredPermissions = Array.from(
    new Set([permission, ...additionalPermissions].filter(Boolean))
  );

  return {
    ...rule,
    method: normalizeMethod(rule.method),
    path: normalizePath(rule.path),
    permission,
    additionalPermissions,
    requiredPermissions,
    knownPermission: requiredPermissions.every(isKnownPermission),
  };
}

const ADMIN_ROUTE_PERMISSIONS = ADMIN_ROUTE_PERMISSION_RULES.map(normalizeRule);

function findAdminRoutePermission(method, pathname, requestQuery = null) {
  const requestMethod = normalizeMethod(method);
  const requestPath = normalizePath(pathname);
  const query = {
    ...queryFromPath(pathname),
    ...(requestQuery && typeof requestQuery === 'object' ? requestQuery : {}),
  };

  return (
    ADMIN_ROUTE_PERMISSIONS.find((rule) => {
      return (
        rule.method === requestMethod &&
        matchRoutePath(rule.path, requestPath) &&
        matchRouteQuery(rule.query, query)
      );
    }) || null
  );
}

function getRoutesByPermission(permission) {
  const canonical = canonicalPermission(permission);

  return ADMIN_ROUTE_PERMISSIONS.filter((rule) => rule.permission === canonical);
}

function getRoutesByModule(moduleName) {
  const prefix = `${String(moduleName || '').trim().toLowerCase()}:`;

  return ADMIN_ROUTE_PERMISSIONS.filter((rule) =>
    String(rule.permission || '').startsWith(prefix)
  );
}

function getUnknownPermissionRoutes() {
  return ADMIN_ROUTE_PERMISSIONS.filter((rule) => !rule.knownPermission);
}

function getAuditableRoutes() {
  return ADMIN_ROUTE_PERMISSIONS.filter((rule) => rule.audit === true);
}

function getDangerRoutes() {
  return ADMIN_ROUTE_PERMISSIONS.filter((rule) => rule.danger === true);
}

module.exports = {
  ADMIN_ROUTE_PERMISSION_RULES,
  ADMIN_ROUTE_PERMISSIONS,

  normalizeMethod,
  normalizePath,
  normalizeQueryValue,
  matchRoutePath,
  matchRouteQuery,
  queryFromPath,

  findAdminRoutePermission,
  getRoutesByPermission,
  getRoutesByModule,
  getUnknownPermissionRoutes,
  getAuditableRoutes,
  getDangerRoutes,
};
