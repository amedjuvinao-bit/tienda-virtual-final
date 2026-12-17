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
  const permissionUser = useMemo(() => catalog ? { ...adminUser, role: 'member', adminRole: 'member', actualRole: 'member' } : adminUser, [adminUser, catalog]);

  const permissions = useMemo(() => {
    return Array.from(getAdminUserPermissions(adminUser));
  }, [adminUser]);

  const role = useMemo(() => {
    return getAdminUserRole(adminUser);
  }, [adminUser]);

  const isPrivileged = useMemo(() => {
    return !catalog && isPrivilegedAdmin(adminUser);
  }, [adminUser, catalog]);

  const can = (permission) => {
    return hasAdminPermission(permissionUser, permission);
  };

  const canAny = (requiredPermissions = []) => {
    return hasAnyAdminPermission(permissionUser, requiredPermissions);
  };

  const canAccess = (pathname) => {
    return canAccessAdminPath(permissionUser, pathname);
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
