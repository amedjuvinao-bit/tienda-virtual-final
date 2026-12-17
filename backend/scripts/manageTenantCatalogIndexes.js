'use strict';
const mongoose = require('mongoose');
const { env } = require('../config/env');
const { catalogTenancyEnabled } = require('../saas/catalog/tenantPersistence');
const { catalogIndexPlan, applyCatalogIndexes } = require('../saas/catalog/catalogIndexes');
async function main() {
  const mode = process.argv[2] || '--plan';
  if (!['--plan', '--apply', '--verify'].includes(mode) || process.argv.length > 3 ||
      !catalogTenancyEnabled() || String(process.env.SAAS_ENABLED).trim() !== 'true') throw new Error('CATALOG_CONFIG_REQUIRED');
  mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
  try {
    await mongoose.connect(env.mongoUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10_000 });
    const result = mode === '--apply' ? await applyCatalogIndexes() : await catalogIndexPlan();
    console.log(JSON.stringify({ mode, ...result }, null, 2));
    if (mode === '--verify' && !result.ready) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) void main().catch(() => { console.error('No se pudo completar la revisión del catálogo SaaS. Revisa el plan antes de migrar datos o índices.'); process.exitCode = 1; });
module.exports = { main };
