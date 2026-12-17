const catchAsync = require('../utils/catchAsync');
const catalogService = require('../services/catalogService');
const metrics = require('../services/catalogReadMetrics');
const { envelope } = require('../utils/envelope');
const { resourceEnvelope, datasetEnvelope } = require('../services/resourceEnvelopes');
const AppError = require('../utils/AppError');

const cleanStr = (v) => {
    if (typeof v === 'string' && v.trim() !== '') {
        const trimmed = v.trim();
        if (trimmed.length > 200) throw new AppError('Query parameter too long', 400);
        return trimmed;
    }
    return undefined;
};

// Repeated keys arrive as arrays. Each value keeps the scalar rules.
const MAX_LIST_VALUES = 20;
const cleanList = (value, name) => {
    if (value === undefined) return undefined;
    const values = Array.isArray(value) ? value : [value];
    if (values.length > MAX_LIST_VALUES) throw new AppError('Too many ' + name + ' values', 400);
    const cleaned = values.map(cleanStr).filter(item => item !== undefined);
    return cleaned.length ? cleaned : undefined;
};

const searchCriteria = ({ q, org, format, keyword, place, source, mappable, level, queryable, sort, lang }) => ({
    q: cleanStr(q),
    org: cleanList(org, 'org'),
    format: cleanList(format, 'format'),
    keyword: cleanList(keyword, 'keyword'),
    place: cleanStr(place),
    source: cleanList(source, 'source'),
    level: cleanList(level, 'level'),
    mappable,
    queryable,
    sort,
    lang
});

const listDatasets = async (req, res) => {
    const { facets, limit, cursor } = req.query;
    const criteria = searchCriteria(req.query);
    const result = await metrics.time(facets ? 'combined' : 'rows',
        () => catalogService.searchDatasets({ ...criteria, facets, limit, cursor }));
    res.set('Cache-Control', 'public, max-age=300');
    const sources = Array.from(new Set(result.items.flatMap(item => item.provenance.sources.map(source => source.id))));
    const meta = { sources, search: { query: criteria.q || '', suggestions: result.suggestions } };
    if ('facets' in result) Object.assign(meta, { total: result.total, facets: result.facets });
    res.json(envelope(result.items, { nextCursor: result.nextCursor, meta }));
};

const getDatasetFacets = async (req, res) => {
    const result = await metrics.time('counts', () => catalogService.searchFacets(searchCriteria(req.query)));
    if (!result) metrics.count('countsUnavailable');
    // Don't let the browser replay a timeout or a full queue on Retry.
    res.set('Cache-Control', result ? 'public, max-age=300' : 'no-store');
    res.json(envelope(result));
};

const getDataset = async (req, res) => {
    const dataset = await catalogService.getDataset(req.params.idOrName);
    res.set('Cache-Control', 'public, max-age=300');
    res.json(datasetEnvelope(dataset));
};

const getResource = async (req, res) => {
    const resource = await catalogService.getResource(req.params.id);
    res.set('Cache-Control', 'no-cache');
    res.json(resourceEnvelope(resource));
};

const listOrganizations = async (req, res) => {
    const result = await catalogService.listOrganizations({
        q: cleanStr(req.query.q),
        source: cleanStr(req.query.source),
        place: cleanStr(req.query.place),
        limit: req.query.limit,
        cursor: req.query.cursor
    });
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(result.items, { nextCursor: result.nextCursor }));
};

const getOrganization = async (req, res) => {
    const name = cleanStr(req.params.name);
    if (!name) throw new AppError('Organization not found', 404);
    const organization = await catalogService.getOrganization(name);
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(organization));
};

const listSources = async (req, res) => {
    const items = await catalogService.listSources({ place: cleanStr(req.query.place) });
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(items, { meta: { sources: items.map(item => item.id) } }));
};

const listPlaces = async (req, res) => {
    const result = await catalogService.listPlaces({
        q: cleanStr(req.query.q),
        kind: cleanStr(req.query.kind),
        parent: cleanStr(req.query.parent),
        featured: req.query.featured,
        limit: req.query.limit,
        cursor: req.query.cursor
    });
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(result.items, { nextCursor: result.nextCursor }));
};

const getPlace = async (req, res) => {
    const place = await catalogService.getPlace(req.params.idOrSlug);
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(place));
};

const getStats = async (req, res) => {
    const stats = await catalogService.getStats();
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(stats));
};

const getRecentlyUnlocked = async (req, res) => {
    const items = await catalogService.recentlyUnlocked(req.query.limit, cleanStr(req.query.place));
    res.set('Cache-Control', 'public, max-age=60');
    res.json(envelope(items));
};

const getPopular = async (req, res) => {
    const items = await catalogService.popularResources({
        days: req.query.days,
        limit: req.query.limit,
        place: cleanStr(req.query.place)
    });
    res.set('Cache-Control', 'public, max-age=300');
    res.json(envelope(items));
};

const healthz = async (req, res) => {
    const health = await catalogService.healthz();
    res.set('Cache-Control', 'no-store');
    res.status(health.ok ? 200 : 503).json(health);
};

const getOps = async (req, res) => {
    const status = await catalogService.opsStatus();
    res.set('Cache-Control', 'no-store');
    res.status(status.ok ? 200 : 503).json(envelope(status));
};

module.exports = {
    listDatasets: catchAsync(listDatasets),
    getDatasetFacets: catchAsync(getDatasetFacets),
    getDataset: catchAsync(getDataset),
    getResource: catchAsync(getResource),
    listOrganizations: catchAsync(listOrganizations),
    getOrganization: catchAsync(getOrganization),
    listSources: catchAsync(listSources),
    listPlaces: catchAsync(listPlaces),
    getPlace: catchAsync(getPlace),
    getStats: catchAsync(getStats),
    getRecentlyUnlocked: catchAsync(getRecentlyUnlocked),
    getPopular: catchAsync(getPopular),
    healthz: catchAsync(healthz),
    getOps: catchAsync(getOps)
};
