// backend/index.js
console.log('Iniciando backend/index.js');

const { env, assertEnv, getSafeEnvSummary, EnvConfigError } = require('./config/env');

try {
  assertEnv();
  const summary = getSafeEnvSummary();
  console.log(`Entorno validado: ${summary.nodeEnv} | MongoDB via ${summary.mongo.source} | puerto ${summary.port}`);
} catch (error) {
  if (error instanceof EnvConfigError) {
    console.error(error.message);
    process.exit(1);
  }

  console.error('Error validando configuración de entorno:', error.message);
  process.exit(1);
}

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');
const { buildCorsOptions } = require('./config/corsOptions');
const securityHeaders = require('./middleware/securityHeaders');
const {
  applyMongooseIndexPolicy,
} = require('./config/mongooseIndexPolicy');

const adminAccessGate = require('./middleware/adminAccessGate');
const backupMaintenance = require('./services/backupMaintenanceService');
const {
  createSelectionRetentionWorker,
  COLLECTION_NAME: SELECTION_RETENTION_COLLECTION,
} = require('./services/selectionRetentionWorkerService');
const { listenHttpServer, startupErrorMessage } = require('./lib/listenHttpServer');
const { createDeploymentHealth } = require('./lib/deploymentHealth');
const { createGracefulShutdown } = require('./lib/gracefulShutdown');
const { assertStoreInstallationReady } = require('./services/installation/startupGuard');
const { pendingBackgroundOperations } = require('./services/backupActivityTracker');

const app = express();
app.disable('x-powered-by');
// Cloudflared entrega la IP real en X-Forwarded-For desde un proxy local.
// Confiar solo en proxies privados/locales evita rechazos de express-rate-limit
// sin permitir que un cliente directo suplante libremente esa cabecera.
app.set('trust proxy', ['loopback', 'linklocal', 'uniquelocal']);
const PORT = env.port;
const mongooseIndexPolicy = applyMongooseIndexPolicy(mongoose, {
  nodeEnv: env.nodeEnv,
});
const saasGateway = require('./saas/createSaasGateway').createSaasGateway();
if (saasGateway.catalogEnabled) {
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
}

function tryRequire(relPath) {
  let resolvedPath;
  try {
    resolvedPath = require.resolve(relPath);
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') {
      console.warn(`Ruta NO encontrada, se omite: ${relPath}`);
      return null;
    }
    throw error;
  }

  // Si el archivo existe, cualquier error interno debe detener el arranque.
  // Ocultarlo produciría un backend "sano" sin rutas o servicios esenciales.
  const mod = require(resolvedPath);
  console.log(`Ruta cargada: ${relPath}`);
  return mod;
}

function requireCritical(relPath) {
  const mod = require(relPath);
  console.log(`Módulo crítico cargado: ${relPath}`);
  return mod;
}

app.use(securityHeaders);
app.get('/healthz', createDeploymentHealth({
  connection: mongoose.connection,
  isStopping: () => Boolean(shutdownLifecycle?.isStopping()),
}));
app.use(cors(buildCorsOptions(env)));
app.use(saasGateway.boundary);
// Must precede raw shipping/payment webhooks and every writer route.
app.use(backupMaintenance.middleware);
const shippingWebhookRoutes = tryRequire('./routes/shippingWebhookRoutes');
if (shippingWebhookRoutes) {
  app.use(
    '/api/shipping/webhooks/envia',
    express.raw({ type: '*/*', limit: '256kb' }),
    shippingWebhookRoutes
  );
}
app.use(express.json());
app.use('/api/saas', saasGateway.router);
app.use(requireCritical('./middleware/storePreparationGate'));

const globalLimiter = rateLimit({
  windowMs: env.globalRateLimit.windowMs,
  max: env.globalRateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    ok: false,
    message: 'Demasiadas solicitudes. Intenta nuevamente más tarde.',
  },
});

const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    ok: false,
    message: 'Demasiados intentos de login. Intenta más tarde.',
  },
});

app.use(globalLimiter);
app.use(adminAccessGate);
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// Estos adaptadores deben cargarse antes de las rutas heredadas para que las
// emisiones usen rangos sincronizados y recuperación de resultados inciertos.
requireCritical('./services/electronicCreditNoteRangeService');
requireCritical('./services/electronicInvoiceRecoveryBootstrapService');

