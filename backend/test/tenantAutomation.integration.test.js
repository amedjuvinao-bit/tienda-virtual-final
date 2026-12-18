'use strict';
// The complete manual-payment suite runs again with automation enabled, so its
// rollback/concurrency assertions also cover transactional outbox creation.
process.env.SAAS_AUTOMATION_ENABLED = 'true';
require('./tenantManualPayments.integration.test');
