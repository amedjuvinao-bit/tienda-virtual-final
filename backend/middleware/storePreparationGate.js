'use strict';

// New installations have no commercial opening endpoint yet. Opening belongs
// to the later release stage; completing setup must never enable public sales.
function storePreparationGate(req, res, next) {
  const path = String(req.path || '').replace(/\/+$/, '').toLowerCase();
  const publicSale = req.method === 'POST' && (
    path === '/api/orders' || /^\/api\/payments\/(wompi|payu)\/checkout-data$/.test(path)
  );
  if (process.env.STORE_INSTANCE_MODE !== 'fresh' || !publicSale) return next();
  res.set('Cache-Control', 'no-store');
  return res.status(503).json({ ok: false, error: 'STORE_PREPARING', message: 'La tienda está en preparación. Las compras estarán disponibles cuando abra.' });
}
module.exports = storePreparationGate;
