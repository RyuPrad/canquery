const express = require('express');
const router = express.Router();
const summaryController = require('../controllers/summaryController');

// Website-only dataset routes, mounted on /web-api/v1 alone (app.js), like
// routes/webResources.js: out of the OpenAPI document and /api/v1 metering.
// Two segments keep every existing single-segment dataset slug available.
router.get('/search/facets', require('../controllers/catalogController').getDatasetFacets);

// What's in this data, for an in-app visit (a direct visit has it in its HTML).
router.get('/:idOrName/summary', summaryController.getDatasetSummary);

module.exports = router;
