const { snapshotInfo } = require('./snapshotIdentity');
const { plainText, truncate } = require('./seoMeta');
const { datasetPresentation, resourcePresentation } = require('./catalogPresentation');
const { spellingSuggestions } = require('./localSearch');
const catalogReadQueries = require('../db/catalogReadQueries');
const { datasetFacets, startFacetWarming } = require('./catalogFacets');
const { LEVELS, listParam, upper } = require('../db/catalogSqlFragments');
const queryLogQueries = require('../db/queryLogQueries');
const { packageList } = require('./ckanClient');
const AppError = require('../utils/AppError');
const { createCache } = require('../utils/cache');
const { toAbsoluteUrl } = require('../utils/resolveUrl');
const { sources: configuredSources } = require('../config/catalogSources');
const { featuredMap } = require('../config/mapGuides');
const {
    computeQueryMode,
    ingestCapBytesFor,
    knownRecordCount,
    knownFieldCount,
    isIngestableFile
} = require('./resourceCapabilities');

const clampLimit = (limit, def, max) => {
    if (limit === undefined || limit === null) return def;
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1) throw new AppError('Invalid limit', 400);
    return Math.min(n, max);
};

const parseCursor = (cursor) => {
    if (cursor === undefined || cursor === null) return 0;
    const n = Number(cursor);
    if (!Number.isInteger(n) || n < 0) throw new AppError('Invalid cursor', 400);
    return n;
};

const toNumberOrNull = (v) => v === null || v === undefined ? null : Number(v);

const shapeSource = (source) => ({
    id: source.id,
    kind: source.kind,
    name: { en: source.name_en, fr: source.name_fr },
    homepage_url: source.homepage_url,
    landing_url: source.landing_url || null,
    upstream: source.upstream_host,
    authoritative: source.authoritative === true,
    license: source.license_url ? {
        title: { en: source.license_title_en, fr: source.license_title_fr },
        url: source.license_url,
        attribution: { en: source.attribution_en, fr: source.attribution_fr }
    } : null
});

const shapeProvenance = (raw) => {
    const sources = Array.from(new Map(
        (Array.isArray(raw) ? raw : []).map(source => {
            const shaped = shapeSource(source);
            return [shaped.id, shaped];
        })
    ).values());
    const primary = sources.find(source => source.authoritative && source.license) || sources.find(source => source.license) || null;
    return { sources, primary_license: primary ? primary.license : null };
};

const shapePlaces = (raw) => {
    const places = new Map();
    for (const place of Array.isArray(raw) ? raw : []) {
        const shaped = {
            id: place.id,
            slug: place.slug,
            kind: place.kind,
            name: { en: place.name_en, fr: place.name_fr },
            relationship: place.relationship,
            includes_descendants: place.includes_descendants === true
        };
        const current = places.get(shaped.id);
        if (!current || (current.relationship !== 'direct' && shaped.relationship === 'direct')) {
            places.set(shaped.id, shaped);
        }
    }
    return Array.from(places.values());
};

const shapePlaceMatch = (row) => row.matched_place_id ? {
    tier: Number(row.place_depth) === 0 ? 'exact' : 'parent',
    depth: Number(row.place_depth),
    relationship: row.place_relationship,
    place: {
        id: row.matched_place_id,
        slug: row.matched_place_slug,
        name: { en: row.matched_place_name_en, fr: row.matched_place_name_fr }
    }
} : null;

const { preparationInfo } = require('./resourceVersion');

