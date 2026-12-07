const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/AppError');
const catalogRead = require('../db/catalogReadQueries');
const dataSummaries = require('../services/dataSummaries');
const { classifyResource } = require('../services/resourceCapabilities');
const { envelope } = require('../utils/envelope');

// What's in this data (services/dataSummaries.js) for the website's in-app
// visits to a resource or dataset page: a direct visit finds it in the page's
// HTML. A page's own reads only: one stored sample at most, never a scan or an
// upstream request.

// GET /web-api/v1/resources/:id/summary
async function getResourceSummary(req, res) {
    const row = await catalogRead.getResourceById(req.params.id, undefined, { pinned: true });
    if (!row) throw new AppError('Resource not found', 404);
    // Only a live table's stored sample says anything of the whole table.
    const sample = classifyResource(row).capability === 'datastore' ? await dataSummaries.pageSample(row, null) : null;
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(dataSummaries.resourceSummary(row, { sample })));
}

// GET /web-api/v1/datasets/:idOrName/summary
async function getDatasetSummary(req, res) {
    const dataset = await catalogRead.getDatasetByIdOrName(req.params.idOrName);
    if (!dataset) throw new AppError('Dataset not found', 404);
    const resources = await catalogRead.listResourcesForDataset(dataset.id);
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(await dataSummaries.datasetSummary(dataset, resources)));
}

module.exports = { getResourceSummary: catchAsync(getResourceSummary), getDatasetSummary: catchAsync(getDatasetSummary) };
