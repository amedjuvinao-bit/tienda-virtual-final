// frontend/src/admin/security/adminPermissions.js

const PRIVILEGED_ROLES = new Set(['owner', 'admin']);

export const ADMIN_ROUTE_PERMISSIONS = {
  dashboard: ['dashboard:view'],

  productos: ['products:view'],
  'productos/nuevo': ['products:create'],
  'productos/editar': ['products:update'],

  inventario: ['inventory:view'],
  carritos: ['carts:view'],
  favoritos: ['favorites:view'],
  ordenes: ['orders:view'],
  'ordenes/reclamos': ['orders:view'],
  facturacion: ['billing:view', 'billing:settings'],
  clientes: ['customers:view'],
  pos: ['pos:view'],
  caja: ['pos:view'],
  finanzas: ['finance:view'],
  cupones: ['coupons:view'],
  'pos/ventas': ['pos:view'],
  'pos/nueva-venta': ['pos:sell'],

  apariencia: ['appearance:view'],

  paginas: ['pages:view'],
  'paginas/editor': ['pages:update'],
  catalogo: ['pages:update'],
  'product-detail': ['pages:update'],
  'cart-page': ['pages:update'],
  'checkout-page': ['pages:update'],
  'thanks-page': ['pages:update'],
  'favorites-page': ['pages:update'],
  'notfound-page': ['pages:update'],
  'returns-page': ['pages:update'],
  'search-page': ['pages:update'],
  'information-page': ['pages:update'],

  configuracion: ['settings:view'],
  'configuracion/empresa': ['settings:store'],
  'configuracion/inicio': [],
  'configuracion/sedes': ['branches:view'],
  'configuracion/facturacion': ['settings:billing'],
  'configuracion/pagos': ['settings:payments'],
  'configuracion/consumidor': ['settings:store'],
  'configuracion/envios': ['settings:shipping'],
  'configuracion/instagram': ['settings:instagram'],
  'configuracion/tiktok': ['settings:tiktok'],
  'configuracion/correo': ['settings:mail'],
  'configuracion/login-admin': ['settings:login'],
  'configuracion/panel-admin': ['settings:panel'],
  'configuracion/usuarios': ['admin-users:view'],
  'configuracion/perfiles': ['roles:view'],
  'configuracion/seguridad': [],
  'configuracion/respaldos': [],
  'configuracion/logs': ['logs:view'],
};

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizePath(pathname) {
  const cleanPath = String(pathname || '')
    .split('?')[0]
    .split('#')[0]
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');

  if (!cleanPath) return '';

  return cleanPath.startsWith('admin/')
    ? cleanPath.replace(/^admin\//, '')
    : cleanPath;
}

function normalizePermission(permission) {
  return normalizeText(permission).replace(/\s+/g, ':');
}

function normalizeRole(role) {
  return normalizeText(role).replace(/\s+/g, '-');
}

export function getAdminUserRole(user) {
  return (
    normalizeRole(user?.adminRole) ||
    normalizeRole(user?.actualRole) ||
    normalizeRole(user?.role) ||
    normalizeRole(user?.profile?.role)
  );
}

export function isPrivilegedAdmin(user) {
  const role = getAdminUserRole(user);

  return PRIVILEGED_ROLES.has(role);
}

export function getAdminUserPermissions(user) {
  const permissions = new Set();

  // The verified session response is authoritative, including an empty list.
  // Older snapshots stored on the user must not restore revoked role permissions.
  if (Array.isArray(user?.permissions)) {
    user.permissions.forEach((permission) => {
      const normalizedPermission = normalizePermission(permission);
      if (normalizedPermission) permissions.add(normalizedPermission);
    });
    return permissions;
  }

  if (Array.isArray(user?.roleRef?.permissions)) {
    user.roleRef.permissions.forEach((permission) => {
      const normalizedPermission = normalizePermission(permission);

      if (normalizedPermission) {
        permissions.add(normalizedPermission);
      }
    });
  }

  if (Array.isArray(user?.profile?.permissions)) {
    user.profile.permissions.forEach((permission) => {
      const normalizedPermission = normalizePermission(permission);

      if (normalizedPermission) {
        permissions.add(normalizedPermission);
      }
    });
  }

  return permissions;
}

export function hasAdminPermission(user, permission) {
  if (!permission) return true;

  if (isPrivilegedAdmin(user)) {
    return true;
  }

  const normalizedPermission = normalizePermission(permission);
  const permissions = getAdminUserPermissions(user);

  if (permissions.has(normalizedPermission)) {
    return true;
  }

  const [moduleName] = normalizedPermission.split(':');

  if (moduleName && permissions.has(`${moduleName}:*`)) {
    return true;
  }

  if (permissions.has('*') || permissions.has('*:*')) {
    return true;
  }

  return false;
}

export function hasAnyAdminPermission(user, requiredPermissions = []) {
  if (!Array.isArray(requiredPermissions) || requiredPermissions.length === 0) {
    return true;
  }

  if (isPrivilegedAdmin(user)) {
    return true;
  }

  return requiredPermissions.some((permission) =>
    hasAdminPermission(user, permission)
  );
}

export function getRequiredPermissionsForAdminPath(pathname) {
  const path = normalizePath(pathname);

  if (!path) {
    return [];
  }

  if (ADMIN_ROUTE_PERMISSIONS[path]) {
    return ADMIN_ROUTE_PERMISSIONS[path];
  }

  if (path.startsWith('facturacion/')) {
    return ADMIN_ROUTE_PERMISSIONS.facturacion;
  }

  if (path.startsWith('productos/editar/')) {
    return ADMIN_ROUTE_PERMISSIONS['productos/editar'];
  }

  if (path.startsWith('pos/')) {
    return path.includes('nueva-venta')
      ? ADMIN_ROUTE_PERMISSIONS['pos/nueva-venta']
      : ADMIN_ROUTE_PERMISSIONS.pos;
  }

  if (path.startsWith('paginas/')) {
    return ADMIN_ROUTE_PERMISSIONS['paginas/editor'];
  }

  if (path.startsWith('catalogo/')) {
    return ADMIN_ROUTE_PERMISSIONS.catalogo;
  }

  if (path.startsWith('product-detail/')) {
    return ADMIN_ROUTE_PERMISSIONS['product-detail'];
  }

  if (path.startsWith('cart-page/')) {
    return ADMIN_ROUTE_PERMISSIONS['cart-page'];
  }

  if (path.startsWith('checkout-page/')) {
    return ADMIN_ROUTE_PERMISSIONS['checkout-page'];
  }

  if (path.startsWith('thanks-page/')) {
    return ADMIN_ROUTE_PERMISSIONS['thanks-page'];
  }

  if (path.startsWith('favorites-page/')) {
    return ADMIN_ROUTE_PERMISSIONS['favorites-page'];
  }

  if (path.startsWith('returns-page/')) return ADMIN_ROUTE_PERMISSIONS['returns-page'];
  if (path.startsWith('information-page/')) return ADMIN_ROUTE_PERMISSIONS['information-page'];
  if (path.startsWith('search-page/')) return ADMIN_ROUTE_PERMISSIONS['search-page'];

  if (path.startsWith('notfound-page/')) {
    return ADMIN_ROUTE_PERMISSIONS['notfound-page'];
  }

  return ADMIN_ROUTE_PERMISSIONS.dashboard;
}

export function canAccessAdminPath(user, pathname) {
  if (normalizePath(pathname) === 'configuracion/inicio') return getAdminUserRole(user) === 'owner';
  if (normalizePath(pathname) === 'ordenes/reclamos') return ['owner', 'admin'].includes(getAdminUserRole(user));
  if (normalizePath(pathname) === 'configuracion/respaldos') {
    return getAdminUserRole(user) === 'owner';
  }
  return hasAnyAdminPermission(user, getRequiredPermissionsForAdminPath(pathname));
}

export function getAdminLandingPath(user) {
  const firstAllowed = Object.keys(ADMIN_ROUTE_PERMISSIONS)
    .filter((path) => !path.includes('/') || (
      path.startsWith('configuracion/') && path !== 'configuracion/seguridad'
    ))
    .find((path) => path !== 'configuracion' && canAccessAdminPath(user, `/admin/${path}`));

  // Every administrator can manage the security of their own account.
  return firstAllowed ? `/admin/${firstAllowed}` : '/admin/configuracion/seguridad';
}
