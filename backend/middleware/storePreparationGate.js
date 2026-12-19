'use strict';

const SiteSettings = require('../models/SiteSettings');
const { storefrontStatus } = require('../lib/storePublication');

function unavailable(res) {
  res.set('Cache-Control', 'no-store');
  return res.status(503).json({ ok: false, error: 'STORE_PREPARING', message: 'La tienda está en preparación. Las compras estarán disponibles cuando abra.' });
}

async function storePreparationGate(req, res, next) {
  const path = String(req.path || '').replace(/\/+$/, '').toLowerCase();
  const publicSale = req.method === 'POST' && (
    path === '/api/orders' || /^\/api\/payments\/(wompi|payu)\/checkout-data$/.test(path)
  );
  if (process.env.STORE_INSTANCE_MODE !== 'fresh' || !publicSale) return next();
  try {
    const settings = await SiteSettings.findOne().select('theme.contentProfile +storeSetup').lean();
    if (storefrontStatus(settings) === 'open') return next();
  } catch { /* A failed lookup must never enable sales. */ }
  return unavailable(res);
}
module.exports = storePreparationGate;