const productRoutes = tryRequire('./routes/productRoutes');
const cartRoutes = tryRequire('./routes/cartRoutes');
const favoriteRoutes = tryRequire('./routes/favoriteRoutes');
const newsletterRoutes = requireCritical('./routes/newsletter');
const couponRoutes = tryRequire('./routes/coupons');
const orderEmailRoutes = requireCritical('./routes/orderEmailRoutes');
const orderCustomerNotificationRoutes = requireCritical(
  './routes/orderCustomerNotificationRoutes'
);
const orderQuoteRoutes = requireCritical('./routes/orderQuote');
const orderReturnRoutes = requireCritical('./routes/orderReturnRoutes');
const orderRoutes = requireCritical('./routes/orders');
const payuRoutes = requireCritical('./routes/payuProductionWebhook');
const paymentRoutes = requireCritical('./routes/payments');
const dianProviderTestRoutes = tryRequire('./routes/dianProviderTest');
const uploadRoutes = tryRequire('./routes/uploadRoutes');
const geoRoutes = tryRequire('./routes/geo');
const inventoryReservationService = requireCritical('./services/inventoryReservationService');
const storeCreditCheckoutService = requireCritical('./services/storeCreditCheckoutService');
const orderPostCommitOutboxWorkerService = requireCritical('./services/orderPostCommitOutboxWorkerService');
const billingInvoiceRecoveryService = tryRequire('./services/billingInvoiceRecoveryService');
const billingOperationalRuntime = tryRequire('./services/billingOperationalRuntime');
const billingOperationalLogger = tryRequire('./services/billingOperationalLogger');
const shippingWebhookProcessingService = tryRequire('./services/shippingWebhookProcessingService');
const adminAuthRoutes = tryRequire('./routes/adminAuth');
const adminUsersRoutes = tryRequire('./routes/adminUsers');
const adminRolesRoutes = tryRequire('./routes/adminRoles');
const adminBranchProtectionRoutes = tryRequire('./routes/adminBranchProtection');
const adminBranchesRoutes = tryRequire('./routes/adminBranches');
const adminInventoryRoutes = tryRequire('./routes/adminInventory');
const adminProductVariantsRoutes = tryRequire('./routes/adminProductVariants');
const adminPosRoutes = tryRequire('./routes/adminPos');
const adminPosReceiptRoutes = tryRequire('./routes/adminPosReceipt');
const adminCashSessionsRoutes = tryRequire('./routes/adminCashSessions');
const adminFinanceRoutes = tryRequire('./routes/adminFinance');
const adminCouponsRoutes = tryRequire('./routes/adminCoupons');
const adminBillingRoutes = tryRequire('./routes/adminBilling');
const adminCustomersRoutes = tryRequire('./routes/adminCustomers');
const adminCustomerFollowUpsRoutes = tryRequire('./routes/adminCustomerFollowUps');
const adminDashboardRoutes = tryRequire('./routes/adminDashboard');
const adminDashboardSalesRoutes = tryRequire('./routes/adminDashboardSales');
const adminDashboardGoalRoutes = tryRequire('./routes/adminDashboardGoal');
const adminMailSettingsRoutes = tryRequire('./routes/adminMailSettings');
const mountInstagramRoutes = require('./routes/mountInstagramRoutes');
const mountTiktokRoutes = require('./routes/mountTiktokRoutes');
const adminLoginSettingsRoutes = tryRequire('./routes/adminLoginSettings');
const adminAuditLogsRoutes = tryRequire('./routes/adminAuditLogs');
const adminStoreSettingsRoutes = tryRequire('./routes/adminStoreSettings');
const adminBackupPreferencesRoutes = requireCritical('./routes/adminBackupPreferences');
const adminPaymentSettingsRoutes = tryRequire('./routes/adminPaymentSettings');
const adminShippingSettingsRoutes = tryRequire('./routes/adminShippingSettings');
const adminShippingRatesRoutes = tryRequire('./routes/adminShippingRates');
const billingSettingsProtectionRoutes = tryRequire('./routes/billingSettingsProtection');
const siteSettingsRoutes = tryRequire('./routes/siteSettings');
const pageRoutes = tryRequire('./routes/pages');
const digitalDeliveryRoutes = tryRequire('./routes/digitalDeliveries');

