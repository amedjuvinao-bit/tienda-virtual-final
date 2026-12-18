'use strict';

const { TENANT_ID, USER_ID, TenantAccessError, createTenantContext, tenantFilter } = require('../../../shared/saas/tenantContext.cjs');

function publicTenant(tenant) {
  return { id: tenant._id, name: tenant.name, slug: tenant.slug, status: tenant.status };
}

function validateRegistration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['name', 'slug'].includes(key)) ||
      typeof input.name !== 'string' || typeof input.slug !== 'string') {
    throw new TenantAccessError('INVALID_TENANT_REGISTRATION', 'Indica el nombre y el identificador del negocio.', 400);
  }
  const name = input.name.trim();
  const slug = input.slug.trim().toLowerCase();
  if (name.length < 2 || name.length > 160 || !/^[a-z][a-z0-9-]{2,39}$/.test(slug) ||
      ['admin', 'api', 'www', 'saas', 'support', 'status', 'mail'].includes(slug)) {
    throw new TenantAccessError('INVALID_TENANT_REGISTRATION', 'Revisa el nombre y el identificador del negocio.', 400);
  }
  return { name, slug };
}

function createRegistryService({ connection, Tenant, Membership }) {
  async function listAutomationTenants(after) {
    if (after !== undefined && (typeof after !== 'string' || !TENANT_ID.test(after))) throw new TenantAccessError('INVALID_AUTOMATION_CURSOR', 'Cursor inválido.', 400);
    const rows = await Tenant.find({ status: { $in: ['preparing', 'active'] }, ...(after ? { _id: { $gt: after } } : {}) })
      .select('_id').sort({ _id: 1 }).limit(51).lean();
    return { tenantIds: rows.slice(0, 50).map(row => row._id), nextCursor: rows.length > 50 ? rows[49]._id : null };
  }
  async function assertAutomationTenant(tenantId) {
    if (!TENANT_ID.test(tenantId || '') || !await Tenant.exists({ _id: tenantId, status: { $in: ['preparing', 'active'] } })) throw new TenantAccessError('TENANT_ACCESS_DENIED');
  }
  function requireActor(userId) {
    if (!USER_ID.test(userId || '')) throw new TenantAccessError('AUTHENTICATED_USER_REQUIRED', 'Inicia sesión.', 401);
  }

  async function resolveContext(userId, tenantId) {
    requireActor(userId);
    if (!TENANT_ID.test(tenantId || '')) throw new TenantAccessError('TENANT_ACCESS_DENIED');
    const tenant = await Tenant.findOne({ _id: tenantId, status: { $in: ['preparing', 'active'] } }).lean();
    const membership = await Membership.findOne({ tenantId, userId, status: 'active' }).lean();
    if (!tenant || !membership || (membership.role === 'owner' && tenant.ownerUserId !== userId)) {
      throw new TenantAccessError('TENANT_ACCESS_DENIED');
    }
    return { tenant, context: createTenantContext({ tenantId, userId, membershipId: membership._id, role: membership.role }) };
  }

  async function existingRegistration(userId, registration) {
    const tenant = await Tenant.findOne({ slug: registration.slug }).lean();
    if (!tenant) return null;
    if (tenant.ownerUserId !== userId || tenant.name !== registration.name) {
      throw new TenantAccessError('TENANT_SLUG_UNAVAILABLE', 'Ese identificador no está disponible.', 409);
    }
    await resolveContext(userId, tenant._id);
    return { created: false, tenant: publicTenant(tenant) };
  }

  async function registerTenant(userId, input) {
    requireActor(userId);
    const registration = validateRegistration(input);
    const existing = await existingRegistration(userId, registration);
    if (existing) return existing;
    let tenant;
    try {
      await connection.transaction(async session => {
        [tenant] = await Tenant.create([{ ...registration, ownerUserId: userId }], { session });
        await Membership.create([{ tenantId: tenant._id, userId, role: 'owner' }], { session });
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const winner = await existingRegistration(userId, registration);
      if (winner) return winner;
      throw error;
    }
    return { created: true, tenant: publicTenant(tenant) };
  }

  async function listTenants(userId) {
    requireActor(userId);
    // A fixed upper bound prevents an unbounded control-plane response. Later
    // administration can add cursor pagination without widening this filter.
    const memberships = await Membership.find({ userId, status: 'active' }).sort({ _id: 1 }).limit(101).lean();
    if (memberships.length > 100) throw new TenantAccessError('TENANT_LIST_LIMIT', 'La cuenta requiere consulta paginada.', 409);
    const tenants = await Tenant.find({ _id: { $in: memberships.map(item => item.tenantId) }, status: { $in: ['preparing', 'active'] } }).lean();
    return tenants.filter(tenant => {
      const member = memberships.find(item => item.tenantId === tenant._id);
      return member.role !== 'owner' || tenant.ownerUserId === userId;
    }).map(tenant => ({ ...publicTenant(tenant), role: memberships.find(item => item.tenantId === tenant._id).role }));
  }

  async function getTenantContext(userId, tenantId) {
    const { tenant, context } = await resolveContext(userId, tenantId);
    return { tenant: publicTenant(tenant), membership: { id: context.membershipId, userId: context.userId, role: context.role }, commercialReady: false };
  }

  async function listMemberships(userId, tenantId) {
    const { context } = await resolveContext(userId, tenantId);
    if (context.role !== 'owner') throw new TenantAccessError('TENANT_OWNER_REQUIRED');
    const rows = await Membership.find(tenantFilter(context)).sort({ _id: 1 }).limit(101).lean();
    if (rows.length > 100) throw new TenantAccessError('MEMBERSHIP_LIST_LIMIT', 'El negocio requiere consulta paginada.', 409);
    return rows.map(row => ({ id: row._id, userId: row.userId, role: row.role, status: row.status }));
  }

  async function getCustomerDirectory(userId, tenantId) {
    const { tenant, context } = await resolveContext(userId, tenantId);
    const rows = await Membership.find(tenantFilter(context, { status: 'active' })).sort({ _id: 1 }).limit(101).lean();
    if (rows.length > 100) throw new TenantAccessError('MEMBERSHIP_LIST_LIMIT', 'El negocio requiere consulta paginada.', 409);
    return { tenantId, members: rows.filter(row => row.role !== 'owner' || row.userId === tenant.ownerUserId).map(row => ({ userId: row.userId, role: row.role })) };
  }

  return { registerTenant, listTenants, getTenantContext, listMemberships, getCustomerDirectory, listAutomationTenants, assertAutomationTenant };
}

module.exports = { createRegistryService, validateRegistration };