const shapeResource = (row) => ({
    id: row.id,
    dataset_id: row.dataset_id,
    name: { en: row.name_en, fr: row.name_fr },
    format: row.format,
    url: toAbsoluteUrl(row.url),
    size_bytes: toNumberOrNull(row.size_bytes),
    datastore_active: row.datastore_active,
    language: row.language,
    last_modified: row.last_modified,
    query_mode: computeQueryMode(row),
    preparation: preparationInfo(row),
    map: row.map_provider ? {
        available: true,
        provider: row.map_provider,
        geometry_type: row.map_geometry_type,
        extent: row.map_extent || null,
        fields: Array.isArray(row.map_fields) ? row.map_fields : [],
        indexed_at: row.map_indexed_at || null,
        ...(row.map_provider === 'pmtiles' ? {
            version: row.map_source_version,
            min_zoom: Number(row.map_tile_min_zoom),
            max_zoom: Number(row.map_tile_max_zoom),
            layer: row.map_tile_layer,
            tiles: '/api/v1/resources/' + encodeURIComponent(row.id) + '/map/tiles/' +
                encodeURIComponent(row.map_source_version) + '/{z}/{x}/{y}.pbf'
        } : {})
    } : null,
    ingestion: row.ingest_status
        ? { status: row.ingest_status, snapshot_id: snapshotInfo(row)?.id || null, row_count: toNumberOrNull(row.ingested_row_count), ingested_at: row.ingested_at, fields: Array.isArray(row.ingested_columns) ? row.ingested_columns : undefined }
        : null
});

const parseBooleanFilter = (value, name) => {
    if (value === undefined || value === null || value === '') return null;
    if (value === true || value === 'true' || value === '1') return true;
    throw new AppError('Invalid ' + name, 400);
};

const SORTS = new Set(['relevance', 'updated', 'title', 'title_desc']);

// Lists are deduplicated and sorted so equivalent searches share cache
// entries; every value is checked before any query runs.
const normalizeDatasetSearch = ({ q, org, format, keyword, place, source, mappable, level, queryable, sort, lang }) => {
    const levels = listParam(level);
    if (levels && levels.some(value => !LEVELS.includes(value))) throw new AppError('Invalid level', 400);
    const order = sort === undefined || sort === null || sort === '' ? 'relevance' : sort;
    if (!SORTS.has(order)) throw new AppError('Invalid sort', 400);
    return {
        q: q || undefined,
        org: listParam(org) || undefined,
        format: listParam(format, upper) || undefined,
        keyword: listParam(keyword) || undefined,
        place: place || undefined,
        source: listParam(source) || undefined,
        mappable: parseBooleanFilter(mappable, 'mappable'),
        level: levels ? LEVELS.filter(value => levels.includes(value)) : undefined,
        queryable: parseBooleanFilter(queryable, 'queryable'),
        sort: order,
        lang: lang === 'fr' ? 'fr' : 'en'
    };
};

const searchFacets = criteria => datasetFacets(normalizeDatasetSearch(criteria));

const searchDatasets = async ({ facets, limit, cursor, ...criteria }) => {
    const lim = clampLimit(limit, 20, 100);
    const offset = parseCursor(cursor);
    const filters = normalizeDatasetSearch(criteria);
    const withFacets = parseBooleanFilter(facets, 'facets') === true;
    const [rows, summary] = await Promise.all([
        catalogReadQueries.searchDatasets({ ...filters, limit: lim + 1, offset }),
        withFacets ? datasetFacets(filters) : null
    ]);
    const hasMore = rows.length > lim;
    const page = rows.slice(0, lim);
    const items = page.map((r) => ({
        id: r.id,
        name: r.name,
        title: { en: r.title_en, fr: r.title_fr },
        description: { en: truncate(plainText(r.notes_en), 240), fr: truncate(plainText(r.notes_fr), 240) },
        preview_resources: { map: r.preview_map_id || null, table: r.preview_table_id || null },
        organization: r.org_name
            ? { name: r.org_name, title: { en: r.org_title_en, fr: r.org_title_fr } }
            : null,
        metadata_modified: r.metadata_modified,
        resource_count: r.resource_count,
        queryable_count: r.queryable_count,
        mappable_count: r.mappable_count || 0,
        places: shapePlaces(r.places),
        place_match: shapePlaceMatch(r),
        provenance: shapeProvenance(r.provenance_sources)
    }));
    return { items, nextCursor: hasMore ? String(offset + lim) : null,
        suggestions: offset === 0 && items.length === 0 ? spellingSuggestions(filters.q) : [],
        ...(withFacets ? { total: summary ? summary.total : null, facets: summary ? summary.facets : null } : {}) };
};

