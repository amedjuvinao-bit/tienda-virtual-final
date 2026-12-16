'use strict';

const mongoose = require('mongoose');
const { readConfig } = require('./config');
const { createRegistryModels } = require('./models');
const { createRegistryService } = require('./registryService');
const { assertRegistryReady } = require('./indexes');
const { createSaasApp } = require('./app');

async function start() {
  let connection;
  let server;
  let stopping = false;
  try {
    const config = readConfig();
    connection = mongoose.createConnection(config.mongoUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10_000 });
    await connection.asPromise();
    const models = createRegistryModels(connection);
    await assertRegistryReady(connection, models);
    const app = createSaasApp({ registry: createRegistryService({ connection, ...models }), secret: config.secret,
      isReady: () => connection.readyState === 1 && !stopping });
    server = await new Promise((resolve, reject) => {
      const listener = app.listen(config.port, () => resolve(listener));
      listener.once('error', reject);
    });
    console.log(`Servicio SaaS listo en puerto ${config.port}.`);
    async function shutdown() {
      if (stopping) return;
      stopping = true;
      const deadline = setTimeout(() => { server.closeAllConnections(); }, 10_000);
      deadline.unref();
      await new Promise(resolve => server.close(resolve));
      clearTimeout(deadline);
      await connection.close();
    }
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void shutdown().catch(() => { process.exitCode = 1; }); });
  } catch (error) {
    if (server) await new Promise(resolve => server.close(resolve));
    await connection?.close();
    // Connection errors may contain hosts or credentials. Keep the operational
    // error short and never print connection strings or the original exception.
    console.error('No se pudo iniciar SaaS. Revisa conexión, transacciones, índices y puerto.');
    process.exitCode = 1;
  }
}

if (require.main === module) void start();
module.exports = { start };
