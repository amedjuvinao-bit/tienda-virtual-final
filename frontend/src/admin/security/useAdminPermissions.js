// frontend/src/admin/security/useAdminPermissions.js

import { useContext, useMemo } from 'react';
import { TenantCatalogContext } from '../tenancy/TenantCatalogContext';
import { useAuth } from '../../context/AuthContext';
import {
  hasAdminPermission,
  hasAnyAdminPermission,
  canAccessAdminPath,
  getAdminUserPermissions,
  getAdminUserRole,
  isPrivilegedAdmin,
} from './adminPermissions';

export default function useAdminPermissions() {
  const { adminUser: identityUser } = useAuth();
  const catalog = useContext(TenantCatalogContext);
  const adminUser = useMemo(() => catalog ? { ...identityUser, ...catalog.profile, role: catalog.profile.adminRole } : identityUser, [identityUser, catalog]);

  const permissions = useMemo(() => {
    return Array.from(getAdminUserPermissions(adminUser));
  }, [adminUser]);

  const role = useMemo(() => {
    return getAdminUserRole(adminUser);
  }, [adminUser]);

  const isPrivileged = useMemo(() => {
    return isPrivilegedAdmin(adminUser);
  }, [adminUser]);

  const can = (permission) => {
    return hasAdminPermission(adminUser, permission);
  };

  const canAny = (requiredPermissions = []) => {
    return hasAnyAdminPermission(adminUser, requiredPermissions);
  };

  const canAccess = (pathname) => {
    return canAccessAdminPath(adminUser, pathname);
  };

  return {
    adminUser,
    role,
    permissions,
    isPrivileged,
    can,
    canAny,
    canAccess,
  };
}