if (productRoutes) app.use('/api/products', productRoutes);
if (cartRoutes) app.use('/api/cart', cartRoutes);
if (favoriteRoutes) app.use('/api/favorites', favoriteRoutes);
app.use('/api/newsletter', newsletterRoutes);
if (couponRoutes) app.use('/api/coupons', couponRoutes);
if (digitalDeliveryRoutes) {
  app.use('/api/digital-deliveries', digitalDeliveryRoutes);
}

if (orderEmailRoutes) app.use('/api/orders', orderEmailRoutes);
if (orderCustomerNotificationRoutes) {
  app.use('/api/orders', orderCustomerNotificationRoutes);
}
app.use('/api/consumer', requireCritical('./routes/consumer'));
if (orderQuoteRoutes) app.use('/api/orders', orderQuoteRoutes);
if (orderReturnRoutes) app.use('/api/orders', orderReturnRoutes);
if (orderRoutes) app.use('/api/orders', orderRoutes);
if (payuRoutes) app.use('/api/payments', payuRoutes);
if (paymentRoutes) app.use('/api/payments', paymentRoutes);
if (dianProviderTestRoutes) app.use('/api/dian-provider', dianProviderTestRoutes);
if (geoRoutes) app.use('/api/geo', geoRoutes);
if (uploadRoutes) app.use('/api/uploads', uploadRoutes);
if (adminAuthRoutes) {
  app.use('/api/admin/auth/login', loginLimiter);
  app.use('/api/admin/auth', adminAuthRoutes);
}
if (adminUsersRoutes) app.use('/api/admin/users', adminUsersRoutes);
if (adminRolesRoutes) app.use('/api/admin/roles', adminRolesRoutes);
if (adminBranchProtectionRoutes) app.use('/api/admin/branches', adminBranchProtectionRoutes);
if (adminBranchesRoutes) app.use('/api/admin/branches', adminBranchesRoutes);
if (adminInventoryRoutes) app.use('/api/admin/inventory', adminInventoryRoutes);
if (adminProductVariantsRoutes) app.use('/api/admin/product-variants', adminProductVariantsRoutes);
if (adminPosRoutes) app.use('/api/admin/pos', adminPosRoutes);
if (adminPosReceiptRoutes) app.use('/api/admin/pos', adminPosReceiptRoutes);
if (adminCashSessionsRoutes) app.use('/api/admin/cash-sessions', adminCashSessionsRoutes);
if (adminFinanceRoutes) app.use('/api/admin/finance', adminFinanceRoutes);
if (adminCouponsRoutes) app.use('/api/admin/coupons', adminCouponsRoutes);
if (adminBillingRoutes) app.use('/api/admin/billing', adminBillingRoutes);
if (adminCustomersRoutes) app.use('/api/admin/customers', adminCustomersRoutes);
if (adminCustomerFollowUpsRoutes) app.use('/api/admin/customer-follow-ups', adminCustomerFollowUpsRoutes);
if (adminDashboardRoutes) app.use('/api/admin/dashboard', adminDashboardRoutes);
if (adminDashboardSalesRoutes) app.use('/api/admin/dashboard-sales', adminDashboardSalesRoutes);
if (adminDashboardGoalRoutes) app.use('/api/admin/dashboard-goal', adminDashboardGoalRoutes);
if (adminMailSettingsRoutes) app.use('/api/admin/mail-settings', adminMailSettingsRoutes);
mountInstagramRoutes(app);
mountTiktokRoutes(app);
app.use('/api/storefront-media', requireCritical('./routes/storefrontMedia'));
console.log('Instagram: rutas de conexión y publicaciones registradas.');
if (adminLoginSettingsRoutes) {
  app.use('/api/admin/login-settings', adminLoginSettingsRoutes);
}
if (adminAuditLogsRoutes) app.use('/api/admin/audit-logs', adminAuditLogsRoutes);
if (adminStoreSettingsRoutes) app.use('/api/admin/store-settings', adminStoreSettingsRoutes);
app.use('/api/admin/store-setup', requireCritical('./routes/adminStoreSetup'));
app.use('/api/admin/backup-preferences', adminBackupPreferencesRoutes);
if (adminPaymentSettingsRoutes) {
  app.use('/api/admin/payment-settings', adminPaymentSettingsRoutes);
}
if (adminShippingSettingsRoutes) {
  app.use('/api/admin/shipping-settings', adminShippingSettingsRoutes);
}
if (adminShippingRatesRoutes) {
  app.use('/api/admin/shipping-rates', adminShippingRatesRoutes);
}
if (billingSettingsProtectionRoutes) app.use('/api/site-settings', billingSettingsProtectionRoutes);
if (siteSettingsRoutes) app.use('/api/site-settings', siteSettingsRoutes);
if (pageRoutes) app.use('/api/pages', pageRoutes);

