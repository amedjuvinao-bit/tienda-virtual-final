import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function createStoreBlueprint({ name, database, apiOrigin, branch = 'main' }) {
  if (!/^[a-z][a-z0-9-]{2,39}$/.test(name || '') || name === 'rosa-boutique') {
    throw new Error('Indica un identificador nuevo y exclusivo para la tienda.');
  }
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{2,62}$/.test(database || '') || ['admin', 'config', 'local', 'test'].includes(database.toLowerCase())) {
    throw new Error('Indica el nombre de la base nueva y exclusiva.');
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,119}$/.test(branch) || branch.includes('..') || branch.includes('//')) {
    throw new Error('La rama indicada no es válida.');
  }
  let api;
  try { api = new URL(apiOrigin); } catch { throw new Error('Indica el origen HTTPS real de la nueva API.'); }
  if (api.protocol !== 'https:' || api.username || api.password || api.pathname !== '/' || api.search || api.hash ||
      ['localhost', '127.0.0.1', '[::1]', 'rosa-boutique-api.onrender.com', 'rosa-boutique-web.onrender.com'].includes(api.hostname) ||
      api.hostname.endsWith('.localhost') || api.hostname.endsWith('.trycloudflare.com')) {
    throw new Error('El origen debe pertenecer a la nueva API HTTPS, sin rutas, parámetros ni credenciales.');
  }
  const source = readFileSync(new URL('../render.yaml', import.meta.url), 'utf8');
  if (!source.includes('name: rosa-boutique-api') || !source.includes('name: rosa-boutique-web') ||
      !source.includes('destination: https://rosa-boutique-api.onrender.com/api/*')) {
    throw new Error('Cambió el Blueprint base; revisa el generador antes de crear otra instalación.');
  }
  const variables = [
    ['STORE_INSTANCE_MODE', 'fresh'], ['STORE_INSTANCE_ID', name], ['STORE_DATABASE_NAME', database],
    ['ALLOW_LEGACY_ADMIN_AUTH', 'false'], ['CLOUDINARY_FOLDER', name],
  ].map(([key, value]) => `      - key: ${key}\n        value: '${value}'\n`).join('');
  return source
    .replaceAll('https://rosa-boutique-api.onrender.com', api.origin)
    .replaceAll('rosa-boutique-api', `${name}-api`)
    .replaceAll('rosa-boutique-web', `${name}-web`)
    .replace(/^    branch: .*$/gm, `    branch: '${branch}'`)
    .replaceAll('autoDeployTrigger: checksPass', "autoDeployTrigger: 'off'")
    .replace('    envVars:\n', `    envVars:\n${variables}`)
    .replace('name: tienda-data', `name: ${name}-data`)
    .replace('# These public upstream URLs belong to the existing production API.', '# Upstream exclusivo de esta instalación. Verificar el origen antes de publicar.')
    .replace('# Supply the existing values when migrating encrypted settings/2FA.\n      # Do not generate replacements for an existing database.', '# Generate independent secrets for this new database. Never copy another store’s secrets.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = {}, allowed = new Set(['name', 'database', 'api-origin', 'branch']);
    for (const argument of process.argv.slice(2)) {
      const match = /^--([^=]+)=(.+)$/.exec(argument);
      if (!match || !allowed.has(match[1]) || Object.hasOwn(options, match[1])) throw new Error('Usa --name=TIENDA --database=BASE --api-origin=URL [--branch=RAMA].');
      options[match[1]] = match[2];
    }
    process.stdout.write(createStoreBlueprint({ ...options, apiOrigin: options['api-origin'] }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
