'use strict';
// Reuse the complete transactional payment suite with both capabilities on.
process.env.SAAS_AUTOMATION_ENABLED = 'true';
process.env.SAAS_FACTUS_ENABLED = 'true';
require('./tenantManualPayments.integration.test');