const INVENTORY_RESERVATION_EXPIRATION_ENABLED = env.inventoryReservation.enabled;
const INVENTORY_RESERVATION_EXPIRATION_INTERVAL_MS = env.inventoryReservation.intervalMs;
const INVENTORY_RESERVATION_EXPIRATION_LIMIT = env.inventoryReservation.limit;
const BILLING_RECOVERY_INTERVAL_MS = 60 * 1000;
const SHIPPING_WEBHOOK_RECOVERY_INTERVAL_MS = 60 * 1000;

let inventoryReservationExpirationTimer = null;
let inventoryReservationExpirationRunning = false;
let billingRecoveryTimer = null;
let billingRecoveryRunning = false;
let shippingWebhookRecoveryTimer = null;
let shippingWebhookRecoveryRunning = false;
let orderPostCommitOutboxWorker = null;
let selectionRetentionWorker = null;
let tenantAutomationWorker = null;
let httpServer = null;
let shutdownLifecycle = null;

function startInventoryReservationExpirationJob() {
  if (!INVENTORY_RESERVATION_EXPIRATION_ENABLED) {
    console.log('Job de expiracion de reservas desactivado por configuracion.');
    return;
  }

  const expireInventoryReservations = inventoryReservationService?.expireInventoryReservations;
  const releaseExpiredStoreCreditReservations =
    storeCreditCheckoutService?.releaseExpiredStoreCreditReservations;

  if (typeof expireInventoryReservations !== 'function') {
    console.warn('No se inicio el job de expiracion: expireInventoryReservations no esta disponible.');
    return;
  }

  if (inventoryReservationExpirationTimer) {
    console.log('Job de expiracion de reservas ya estaba iniciado.');
    return;
  }

  const runExpiration = async () => {
    if (inventoryReservationExpirationRunning || backupMaintenance.isActive()) return;

    if (mongoose.connection.readyState !== 1) {
      console.warn('Job de reservas omitido: MongoDB no esta conectado.');
      return;
    }

    inventoryReservationExpirationRunning = true;
    try {
      const result = await expireInventoryReservations({ limit: INVENTORY_RESERVATION_EXPIRATION_LIMIT });
      if (result?.count > 0) {
        console.log(`Reservas expiradas automaticamente: ${result.count}`);
      }
      if (typeof releaseExpiredStoreCreditReservations === 'function') {
        const storeCreditResult = await releaseExpiredStoreCreditReservations({
          limit: INVENTORY_RESERVATION_EXPIRATION_LIMIT,
        });
        if (storeCreditResult?.count > 0) {
          console.log(
            `Reservas de saldo a favor liberadas: ${storeCreditResult.count}`
          );
        }
      }
    } catch (error) {
      console.error('Error en job de expiracion de reservas:', error.message);
    } finally {
      inventoryReservationExpirationRunning = false;
    }
  };

  inventoryReservationExpirationTimer = setInterval(runExpiration, INVENTORY_RESERVATION_EXPIRATION_INTERVAL_MS);
  runExpiration().catch(() => null);
  console.log(`Job de expiracion de reservas iniciado cada ${INVENTORY_RESERVATION_EXPIRATION_INTERVAL_MS}ms.`);
}