// The homepage and /datasets open on the unfiltered counts in both languages.
const startCatalogCountWarming = () => startFacetWarming(['en', 'fr'].map(lang => normalizeDatasetSearch({ lang })));

// The dataset detail shape, built from the rows the API and the dataset page's
// HTML both read (the page embeds it, services/datasetInitialData.js).
const datasetDetail = (row, resources) => ({
    id: row.id,
    name: row.name,
    title: { en: row.title_en, fr: row.title_fr },
    notes: { en: row.notes_en, fr: row.notes_fr },
    keywords: { en: row.keywords_en, fr: row.keywords_fr },
    metadata_modified: row.metadata_modified,
    organization: row.org_name
        ? { name: row.org_name, title: { en: row.org_title_en, fr: row.org_title_fr } }
        : null,
    places: shapePlaces(row.places),
    provenance: shapeProvenance(row.provenance_sources),
    presentation: datasetPresentation(row, resources),
    resources: resources.map(resource => ({ ...shapeResource(resource),
        presentation: resourcePresentation({ ...resource, dataset_title_en: row.title_en, dataset_title_fr: row.title_fr }) }))
});

const getDataset = async (idOrName) => {
    const row = await catalogReadQueries.getDatasetByIdOrName(idOrName);
    if (!row) throw new AppError('Dataset not found', 404);
    const resources = await catalogReadQueries.listResourcesForDataset(row.id);
    return datasetDetail(row, resources);
};

// Public resource detail for a catalogue row. The resource page's HTML shell
// reuses it for the row it has already read, so a direct visit needs no second
// lookup before its initial data is embedded.
const resourceDetail = (row) => {
    const shaped = shapeResource(row);
    shaped.presentation = resourcePresentation(row);
    shaped.dataset = {
        id: row.dataset_id,
        name: row.dataset_name,
        title: { en: row.dataset_title_en, fr: row.dataset_title_fr },
        organization: row.org_name ? {
            name: row.org_name,
            title: { en: row.org_title_en, fr: row.org_title_fr }
        } : null
    };
    shaped.places = shapePlaces(row.places);
    shaped.provenance = shapeProvenance(row.provenance_sources);
    if (row.ingest_status) {
        shaped.ingestion.byte_size = toNumberOrNull(row.ingested_byte_size);
        shaped.ingestion.columns = row.ingested_columns;
        shaped.ingestion.last_accessed_at = row.last_accessed_at;
    }
    return shaped;
};

const getResource = async (id) => {
    const row = await catalogReadQueries.getResourceById(id);
    if (!row) throw new AppError('Resource not found', 404);
    return resourceDetail(row);
};

const getOrganization = async (name) => {
    const row = await catalogReadQueries.getOrganizationByName(name);
    if (!row) throw new AppError('Organization not found', 404);
    return {
        id: row.id,
        name: row.name,
        title: { en: row.title_en, fr: row.title_fr },
        dataset_count: Number(row.dataset_count) || 0,
        queryable_dataset_count: Number(row.queryable_dataset_count) || 0,
        mappable_dataset_count: Number(row.mappable_dataset_count) || 0,
        metadata_modified: row.metadata_modified || null,
        place: row.place_id ? {
            id: row.place_id,
            slug: row.place_slug,
            name: { en: row.place_name_en, fr: row.place_name_fr }
        } : null
    };
};

const listOrganizations = async ({ q, source, place, limit, cursor }) => {
    const lim = clampLimit(limit, 50, 100);
    const offset = parseCursor(cursor);
    const rows = await catalogReadQueries.listOrganizations({ q, source, place, limit: lim + 1, offset });
    const hasMore = rows.length > lim;
    const page = rows.slice(0, lim);
    const items = page.map((r) => ({
        id: r.id,
        name: r.name,
        title: { en: r.title_en, fr: r.title_fr },
        dataset_count: r.dataset_count,
        place: r.place_id ? {
            id: r.place_id,
            slug: r.place_slug,
            name: { en: r.place_name_en, fr: r.place_name_fr }
        } : null
    }));
    return { items, nextCursor: hasMore ? String(offset + lim) : null };
};

