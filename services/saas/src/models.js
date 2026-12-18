'use strict';

const { randomUUID } = require('node:crypto');
const { TENANT_ID, USER_ID, ROLES, tenantIndex } = require('../../../shared/saas/tenantContext.cjs');

function createRegistryModels(connection) {
  const { Schema } = connection.base;
  const schemaOptions = { timestamps: true, autoIndex: false, autoCreate: false, strict: 'throw' };
  const tenantSchema = new Schema({
    _id: { type: String, default: randomUUID, match: TENANT_ID },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 160 },
    slug: { type: String, required: true, immutable: true, match: /^[a-z][a-z0-9-]{2,39}$/ },
    ownerUserId: { type: String, required: true, immutable: true, match: USER_ID },
    status: { type: String, enum: ['preparing', 'active', 'suspended'], default: 'preparing', required: true },
  }, schemaOptions);
  tenantSchema.index({ status: 1, _id: 1 }, { name: 'saas_tenants_automation_v1' });
  tenantSchema.index({ slug: 1 }, { name: 'saas_tenants_slug_v1', unique: true });
  tenantSchema.index({ ownerUserId: 1, createdAt: -1 }, { name: 'saas_tenants_owner_v1' });

  const membershipSchema = new Schema({
    _id: { type: String, default: randomUUID, match: TENANT_ID },
    tenantId: { type: String, required: true, immutable: true, match: TENANT_ID },
    userId: { type: String, required: true, immutable: true, match: USER_ID },
    role: { type: String, enum: ROLES, required: true },
    status: { type: String, enum: ['active', 'suspended'], default: 'active', required: true },
  }, schemaOptions);
  const memberIdentityIndex = tenantIndex({ userId: 1 }, { name: 'saas_memberships_identity_v1', unique: true });
  membershipSchema.index(memberIdentityIndex.key, memberIdentityIndex.options);
  membershipSchema.index({ userId: 1, status: 1, tenantId: 1 }, { name: 'saas_memberships_user_v1' });
  membershipSchema.index({ tenantId: 1 }, { name: 'saas_memberships_owner_v1', unique: true, partialFilterExpression: { role: 'owner' } });

  return {
    Tenant: connection.models.SaasTenant || connection.model('SaasTenant', tenantSchema, 'saas_tenants'),
    Membership: connection.models.SaasMembership || connection.model('SaasMembership', membershipSchema, 'saas_memberships'),
  };
}

module.exports = { createRegistryModels };
