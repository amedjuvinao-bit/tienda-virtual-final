'use strict';

const mongoose = require('mongoose');
const Branch = require('../../models/Branch');
const SiteSettings = require('../../models/SiteSettings');
const State = require('../../models/TenantCatalogState');
const { buildFreshStoreSettings, buildMainBranch } = require('../../services/installation/defaults');
const { currentTenant } = require('./tenantPersistence');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');

async function initializeCatalog(tenant) {
  const context = currentTenant();
  if (context.role !== 'owner' || tenant.id !== context.tenantId) throw new TenantAccessError('TENANT_OWNER_REQUIRED');
  const existing = await State.findOne().lean();
  if (existing) return { created: false, mainBranch: String(existing.mainBranch) };
  let result;
  try {
    await mongoose.connection.transaction(async session => {
      if (await SiteSettings.exists({}).session(session) || await Branch.exists({}).session(session)) throw new TenantAccessError('CATALOG_INITIALIZATION_CONFLICT', 'El catálogo necesita una revisión antes de prepararse.', 409);
      const [branch] = await Branch.create([buildMainBranch()], { session });
      const settings = buildFreshStoreSettings();
      settings.store = { ...settings.store, name: tenant.name };
      await SiteSettings.create([settings], { session });
      await State.create([{ mainBranch: branch._id, initializedBy: context.userId }], { session });
      result = { created: true, mainBranch: String(branch._id) };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } catch (error) {
    if (error.code !== 11000 && error.code !== 'CATALOG_INITIALIZATION_CONFLICT') throw error;
    const winner = await State.findOne().lean();
    if (!winner) throw error;
    result = { created: false, mainBranch: String(winner.mainBranch) };
  }
  return result;
}
module.exports = { initializeCatalog };