const getStats = () => require('./catalogReadCache').get('stats', async () => {
    const row = await catalogReadQueries.getStats();
    const lastSyncedAt = await catalogReadQueries.getLastSyncTime();
    return {
        datasets: row.datasets,
        resources: row.resources,
        datastore_active_resources: row.datastore_active_resources,
        mappable_resources: row.mappable_resources || 0,
        ingested_resources: row.ingested_resources,
        store_bytes: Number(row.store_bytes),
        organizations: row.organizations,
        places: row.places || 0,
        last_synced_at: lastSyncedAt
    };
});

const listSources = async ({ place } = {}) => {
    const rows = await catalogReadQueries.listSources({ place });
    return rows.map(row => ({
        id: row.id,
        kind: row.kind,
        name: { en: row.name_en, fr: row.name_fr },
        homepage_url: row.homepage_url,
        catalog_url: row.catalog_url,
        upstream: row.upstream_host,
        dataset_count: Number(row.dataset_count) || 0,
        authoritative_dataset_count: Number(row.authoritative_dataset_count) || 0,
        last_synced_at: row.last_synced_at
    }));
};

const shapePlaceRow = (row) => ({
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    name: { en: row.name_en, fr: row.name_fr },
    type: { en: row.type_en, fr: row.type_fr },
    featured: row.featured === true,
    parent: row.parent_id ? {
        id: row.parent_id,
        slug: row.parent_slug,
        name: { en: row.parent_name_en, fr: row.parent_name_fr }
    } : null,
    location: row.latitude == null ? null : {
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        zoom: row.default_zoom == null ? null : Number(row.default_zoom)
    },
    province: row.province_slug ? {
        slug: row.province_slug,
        name: { en: row.province_name_en, fr: row.province_name_fr }
    } : null,
    dataset_count: Number(row.dataset_count) || 0,
    direct_dataset_count: Number(row.direct_dataset_count) || 0,
    mappable_resource_count: Number(row.mappable_resource_count) || 0
});

const listPlaces = async ({ q, kind, parent, featured, limit, cursor }) => {
    const lim = clampLimit(limit, 50, 100);
    const offset = parseCursor(cursor);
    if (kind && !['country', 'province', 'territory', 'region', 'municipality'].includes(kind)) {
        throw new AppError('Invalid place kind', 400);
    }
    const rows = await catalogReadQueries.listPlaces({
        q,
        kind,
        parent,
        featured: parseBooleanFilter(featured, 'featured'),
        limit: lim + 1,
        offset
    });
    const hasMore = rows.length > lim;
    return {
        items: rows.slice(0, lim).map(shapePlaceRow),
        nextCursor: hasMore ? String(offset + lim) : null
    };
};

const getPlace = async (idOrSlug) => {
    const row = await catalogReadQueries.getPlaceByIdOrSlug(idOrSlug);
    if (!row) throw new AppError('Place not found', 404);
    const ancestors = (row.ancestors || []).map(place => ({
        id: place.id,
        slug: place.slug,
        kind: place.kind,
        name: { en: place.name_en, fr: place.name_fr }
    }));
    return {
        id: row.id,
        slug: row.slug,
        kind: row.kind,
        name: { en: row.name_en, fr: row.name_fr },
        type: { en: row.type_en, fr: row.type_fr },
        featured: row.featured === true,
        parent_id: row.parent_id,
        location: row.latitude == null ? null : {
            latitude: Number(row.latitude), longitude: Number(row.longitude),
            zoom: row.default_zoom == null ? null : Number(row.default_zoom)
        },
        ancestors,
        ...(row.featured_map_id ? { featured_map: featuredMap(row.featured_map_id) } : {}),
        children: (row.children || []).map(shapePlaceRow),
        dataset_count: Number(row.dataset_count) || 0,
        direct_dataset_count: Number(row.direct_dataset_count) || 0,
        mappable_dataset_count: Number(row.mappable_dataset_count) || 0
    };
};