function startBillingInvoiceRecoveryJob() {
  const scan = billingInvoiceRecoveryService?.scanStaleProcessingInvoices;
  const processPending = billingInvoiceRecoveryService?.processPendingInvoiceRecoveries;

  if (typeof scan !== 'function' || typeof processPending !== 'function') {
    console.warn('No se inició el job de recuperación fiscal: servicio no disponible.');
    billingOperationalLogger?.error?.('billing_recovery_worker_unavailable', {
      scanAvailable: typeof scan === 'function',
      processPendingAvailable: typeof processPending === 'function',
    });
    return;
  }

  if (billingRecoveryTimer) return;

  const runRecovery = async () => {
    if (billingRecoveryRunning || backupMaintenance.isActive()) return;
    if (mongoose.connection.readyState !== 1) {
      billingOperationalRuntime?.markWorkerCycleSkipped?.(
        'mongodb_disconnected'
      );
      billingOperationalLogger?.warn?.('billing_recovery_cycle_skipped', {
        reason: 'mongodb_disconnected',
        mongoReadyState: mongoose.connection.readyState,
      });
      return;
    }
    billingRecoveryRunning = true;
    billingOperationalRuntime?.markWorkerCycleStarted?.();
    try {
      const scanned = await scan({ limit: 25 });
      const processed = await processPending({ limit: 10 });
      const summary = {
        scanned: Number(scanned.scanned || 0),
        scheduled: Number(scanned.scheduled || 0),
        processed: Number(processed.processed || 0),
        resolved: Number(processed.resolved || 0),
        pending: Number(processed.pending || 0),
        failed: Number(processed.failed || 0),
      };
      billingOperationalRuntime?.markWorkerCycleSucceeded?.(summary);
      billingOperationalLogger?.[
        summary.failed > 0 ? 'warn' : 'info'
      ]?.('billing_recovery_cycle_completed', summary);
    } catch (error) {
      billingOperationalRuntime?.markWorkerCycleFailed?.(error);
      billingOperationalLogger?.error?.('billing_recovery_cycle_failed', {
        error,
      });
    } finally {
      billingRecoveryRunning = false;
    }
  };

  billingOperationalRuntime?.markWorkerStarted?.({
    intervalMs: BILLING_RECOVERY_INTERVAL_MS,
  });
  billingRecoveryTimer = setInterval(runRecovery, BILLING_RECOVERY_INTERVAL_MS);
  billingRecoveryTimer.unref?.();
  runRecovery().catch(() => null);
  billingOperationalLogger?.info?.('billing_recovery_worker_started', {
    intervalMs: BILLING_RECOVERY_INTERVAL_MS,
    scanLimit: 25,
    processLimit: 10,
  });
}

function startShippingWebhookRecoveryJob() {
  const recover = shippingWebhookProcessingService?.recoverShippingWebhookEvents;
  if (typeof recover !== 'function' || shippingWebhookRecoveryTimer) return;

  const runRecovery = async () => {
    if (shippingWebhookRecoveryRunning || backupMaintenance.isActive() || mongoose.connection.readyState !== 1) return;
    shippingWebhookRecoveryRunning = true;
    try {
      const result = await recover({ limit: 25, maxAttempts: 5 });
      if (result.scanned > 0) {
        console.log('[shipping-webhook] Recuperación completada:', result);
      }
    } catch (error) {
      console.error('[shipping-webhook] Error en recuperación:', error.message);
    } finally {
      shippingWebhookRecoveryRunning = false;
    }
  };

  shippingWebhookRecoveryTimer = setInterval(
    runRecovery,
    SHIPPING_WEBHOOK_RECOVERY_INTERVAL_MS
  );
  shippingWebhookRecoveryTimer.unref?.();
  runRecovery().catch(() => null);
}

function startOrderPostCommitOutboxWorker() {
  if (!env.orderPostCommitOutbox.enabled) {
    console.log('Worker post-pago desactivado por configuración.');
    return;
  }
  if (orderPostCommitOutboxWorker) return;

  orderPostCommitOutboxWorker =
    orderPostCommitOutboxWorkerService.createOrderPostCommitOutboxWorker({
      intervalMs: env.orderPostCommitOutbox.intervalMs,
      batchSize: env.orderPostCommitOutbox.batchSize,
      isReady: () => mongoose.connection.readyState === 1 && !backupMaintenance.isActive(),
      logger: console,
    });
  orderPostCommitOutboxWorker.start({ runImmediately: true });
  console.log('Worker post-pago iniciado.', {
    intervalMs: orderPostCommitOutboxWorker.intervalMs,
    batchSize: orderPostCommitOutboxWorker.batchSize,
  });
}

