jest.mock('../db/queryLogQueries', () => ({ logQueryHit: jest.fn(() => Promise.resolve()), listPopularResources: jest.fn(), countOlderThan: jest.fn(), pruneOlderThan: jest.fn() }));
jest.mock('../db/catalogReadQueries', () => ({
    searchDatasets: jest.fn(),
    getDatasetByIdOrName: jest.fn(),
    listResourcesForDataset: jest.fn(),
    getResourceById: jest.fn(),
    listOrganizations: jest.fn(),
    getOrganizationByName: jest.fn(),
    getStats: jest.fn(),
    pingDb: jest.fn(),
    getLastSyncTime: jest.fn(),
    listRecentlyIngested: jest.fn()
}));

jest.mock('../services/catalogFacets', () => ({ datasetFacets: jest.fn() }));

jest.mock('../services/ckanClient', () => ({
    packageList: jest.fn(),
    packageSearch: jest.fn(),
    packageShow: jest.fn(),
    organizationList: jest.fn(),
    datastoreSearch: jest.fn()
}));

const request = require('supertest');
const queries = require('../db/catalogReadQueries');
const facets = require('../services/catalogFacets');
const ckan = require('../services/ckanClient');
const app = require('../app');

function makeSearchRow(i) {
    return {
        id: 'id-' + i,
        name: 'name-' + i,
        title_en: 'Title ' + i,
        title_fr: 'Titre ' + i,
        metadata_modified: '2026-01-01T00:00:00Z',
        org_name: 'org',
        org_title_en: 'Org EN',
        org_title_fr: 'Org FR',
        resource_count: 3,
        queryable_count: 1
    };
}