const recentlyUnlocked = async (limit, place) => {
    const lim = clampLimit(limit, 6, 20);
    const rows = await catalogReadQueries.listRecentlyIngested(lim, place || null);
    return rows.map((r) => ({
        resource_id: r.resource_id,
        ingested_at: r.ingested_at,
        row_count: r.row_count === null || r.row_count === undefined ? null : Number(r.row_count),
        name: { en: r.name_en, fr: r.name_fr },
        format: r.format,
        dataset: {
            id: r.dataset_id,
            name: r.dataset_name,
            title: { en: r.dataset_title_en, fr: r.dataset_title_fr }
        }
    }));
};

const clampDays = (days, def, max) => {
    if (days === undefined || days === null) return def;
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1) throw new AppError('Invalid days', 400);
    return Math.min(n, max);
};

const popularResources = async ({ days, limit, place }) => {
    const d = clampDays(days, 7, 30);
    const lim = clampLimit(limit, 6, 20);
    const rows = await queryLogQueries.listPopularResources({ days: d, limit: lim, place: place || null });
    return rows.map((r) => ({
        resource_id: r.resource_id,
        hits: Number(r.hits),
        last_queried_at: r.last_queried_at,
        name: { en: r.name_en, fr: r.name_fr },
        format: r.format,
        dataset: {
            id: r.dataset_id,
            name: r.dataset_name,
            title: { en: r.dataset_title_en, fr: r.dataset_title_fr }
        }
    }));
};

const upstreamCache = createCache({ name: 'upstream-health', ttlMs: 60000, negativeTtlMs: 15000 });

const healthz = async () => {
    let db = true;
    try {
        await catalogReadQueries.pingDb();
    } catch {
        db = false;
    }
    let upstream;
    try {
        // The probe resolves null on failure (never throws): the cache only
        // negative-caches a resolved null, so a down CKAN is re-probed at most
        // once per negative window instead of on every health check.
        upstream = await upstreamCache.get('ping', async () => {
            try {
                await packageList({ limit: 1 });
                return true;
            } catch {
                return null;
            }
        });
    } catch {
        upstream = false;
    }
    upstream = upstream === true;
    return { ok: db && upstream, db, upstream };
};