function startSelectionRetentionJob() {
  if (!env.selectionRetention.enabled) {
    console.log('Limpieza automática de carritos y favoritos desactivada.');
    return;
  }
  if (selectionRetentionWorker) return;
  const Cart = require('./models/Cart');
  const Order = require('./models/Order');
  const Favorite = require('./models/Favorite');
  selectionRetentionWorker = createSelectionRetentionWorker({
    getResources: () => ({
      jobs: mongoose.connection.db.collection(SELECTION_RETENTION_COLLECTION),
      client: mongoose.connection.getClient(),
      carts: mongoose.connection.db.collection(Cart.collection.name),
      orders: mongoose.connection.db.collection(Order.collection.name),
      favorites: mongoose.connection.db.collection(Favorite.collection.name),
    }),
    isReady: () => mongoose.connection.readyState === 1 && !backupMaintenance.isActive(),
    logger: console,
  });
  selectionRetentionWorker.start();
  console.log('Limpieza automática diaria iniciada: 30 días de inactividad.');
}

mongoose
  .connect(env.mongoUri, {
    autoIndex: !saasGateway.catalogEnabled && mongooseIndexPolicy.autoIndex && !backupMaintenance.isActive(),
  })
  .then(async () => {
    await assertStoreInstallationReady(mongoose.connection);
    if (saasGateway.catalogEnabled) await require('./saas/catalog/catalogIndexes').assertCatalogReady();
    console.log('MongoDB conectado');
    httpServer = await listenHttpServer(app, PORT);
    shutdownLifecycle = createGracefulShutdown({
      server: httpServer,
      stopWorkers: () => {
        clearInterval(inventoryReservationExpirationTimer);
        clearInterval(billingRecoveryTimer);
        clearInterval(shippingWebhookRecoveryTimer);
        orderPostCommitOutboxWorker?.stop();
        selectionRetentionWorker?.stop();
        tenantAutomationWorker?.stop();
      },
      workersIdle: () =>
        !inventoryReservationExpirationRunning && !billingRecoveryRunning &&
        !shippingWebhookRecoveryRunning && !orderPostCommitOutboxWorker?.metrics().running &&
        !selectionRetentionWorker?.metrics().running && !tenantAutomationWorker?.metrics().running &&
        adminAccessGate.pendingAuditCount() === 0 && pendingBackgroundOperations() === 0,
      disconnect: () => mongoose.disconnect(),
    });
    const terminate = () => { void shutdownLifecycle.shutdown().then(code => process.exit(code)); };
    process.on('SIGTERM', terminate);
    process.on('SIGINT', terminate);
    console.log(`Servidor corriendo en http://localhost:${PORT} | PID ${process.pid}`);
    backupMaintenance.setWorkersIdle(() =>
      !inventoryReservationExpirationRunning && !billingRecoveryRunning &&
      !shippingWebhookRecoveryRunning && !orderPostCommitOutboxWorker?.metrics().running &&
      !selectionRetentionWorker?.metrics().running && !tenantAutomationWorker?.metrics().running
    );
    const automationConfig = require('./saas/config').readSaasGatewayConfig();
    if (automationConfig.enabled && automationConfig.automationEnabled) {
      tenantAutomationWorker = require('./saas/automation/worker').createAutomationWorker({
        client: require('./saas/automation/automationClient').createAutomationClient(automationConfig),
        isReady: () => mongoose.connection.readyState === 1 && !backupMaintenance.isActive(),
      });
      tenantAutomationWorker.start();
    }
    if (!saasGateway.enabled) {
      startInventoryReservationExpirationJob();
      startBillingInvoiceRecoveryJob();
      startShippingWebhookRecoveryJob();
      startOrderPostCommitOutboxWorker();
      startSelectionRetentionJob();
    }
  })
  .catch(async err => {
    console.error(startupErrorMessage(err, PORT));
    clearInterval(inventoryReservationExpirationTimer);
    clearInterval(billingRecoveryTimer);
    clearInterval(shippingWebhookRecoveryTimer);
    orderPostCommitOutboxWorker?.stop();
    selectionRetentionWorker?.stop();
    tenantAutomationWorker?.stop();
    if (httpServer) await new Promise(resolve => httpServer.close(resolve));
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
  });