describe('Catalog API', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('GET /api/v1/datasets returns the stable envelope and shaped items', async () => {
        queries.searchDatasets.mockResolvedValue([makeSearchRow(1), makeSearchRow(2)]);
        const res = await request(app).get('/api/v1/datasets?q=water');
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('data');
        expect(res.body).toHaveProperty('pagination');
        expect(res.body.pagination).toHaveProperty('nextCursor', null);
        expect(res.body.meta.source).toBe('canquery');
        // Collection responses can span publishers, so licence/upstream are
        // represented per item rather than falsely labelling the whole page.
        expect(res.body.meta.upstream).toBeNull();
        expect(res.body.meta.license).toBeNull();
        expect(res.body.data[0].title.en).toBe('Title 1');
        expect(res.body.data[0].organization.name).toBe('org');
        expect(res.body.data[0].queryable_count).toBe(1);
    });

    it('search params pass through and limit is clamped to 100', async () => {
        queries.searchDatasets.mockResolvedValue([]);
        await request(app).get('/api/v1/datasets?q=water&org=statcan&format=csv&keyword=health&limit=500');
        expect(queries.searchDatasets).toHaveBeenCalledWith({
            q: 'water',
            org: ['statcan'],
            format: ['CSV'],
            keyword: ['health'],
            place: undefined,
            source: undefined,
            mappable: null,
            level: undefined,
            queryable: null,
            sort: 'relevance',
            lang: 'en',
            limit: 101,
            offset: 0
        });
        expect(facets.datasetFacets).not.toHaveBeenCalled();
    });

    it('repeated filters match any value and are normalized before querying', async () => {
        queries.searchDatasets.mockResolvedValue([]);
        const res = await request(app).get('/api/v1/datasets?format=xlsx&format=CSV&format=csv&org=b&org=a&keyword=k&keyword=k'
            + '&source=s2&source=s1&level=municipal&level=federal&queryable=1&mappable=true&sort=title&lang=fr');
        expect(res.status).toBe(200);
        expect(queries.searchDatasets).toHaveBeenCalledWith(expect.objectContaining({
            format: ['CSV', 'XLSX'], org: ['a', 'b'], keyword: ['k'], source: ['s1', 's2'],
            level: ['federal', 'municipal'], queryable: true, mappable: true, sort: 'title', lang: 'fr'
        }));
        expect(res.body.meta).not.toHaveProperty('total');
        expect(res.body.meta).not.toHaveProperty('facets');
    });

    it.each([
        ['format=' + Array.from({ length: 21 }, (_, i) => 'F' + i).join('&format='), 'Too many format values'],
        ['org=' + 'x'.repeat(201), 'Query parameter too long'],
        ['level=national', 'Invalid level'],
        ['sort=newest', 'Invalid sort'],
        ['queryable=false', 'Invalid queryable'],
        ['facets=yes', 'Invalid facets']
    ])('rejects %s', async (query, error) => {
        const res = await request(app).get('/api/v1/datasets?' + query);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe(error);
        expect(queries.searchDatasets).not.toHaveBeenCalled();
    });

    it('facets=1 adds the total and counts without changing meta.search', async () => {
        queries.searchDatasets.mockResolvedValue([makeSearchRow(1)]);
        const counts = { level: [{ value: 'federal', count: 3 }], access: [{ value: 'queryable', count: 1 }, { value: 'mappable', count: 0 }],
            organization: [], source: [], format: [{ value: 'CSV', count: 2 }], keyword: [] };
        facets.datasetFacets.mockResolvedValue({ total: 3, facets: counts });
        const res = await request(app).get('/web-api/v1/datasets?facets=1&format=CSV&lang=fr');
        expect(res.status).toBe(200);
        expect(facets.datasetFacets).toHaveBeenCalledWith(expect.objectContaining({ format: ['CSV'], lang: 'fr', sort: 'relevance' }));
        expect(res.body.meta.total).toBe(3);
        expect(res.body.meta.facets).toEqual(counts);
        expect(res.body.meta.search).toEqual({ query: '', suggestions: [] });
    });

    it('the website can request counts on their own without stealing a dataset slug', async () => {
        const path = '/web-api/v1/datasets/search/facets';
        const result = { total: 2, facets: { format: [{ value: 'CSV', count: 2 }] } };
        facets.datasetFacets.mockResolvedValueOnce(result);
        const response = await request(app).get(path + '?q=%20parks%20&format=pdf&format=csv&format=CSV&lang=fr&queryable=true');
        expect(response.status).toBe(200);
        expect(response.body.data).toEqual(result);
        expect(facets.datasetFacets).toHaveBeenCalledWith(expect.objectContaining({
            q: 'parks', format: ['CSV', 'PDF'], lang: 'fr', queryable: true
        }));
        expect(queries.searchDatasets).not.toHaveBeenCalled();
        expect(queries.getDatasetByIdOrName).not.toHaveBeenCalled();
        await request(app).get('/api/v1/datasets/search/facets').expect(404);
        queries.getDatasetByIdOrName.mockResolvedValueOnce(null);
        await request(app).get('/web-api/v1/datasets/facets').expect(404);
        expect(queries.getDatasetByIdOrName).toHaveBeenCalledWith('facets');
    });

    it('validates standalone counts and makes unavailable counts retryable immediately', async () => {
        const path = '/web-api/v1/datasets/search/facets';
        await request(app).get(path + '?queryable=no').expect(400);
        await request(app).get(path + '?level=unknown').expect(400);
        await request(app).get(path + '?q=' + 'x'.repeat(201)).expect(400);
        await request(app).get(path + '?' + 'org=a&'.repeat(21)).expect(400);
        expect(facets.datasetFacets).not.toHaveBeenCalled();
        facets.datasetFacets.mockResolvedValueOnce(null);
        const response = await request(app).get(path).expect(200);
        expect(response.body.data).toBeNull();
        expect(response.headers['cache-control']).toBe('no-store');
    });

    it('unavailable counts still return the page', async () => {
        queries.searchDatasets.mockResolvedValue([makeSearchRow(1)]);
        facets.datasetFacets.mockResolvedValue(null);
        const res = await request(app).get('/api/v1/datasets?facets=true');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(1);
        expect(res.body.meta.total).toBeNull();
        expect(res.body.meta.facets).toBeNull();
    });

    it('returns nextCursor when there are more rows', async () => {
        queries.searchDatasets.mockResolvedValue([makeSearchRow(1), makeSearchRow(2), makeSearchRow(3)]);
        const res = await request(app).get('/api/v1/datasets?limit=2');
        expect(res.body.data).toHaveLength(2);
        expect(res.body.pagination.nextCursor).toBe('2');
    });

    it('invalid cursor is a 400', async () => {
        const res = await request(app).get('/api/v1/datasets?cursor=abc');
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Invalid cursor');
    });

    it('GET /api/v1/datasets/:idOrName 404s on unknown dataset', async () => {
        queries.getDatasetByIdOrName.mockResolvedValue(null);
        const res = await request(app).get('/api/v1/datasets/nope');
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('Dataset not found');
    });

    it('GET /api/v1/datasets/:idOrName tags resource query modes', async () => {
        queries.getDatasetByIdOrName.mockResolvedValue({
            id: 'd1',
            name: 'd1',
            title_en: 'T',
            title_fr: null,
            notes_en: null,
            notes_fr: null,
            keywords_en: [],
            keywords_fr: [],
            metadata_modified: null,
            org_name: null
        });
        queries.listResourcesForDataset.mockResolvedValue([
            { id: 'r1', dataset_id: 'd1', name_en: 'a', name_fr: null, format: 'CSV', url: 'u', size_bytes: null, datastore_active: true, language: null, last_modified: null, ingest_status: null },
            { id: 'r2', dataset_id: 'd1', name_en: 'b', name_fr: null, format: 'CSV', url: 'u', size_bytes: '1000', datastore_active: false, language: null, last_modified: null, ingest_status: 'ready', ingested_row_count: '5', ingested_at: '2026-01-01' },
            { id: 'r3', dataset_id: 'd1', name_en: 'c', name_fr: null, format: 'CSV', url: 'u', size_bytes: '999999999999', datastore_active: false, language: null, last_modified: null, ingest_status: null },
            { id: 'r4', dataset_id: 'd1', name_en: 'd', name_fr: null, format: 'PDF', url: 'u', size_bytes: null, datastore_active: false, language: null, last_modified: null, ingest_status: null },
            { id: 'r5', dataset_id: 'd1', name_en: 'e', name_fr: null, format: 'XLSX', url: 'u', size_bytes: '1048576', datastore_active: false, language: null, last_modified: null, ingest_status: null },
            { id: 'r6', dataset_id: 'd1', name_en: 'f', name_fr: null, format: 'XLSX', url: 'u', size_bytes: String(25 * 1024 * 1024), datastore_active: false, language: null, last_modified: null, ingest_status: null },
            { id: 'r7', dataset_id: 'd1', name_en: 'g', name_fr: null, format: 'XLS', url: 'u', size_bytes: null, datastore_active: false, language: null, last_modified: null, ingest_status: null },
            { id: 'r8', dataset_id: 'd1', name_en: 'h', name_fr: null, format: 'CSV', url: 'u', size_bytes: null, raw: { record_count: 1000001 }, datastore_active: false, language: null, last_modified: null, ingest_status: null },
            { id: 'r9', dataset_id: 'd1', name_en: 'i', name_fr: null, format: 'CSV', url: 'u', size_bytes: null, raw: { field_count: 121 }, datastore_active: false, language: null, last_modified: null, ingest_status: null },
            {
                id: 'r10', dataset_id: 'd1', name_en: 'j', name_fr: null,
                format: 'CSV', url: 'u', size_bytes: null, datastore_active: false,
                language: null, last_modified: null, ingest_status: null,
                map_provider: 'pmtiles', map_geometry_type: 'point',
                map_extent: [-114.2, 50.9, -113.9, 51.2], map_fields: [],
                map_indexed_at: '2026-08-26T00:00:00Z',
                map_source_version: 'a'.repeat(64), map_tile_min_zoom: 0,
                map_tile_max_zoom: 16, map_tile_layer: 'features'
            }
        ]);
        const res = await request(app).get('/api/v1/datasets/d1');
        expect(res.status).toBe(200);
        const modes = res.body.data.resources.map(r => r.query_mode);
        expect(modes).toEqual(['datastore', 'ingested', 'file-only', 'file-only', 'ingestable', 'file-only', 'ingestable', 'file-only', 'file-only', 'ingestable']);
        // Relative catalogue URLs are resolved to absolute so the client's links work.
        expect(res.body.data.resources[0].url).toBe('https://open.canada.ca/u');
        expect(res.body.data.resources[9].map).toEqual(expect.objectContaining({
            provider: 'pmtiles', version: 'a'.repeat(64), min_zoom: 0,
            max_zoom: 16, layer: 'features',
            tiles: '/api/v1/resources/r10/map/tiles/' + 'a'.repeat(64) + '/{z}/{x}/{y}.pbf'
        }));
    });

    it('GET /api/v1/resources/:id adds the parent publisher without changing resource fields', async () => {
        queries.getResourceById.mockResolvedValue({
            id: 'r1', dataset_id: 'd1', dataset_name: 'roads', dataset_title_en: 'Roads',
            name_en: 'Road lines', format: 'GEOJSON', url: 'https://example.test/roads.geojson',
            size_bytes: '1024', datastore_active: false, language: null, last_modified: null,
            org_name: 'city-works', org_title_en: 'City Works', org_title_fr: null,
            provenance_sources: [], places: []
        });
        const res = await request(app).get('/api/v1/resources/r1');
        expect(res.status).toBe(200);
        expect(res.body.data.name.en).toBe('Road lines');
        expect(res.body.data.dataset.organization).toEqual({
            name: 'city-works', title: { en: 'City Works', fr: null }
        });
    });

    it('GET /api/v1/stats wraps totals in the envelope', async () => {
        queries.getStats.mockResolvedValue({
            datasets: 10,
            resources: 20,
            datastore_active_resources: 3,
            ingested_resources: 2,
            store_bytes: '1234',
            organizations: 4
        });
        const res = await request(app).get('/api/v1/stats');
        expect(res.status).toBe(200);
        expect(res.body.data.store_bytes).toBe(1234);
        expect(res.body.meta.source).toBe('canquery');
    });

    it('GET /api/v1/organizations/:name returns capability counts and place context', async () => {
        queries.getOrganizationByName.mockResolvedValue({
            id: 'o1', name: 'city-works', title_en: 'City Works', title_fr: 'Travaux municipaux',
            dataset_count: '23', queryable_dataset_count: '4', mappable_dataset_count: '8',
            metadata_modified: '2026-08-30T00:00:00Z',
            place_id: 'p1', place_slug: 'example-on', place_name_en: 'Example', place_name_fr: 'Exemple'
        });
        const res = await request(app).get('/api/v1/organizations/city-works');
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual(expect.objectContaining({
            id: 'o1', name: 'city-works', dataset_count: 23,
            queryable_dataset_count: 4, mappable_dataset_count: 8
        }));
        expect(res.body.data.place).toEqual(expect.objectContaining({ slug: 'example-on' }));
    });

    it('GET /api/v1/organizations/:name returns 404 for an unknown publisher', async () => {
        queries.getOrganizationByName.mockResolvedValue(null);
        const res = await request(app).get('/api/v1/organizations/unknown');
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('Organization not found');
    });

    it('healthz reports ok when db and upstream are reachable', async () => {
        queries.pingDb.mockResolvedValue(true);
        ckan.packageList.mockResolvedValue(['x']);
        const res = await request(app).get('/healthz');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ok: true, db: true, upstream: true });
    });

    it('disallowed origin gets a 403', async () => {
        const res = await request(app).get('/api/v1/stats').set('Origin', 'https://evil.example.com');
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('Origin not allowed');
    });

    it('does not trust a reflected Host header as a CORS origin', async () => {
        const res = await request(app).get('/api/v1/stats')
            .set('Host', 'evil.example.com')
            .set('X-Forwarded-Proto', 'https')
            .set('Origin', 'https://evil.example.com');
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('Origin not allowed');
    });
});

it('returns spelling suggestions only on an empty first page while retaining the selected place', async () => {
    queries.searchDatasets.mockResolvedValue([]);
    const first = await request(app).get('/api/v1/datasets?q=playgrouds&place=toronto-on');
    expect(first.body.meta.search).toEqual({ query: 'playgrouds', suggestions: ['playgrounds'] });
    expect(queries.searchDatasets).toHaveBeenLastCalledWith(expect.objectContaining({ place: 'toronto-on', q: 'playgrouds' }));
    const later = await request(app).get('/api/v1/datasets?q=playgrouds&cursor=20');
    expect(later.body.meta.search.suggestions).toEqual([]);
});
