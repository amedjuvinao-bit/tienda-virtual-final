'use strict';

function storefrontStatus(settings, environment = process.env) {
  const clean = settings?.theme?.contentProfile === 'clean';
  if (!clean && environment.STORE_INSTANCE_MODE !== 'fresh') return null;
  return clean && settings?.storeSetup?.publicationStatus === 'open' ? 'open' : 'preparing';
}

module.exports = { storefrontStatus };
