'use strict';

const express = require('express');
const requireAdmin = require('../middleware/requireAdmin');
const requirePermission = require('../middleware/requirePermission');
const { getStoreSetup, saveStoreSetup, StoreSetupError } = require('../services/storeSetupService');

const router = express.Router();
router.use(requireAdmin, requirePermission.ownerOnly());
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store, private'); next(); });
router.get('/', async (_req, res, next) => {
  try { return res.json(await getStoreSetup()); }
  catch (error) { return next(error); }
});
router.put('/', async (req, res, next) => {
  try { return res.json(await saveStoreSetup(req.body)); }
  catch (error) {
    if (error instanceof StoreSetupError) return res.status(error.status).json({ ok: false, error: error.code, message: error.message });
    return next(error);
  }
});
module.exports = router;