const opsStatus = async () => {
    const JOB_MAX_AGE_HOURS = { full: 48, incremental: 2, 'query-log-prune': 48, evict: 48 };
    for (const source of configuredSources.filter(item => item.enabled !== false)) {
        JOB_MAX_AGE_HOURS['source:' + source.id] = Math.max(24, Number(source.syncIntervalHours) * 2 || 48);
    }
    const health = await catalogReadQueries.getJobHealth();
    const lastOkByJob = {};
    const latestAttemptByJob = {};
    const timeOf = value => {
        const time = new Date(value).getTime();
        return Number.isFinite(time) ? time : -Infinity;
    };
    for (const row of health.syncRows) {
        const name = ['municipal', 'source'].includes(row.kind) && row.source_id ? 'source:' + row.source_id : row.kind;
        // `municipal` was renamed to `source`. Both kinds can exist for the
        // same source in production history, so keep the newest row instead of
        // depending on PostgreSQL's unspecified GROUP BY result order.
        const current = lastOkByJob[name];
        if (current == null || (row.last_ok_at != null &&
            new Date(row.last_ok_at).getTime() > new Date(current).getTime())) {
            lastOkByJob[name] = row.last_ok_at;
        }
        const latestFinishedAt = row.latest_finished_at || row.last_ok_at;
        const latestOk = typeof row.latest_ok === 'boolean' ? row.latest_ok : row.last_ok_at != null;
        const latest = latestAttemptByJob[name];
        if (latestFinishedAt != null && (!latest ||
            timeOf(latestFinishedAt) > timeOf(latest.finishedAt) ||
            (timeOf(latestFinishedAt) === timeOf(latest.finishedAt) && latest.ok && !latestOk))) {
            latestAttemptByJob[name] = { finishedAt: latestFinishedAt, ok: latestOk };
        }
        if (name.startsWith('source:')) JOB_MAX_AGE_HOURS[name] = 48;
    }
    lastOkByJob.evict = health.evictLastOkAt;
    const evictLatestFinishedAt = health.evictLatestFinishedAt || health.evictLastOkAt;
    if (evictLatestFinishedAt != null) {
        latestAttemptByJob.evict = {
            finishedAt: evictLatestFinishedAt,
            ok: typeof health.evictLatestOk === 'boolean' ? health.evictLatestOk : health.evictLastOkAt != null
        };
    }
    const jobs = {};
    const now = Date.now();
    for (const [name, maxAgeHours] of Object.entries(JOB_MAX_AGE_HOURS)) {
        const lastOkAt = lastOkByJob[name];
        if (latestAttemptByJob[name] && latestAttemptByJob[name].ok === false) {
            jobs[name] = { last_ok_at: lastOkAt || null, status: 'failed' };
        } else if (lastOkAt === null || lastOkAt === undefined) {
            jobs[name] = { last_ok_at: null, status: 'pending' };
        } else {
            const lastOkTime = new Date(lastOkAt).getTime();
            const maxAgeMs = maxAgeHours * 3600 * 1000;
            if (now - lastOkTime > maxAgeMs) {
                jobs[name] = { last_ok_at: lastOkAt, status: 'stale' };
            } else {
                jobs[name] = { last_ok_at: lastOkAt, status: 'ok' };
            }
        }
    }
    const rawMaps = health.mapQueue || {};
    const oldestPendingMs = rawMaps.oldest_pending_at ? now - new Date(rawMaps.oldest_pending_at).getTime() : 0;
    const oldestRunningMs = rawMaps.oldest_running_at ? now - new Date(rawMaps.oldest_running_at).getTime() : 0;
    const mapStale = oldestPendingMs > 48 * 3600 * 1000 || oldestRunningMs > 10 * 60 * 1000;
    const maps = {
        pending: Number(rawMaps.pending) || 0,
        deferred: Number(rawMaps.deferred) || 0,
        running: Number(rawMaps.running) || 0,
        ready: Number(rawMaps.ready) || 0,
        skipped: Number(rawMaps.skipped) || 0,
        failed: Number(rawMaps.failed) || 0,
        retrying_sources: Number(rawMaps.retrying_sources) || 0,
        oldest_pending_at: rawMaps.oldest_pending_at || null,
        next_retry_at: rawMaps.next_retry_at || null,
        oldest_running_at: rawMaps.oldest_running_at || null,
        last_indexed_at: rawMaps.last_indexed_at || null,
        status: mapStale || Number(rawMaps.failed) > 0 || Number(rawMaps.retrying_sources) > 0
            ? (mapStale ? 'stale' : 'degraded') : 'ok'
    };
    const anyUnhealthyJob = Object.values(jobs).some(j => ['failed', 'stale'].includes(j.status));
    return {
        ok: !anyUnhealthyJob && !mapStale && maps.failed === 0 && maps.retrying_sources === 0,
        jobs, maps, preparations: health.preparations || { pending: 0, running: 0, failed_last_day: 0, completed_last_day: 0, oldest_pending_at: null }
    };
};

module.exports = {
    searchDatasets,
    searchFacets,
    normalizeDatasetSearch,
    startCatalogCountWarming,
    getDataset,
    datasetDetail,
    getResource,
    resourceDetail,
    getOrganization,
    listOrganizations,
    listSources,
    listPlaces,
    getPlace,
    getStats,
    healthz,
    computeQueryMode,
    ingestCapBytesFor,
    knownRecordCount,
    isIngestableFile,
    knownFieldCount,
    recentlyUnlocked,
    popularResources,
    opsStatus,
    shapeProvenance,
    shapePlaces
};
