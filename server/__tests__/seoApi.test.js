jest.mock('../db/snapshotRead', () => ({ withSnapshot: async (_id, callback) => callback(), snapshotDb: () => require('../db/pool') }));
jest.mock('../db/catalogReadQueries', () => ({
    searchDatasets: jest.fn(),
    getDatasetByIdOrName: jest.fn(),
    listResourcesForDataset: jest.fn(),
    getResourceById: jest.fn(),
    listOrganizations: jest.fn(),
    listPlaces: jest.fn(),
    getOrganizationByName: jest.fn(),
    getStats: jest.fn(),
    countSitemapDatasets: jest.fn(),
    listDatasetSitemap: jest.fn(),
    countSitemapResources: jest.fn(),
    listResourceSitemap: jest.fn(),
    listNoindexResourceSitemap: jest.fn(),
    listShownNoindexDatasets: jest.fn(),
    listPolicyNoindexDatasets: jest.fn(),
    listPolicyNoindexResources: jest.fn(),
    listPlaceSitemap: jest.fn(),
    listOrganizationSitemap: jest.fn(),
    getCatalogLastModified: jest.fn(),
    listDatasetSitemapChunkLastmods: jest.fn(),
    listResourceSitemapChunkLastmods: jest.fn(),
    listTopDownloadLinks: jest.fn(),
    getPlaceByIdOrSlug: jest.fn(),
    pingDb: jest.fn(),
    getLastSyncTime: jest.fn(),
    listRecentlyIngested: jest.fn(),
    getJobHealth: jest.fn(),
}));
jest.mock('../services/catalogFacets', () => ({ datasetFacets: jest.fn(), refreshDatasetFacets: jest.fn(), startFacetWarming: jest.fn() }));
jest.mock('../services/ckanClient', () => ({ packageList: jest.fn(), packageSearch: jest.fn(), packageShow: jest.fn(), organizationList: jest.fn(), datastoreSearch: jest.fn() }));
jest.mock('../db/storeQueries', () => ({ queryStoreTable: jest.fn(), aggregateStoreTable: jest.fn(), touchLastAccessed: jest.fn(() => Promise.resolve()), TABLE_NAME_RE: /^r_[0-9a-f_]+$/ }));
jest.mock('../db/queryLogQueries', () => ({ logQueryHit: jest.fn(() => Promise.resolve()), listPopularResources: jest.fn(), countOlderThan: jest.fn(), pruneOlderThan: jest.fn() }));
jest.mock('../db/rowSampleQueries', () => ({ getResourceRowSample: jest.fn() }));

const request = require('supertest');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const catalogRead = require('../db/catalogReadQueries');
const store = require('../db/storeQueries');
const queryLog = require('../db/queryLogQueries');
const rowSampleQueries = require('../db/rowSampleQueries');
const { resourceVersion } = require('../services/resourceVersion');
const app = require('../app');
const { serveSpa, resolvePage, resolveMeta, injectAnalytics } = require('../controllers/spaController');
const { resetSitemapCache } = require('../controllers/sitemapController');
const catalogReadCache = require('../services/catalogReadCache');
const { listArticles } = require('../services/blogContent');
const { alwaysIndexableDatasetIds, policySince } = require('../services/indexPolicy');

// Who the policy's noindex tag names is a deployment's choice (INDEX_POLICY_ENGINES,
// which app.js also takes from server/.env). These tests describe the default,
// whatever the machine that runs them has set.
const ENGINES_SETTING = process.env.INDEX_POLICY_ENGINES;
beforeAll(() => { delete process.env.INDEX_POLICY_ENGINES; });
afterAll(() => {
    if (ENGINES_SETTING === undefined) delete process.env.INDEX_POLICY_ENGINES; else process.env.INDEX_POLICY_ENGINES = ENGINES_SETTING;
});

// The recrawl files of the index policy last 90 days from the policy's date
// (the one the controller read at load, INDEX_POLICY_SINCE included). Every
// sitemap test sets the clock instead of trusting today's date: after those 90
// days the same requests read different lists.
const POLICY_SINCE = policySince();
const DAY_MS = 24 * 60 * 60 * 1000;
const atPolicyDay = async (day, run) => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(POLICY_SINCE) + day * DAY_MS);
    try {
        return await run();
    } finally {
        clock.mockRestore();
    }
};
// For a describe block: every test runs on the policy's first day.
const onPolicyDayOne = () => {
    let clock;
    beforeEach(() => { clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(POLICY_SINCE) + DAY_MS); });
    afterEach(() => clock.mockRestore());
};

beforeEach(() => {
    jest.resetAllMocks();
    resetSitemapCache();
    catalogReadCache.clear();
    catalogRead.searchDatasets.mockResolvedValue([]);
    catalogRead.listOrganizations.mockResolvedValue([]);
    catalogRead.listPlaces.mockResolvedValue([]);
    catalogRead.listNoindexResourceSitemap.mockResolvedValue([]);
    catalogRead.listShownNoindexDatasets.mockResolvedValue([]);
    catalogRead.listPolicyNoindexDatasets.mockResolvedValue([]);
    catalogRead.listPolicyNoindexResources.mockResolvedValue([]);
    rowSampleQueries.getResourceRowSample.mockResolvedValue(null);
});

const newestGuideUpdate = () => ['en', 'fr'].flatMap(lang => listArticles({ lang })).map(article => article.updated).sort().at(-1);

describe('template path', () => {
    it('redirects the raw SPA template to the homepage', async () => {
        for (const path of ['/index.html', '/index.htm']) {
            const res = await request(app).get(path);
            expect(res.status).toBe(301);
            expect(res.headers.location).toBe('/');
            expect(res.headers['cache-control']).toBe('public, max-age=3600');
        }
    });
});

describe('robots.txt', () => {
    it('allows content reads, disallows preparation writes, render extras, CSV exports, whole-table reads and chart scans, and points at the sitemap index', async () => {
        const res = await request(app).get('/robots.txt');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/text\/plain/);
        expect(res.text).toContain('User-agent: *');
        expect(res.text).toContain('Allow: /\n');
        expect(res.text).toContain('Sitemap: https://canquery.com/sitemap.xml');
        expect(res.text.split('\n').filter(line => line.startsWith('Disallow:'))).toEqual([
            'Disallow: /web-api/v1/resources/*/prepare',
            'Disallow: /web-api/v1/resources/*/ingest',
            'Disallow: /web-api/v1/resources/*/activity',
            'Disallow: /api/v1/resources/*/prepare',
            'Disallow: /api/v1/resources/*/ingest',
            'Disallow: /api/v1/resources/*/activity',
            'Disallow: /api/send',
            'Disallow: /web-api/v1/repo',
            'Disallow: /api/v1/repo',
            'Disallow: /web-api/v1/resources/*/query.csv',
            'Disallow: /api/v1/resources/*/query.csv',
            'Disallow: /web-api/v1/resources/*/rows',
            'Disallow: /web-api/v1/resources/*/charts'
        ]);
        // Specific rules precede Allow for crawlers that apply the first matching line.
        expect(res.text.indexOf('Disallow: /web-api/v1/resources/*/rows')).toBeLessThan(res.text.indexOf('Allow: /'));
        expect(res.headers['x-robots-tag']).toBeUndefined();
    });
});

describe('sitemap index', () => {
    onPolicyDayOne();
    const noRows = () => {
        catalogRead.listDatasetSitemapChunkLastmods.mockResolvedValue([]);
        catalogRead.listResourceSitemapChunkLastmods.mockResolvedValue([]);
        catalogRead.listPlaceSitemap.mockResolvedValue([]);
        catalogRead.listOrganizationSitemap.mockResolvedValue([]);
    };

    it('lists one chunk per 25k indexable datasets and resources, each dated by the newest change it holds', async () => {
        catalogRead.countSitemapDatasets.mockResolvedValue(30000);
        catalogRead.countSitemapResources.mockResolvedValue(26000);
        catalogRead.getCatalogLastModified.mockResolvedValue('2026-10-01T00:00:00Z');
        catalogRead.listDatasetSitemapChunkLastmods.mockResolvedValue([
            { chunk: 1, lastmod: '2026-09-01T00:00:00Z' }, { chunk: 2, lastmod: '2026-10-01T00:00:00Z' }]);
        catalogRead.listResourceSitemapChunkLastmods.mockResolvedValue([
            { chunk: 1, lastmod: '2026-08-15T00:00:00Z' }, { chunk: 2, lastmod: null }]);
        catalogRead.listPlaceSitemap.mockResolvedValue([
            { slug: 'oshawa-on', metadata_modified: '2026-08-01T00:00:00Z' }, { slug: 'ottawa-on', metadata_modified: '2026-09-20T00:00:00Z' }]);
        catalogRead.listOrganizationSitemap.mockResolvedValue([{ name: 'city-works', metadata_modified: '2026-07-30T00:00:00Z' }]);
        const res = await request(app).get('/sitemap.xml');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/xml/);
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-pages.xml</loc>');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-places.xml</loc><lastmod>2026-09-20T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-organizations.xml</loc><lastmod>2026-07-30T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-blog.xml</loc><lastmod>' + newestGuideUpdate() + '</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-datasets-1.xml</loc><lastmod>2026-09-01T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-datasets-2.xml</loc><lastmod>2026-10-01T00:00:00.000Z</lastmod>');
        expect(res.text).not.toContain('sitemap-datasets-3.xml');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-resources-1.xml</loc><lastmod>2026-08-15T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-resources-2.xml</loc></sitemap>');
        expect(res.text).not.toContain('sitemap-resources-3.xml');
        // Guide and hub datasets are indexable whatever their files offer; their ids go with every dataset read.
        expect(alwaysIndexableDatasetIds().length).toBeGreaterThan(2);
        expect(catalogRead.countSitemapDatasets).toHaveBeenCalledWith({ ids: alwaysIndexableDatasetIds() });
        expect(catalogRead.listDatasetSitemapChunkLastmods).toHaveBeenCalledWith({ pageSize: 25000, ids: alwaysIndexableDatasetIds() });
        expect(catalogRead.listResourceSitemapChunkLastmods).toHaveBeenCalledWith(25000);
        // The hub file is as new as the newest of the catalogue and the guides.
        const pagesDate = [new Date('2026-10-01T00:00:00Z'), new Date(newestGuideUpdate())].sort((a, b) => b - a)[0];
        const expected = pagesDate.toISOString() === '2026-10-01T00:00:00.000Z' ? '2026-10-01T00:00:00.000Z' : newestGuideUpdate();
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-pages.xml</loc><lastmod>' + expected + '</lastmod>');
    });

    it('omits empty dataset and resource chunks, and omits lastmod when unknown', async () => {
        noRows();
        catalogRead.countSitemapDatasets.mockResolvedValue(0);
        catalogRead.countSitemapResources.mockResolvedValue(0);
        catalogRead.getCatalogLastModified.mockResolvedValue(null);
        const res = await request(app).get('/sitemap.xml');
        // A chunk file with no page answers 404, so the index does not name one.
        expect(res.text).not.toContain('sitemap-datasets-1.xml');
        expect(res.text).not.toContain('sitemap-resources-1.xml');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-pages.xml</loc>');
        resetSitemapCache();
        catalogRead.countSitemapDatasets.mockResolvedValue(1);
        expect((await request(app).get('/sitemap.xml')).text).toContain('<loc>https://canquery.com/sitemap-datasets-1.xml</loc></sitemap>');
    });

    it('reads the counts and the change dates once per hour instead of on every request', async () => {
        noRows();
        catalogRead.countSitemapDatasets.mockResolvedValue(10);
        catalogRead.countSitemapResources.mockResolvedValue(10);
        catalogRead.getCatalogLastModified.mockResolvedValue('2026-10-01T00:00:00Z');
        const first = await request(app).get('/sitemap.xml');
        const second = await request(app).get('/sitemap.xml');
        await request(app).get('/sitemap-pages.xml');
        await request(app).get('/sitemap-places.xml');
        await request(app).get('/sitemap-organizations.xml');
        expect(second.text).toBe(first.text);
        expect(catalogRead.countSitemapResources).toHaveBeenCalledTimes(1);
        expect(catalogRead.countSitemapDatasets).toHaveBeenCalledTimes(1);
        expect(catalogRead.getCatalogLastModified).toHaveBeenCalledTimes(1);
        expect(catalogRead.listResourceSitemapChunkLastmods).toHaveBeenCalledTimes(1);
        expect(catalogRead.listPlaceSitemap).toHaveBeenCalledTimes(1);
        expect(catalogRead.listOrganizationSitemap).toHaveBeenCalledTimes(1);
    });

    it('lists the noindex pages Google still shows while there are any, dated by the newest entry', async () => {
        noRows();
        catalogRead.countSitemapDatasets.mockResolvedValue(10);
        catalogRead.countSitemapResources.mockResolvedValue(10);
        catalogRead.getCatalogLastModified.mockResolvedValue('2026-10-01T00:00:00Z');
        catalogRead.listNoindexResourceSitemap.mockResolvedValue([
            { id: 'r1', lastmod: '2026-10-17T04:41:02Z' }, { id: 'r2', lastmod: '2026-10-20T00:00:00Z' }]);
        const res = await request(app).get('/sitemap.xml');
        expect(res.text).toContain('<loc>https://canquery.com/sitemap-noindex-resources.xml</loc><lastmod>2026-10-20T00:00:00.000Z</lastmod>');
        expect(catalogRead.listNoindexResourceSitemap).toHaveBeenCalledWith({
            pagePrefix: 'https://canquery.com/resources/', days: 28, since: '2026-10-17T04:41:02Z', limit: 50000 });
    });

    it('leaves the noindex file out when the list is empty or cannot be read', async () => {
        noRows();
        catalogRead.countSitemapDatasets.mockResolvedValue(10);
        catalogRead.countSitemapResources.mockResolvedValue(10);
        catalogRead.getCatalogLastModified.mockResolvedValue('2026-10-01T00:00:00Z');
        expect((await request(app).get('/sitemap.xml')).text).not.toContain('sitemap-noindex-resources.xml');
        resetSitemapCache();
        catalogRead.listNoindexResourceSitemap.mockRejectedValue(new Error('private database detail'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const res = await request(app).get('/sitemap.xml');
            expect(res.status).toBe(200);
            expect(res.text).toContain('<loc>https://canquery.com/sitemap-datasets-1.xml</loc>');
            expect(res.text).not.toContain('sitemap-noindex-resources.xml');
            expect(log).toHaveBeenCalledWith('Sitemap noindex list unavailable:', 'private database detail');
        } finally {
            log.mockRestore();
        }
    });

    it('does not keep an index built without a recrawl list: the files are back as soon as the list reads again', async () => {
        noRows();
        catalogRead.countSitemapDatasets.mockResolvedValue(10);
        catalogRead.countSitemapResources.mockResolvedValue(10);
        catalogRead.getCatalogLastModified.mockResolvedValue('2026-10-01T00:00:00Z');
        catalogRead.listPolicyNoindexResources.mockResolvedValue([{ id: 'r1', lastmod: '2026-11-17T00:00:00Z' }]);
        catalogRead.listPolicyNoindexDatasets.mockRejectedValueOnce(new Error('private database detail'))
            .mockResolvedValue([{ id: 'd1', name: 'roads', lastmod: '2026-11-17T00:00:00Z' }]);
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const first = await request(app).get('/sitemap.xml');
            expect(first.status).toBe(200);
            expect(first.text).not.toContain('sitemap-noindex-datasets-1.xml');
            expect(first.text).toContain('sitemap-noindex-resources-1.xml');
            // Not held for an hour by a crawler or a cache in front either.
            expect(first.headers['cache-control']).toBe('public, max-age=60');
            const second = await request(app).get('/sitemap.xml');
            expect(second.text).toContain('<loc>https://canquery.com/sitemap-noindex-datasets-1.xml</loc>');
            expect(second.headers['cache-control']).toBe('public, max-age=3600');
            // A complete index is kept: the third request reads nothing.
            const reads = catalogRead.countSitemapDatasets.mock.calls.length;
            expect((await request(app).get('/sitemap.xml')).text).toBe(second.text);
            expect(catalogRead.countSitemapDatasets).toHaveBeenCalledTimes(reads);
        } finally {
            log.mockRestore();
        }
    });

    it('tells crawlers to retry when the catalogue cannot be read, without leaking the error', async () => {
        catalogRead.countSitemapDatasets.mockResolvedValue(10);
        catalogRead.countSitemapResources.mockRejectedValue(new Error('private database detail'));
        catalogRead.listPlaceSitemap.mockRejectedValue(new Error('private database detail'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            for (const path of ['/sitemap.xml', '/sitemap-places.xml']) {
                const res = await request(app).get(path);
                expect(res.status).toBe(503);
                expect(res.headers['retry-after']).toBe('60');
                expect(res.headers['cache-control']).toBe('no-store');
                expect(res.headers['content-type']).toMatch(/text\/plain/);
                expect(res.text).not.toContain('private database detail');
            }
        } finally {
            log.mockRestore();
        }
    });
});

describe('pages sitemap', () => {
    it('includes the home and section hubs, dating the catalogue hubs only', async () => {
        catalogRead.getCatalogLastModified.mockResolvedValue('2026-10-01T00:00:00Z');
        const res = await request(app).get('/sitemap-pages.xml');
        expect(res.status).toBe(200);
        expect(res.text).toContain('<loc>https://canquery.com/</loc>\n    <lastmod>2026-10-01T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/datasets</loc>\n    <lastmod>2026-10-01T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/places</loc>\n    <lastmod>2026-10-01T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/insights</loc>\n    <lastmod>2026-10-01T00:00:00.000Z</lastmod>');
        expect(res.text).toMatch(/<loc>https:\/\/canquery\.com\/docs<\/loc>\n\s+<changefreq>/);
        expect(res.text).toMatch(/<loc>https:\/\/canquery\.com\/about<\/loc>\n\s+<changefreq>/);
        expect(res.text).toContain('<loc>https://canquery.com/privacy</loc>');
        expect(res.text).toContain('<loc>https://canquery.com/faq</loc>');
        expect(res.text).not.toMatch(/\/account|\/signup|\/api\/v1/);
    });
});

describe('analytics configuration injection', () => {
    const template = '<head><!-- analytics:config --></head>';

    it('injects only a valid website id into the static bootstrap marker', () => {
        const id = '123e4567-e89b-42d3-a456-426614174000';
        expect(injectAnalytics(template, id)).toContain('content="' + id + '"');
        expect(injectAnalytics(template, '" /><script>bad</script>')).toBe('<head></head>');
    });

    it('accepts UUIDv7 website ids generated by the analytics service', () => {
        const id = '01a02c60-cd0a-77f4-8680-7e9e317534a1';
        expect(injectAnalytics(template, id)).toContain('content="' + id + '"');
    });

    it('removes the marker when analytics is not configured', () => {
        expect(injectAnalytics(template, '')).toBe('<head></head>');
    });
});

describe('dataset sitemap chunk', () => {
    it('emits a url per dataset using its slug + lastmod, id as fallback', async () => {
        catalogRead.listDatasetSitemap.mockResolvedValue([
            { id: 'd1', name: 'water-quality', lastmod: '2026-01-02T00:00:00Z' },
            { id: 'd2', name: null, lastmod: null },
        ]);
        const res = await request(app).get('/sitemap-datasets-1.xml');
        expect(res.status).toBe(200);
        expect(catalogRead.listDatasetSitemap).toHaveBeenCalledWith({ limit: 25000, offset: 0, ids: alwaysIndexableDatasetIds() });
        expect(res.text).toContain('<loc>https://canquery.com/datasets/water-quality</loc>');
        expect(res.text).toContain('<lastmod>2026-01-02T00:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/datasets/d2</loc>');
    });

    it('computes the offset from the chunk number', async () => {
        catalogRead.listDatasetSitemap.mockResolvedValue([{ id: 'd9', name: 'x', lastmod: null }]);
        await request(app).get('/sitemap-datasets-3.xml');
        expect(catalogRead.listDatasetSitemap).toHaveBeenCalledWith({ limit: 25000, offset: 50000, ids: alwaysIndexableDatasetIds() });
    });

    it('404s past the last chunk', async () => {
        catalogRead.listDatasetSitemap.mockResolvedValue([]);
        const res = await request(app).get('/sitemap-datasets-99.xml');
        expect(res.status).toBe(404);
    });
});

describe('resource sitemap chunk', () => {
    it('emits canonical resource urls with the file or dataset change date', async () => {
        catalogRead.listResourceSitemap.mockResolvedValue([
            { id: 'r1', lastmod: '2026-08-27T12:00:00Z' },
            { id: 'r/2', lastmod: null }
        ]);
        const res = await request(app).get('/sitemap-resources-1.xml');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/xml/);
        expect(catalogRead.listResourceSitemap).toHaveBeenCalledWith({ limit: 25000, offset: 0 });
        expect(res.text).toContain('<loc>https://canquery.com/resources/r1</loc>');
        expect(res.text).toContain('<lastmod>2026-08-27T12:00:00.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/resources/r%2F2</loc>');
    });

    it('computes chunk offsets and 404s beyond the current resource set', async () => {
        catalogRead.listResourceSitemap
            .mockResolvedValueOnce([{ id: 'r9', lastmod: null }])
            .mockResolvedValueOnce([]);
        await request(app).get('/sitemap-resources-3.xml');
        expect(catalogRead.listResourceSitemap).toHaveBeenNthCalledWith(1, {
            limit: 25000,
            offset: 50000
        });
        const res = await request(app).get('/sitemap-resources-99.xml');
        expect(res.status).toBe(404);
    });

    it('builds each chunk once an hour and serves the same bytes, but rereads a chunk past the end', async () => {
        catalogRead.listResourceSitemap.mockResolvedValueOnce([{ id: 'r1', lastmod: null }]).mockResolvedValue([]);
        const first = await request(app).get('/sitemap-resources-1.xml');
        const second = await request(app).get('/sitemap-resources-1.xml');
        expect(second.status).toBe(200);
        expect(second.text).toBe(first.text);
        expect(second.headers['cache-control']).toBe('public, max-age=3600');
        expect(catalogRead.listResourceSitemap).toHaveBeenCalledTimes(1);
        expect((await request(app).get('/sitemap-resources-2.xml')).status).toBe(404);
        expect((await request(app).get('/sitemap-resources-2.xml')).status).toBe(404);
        expect(catalogRead.listResourceSitemap).toHaveBeenCalledTimes(3);
    });

    it('rejects malformed chunk numbers without querying the catalogue', async () => {
        const res = await request(app).get('/sitemap-resources-1x.xml');
        expect(res.status).toBe(404);
        expect(catalogRead.listResourceSitemap).not.toHaveBeenCalled();
    });
});

describe('noindex resource sitemap', () => {
    onPolicyDayOne();
    it('lists the noindex resource pages Google still shows with the date their pages changed', async () => {
        catalogRead.listNoindexResourceSitemap.mockResolvedValue([
            { id: 'r1', lastmod: '2026-10-17T04:41:02Z' }, { id: 'r/2', lastmod: '2026-10-21T08:00:00Z' }]);
        const res = await request(app).get('/sitemap-noindex-resources.xml');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/xml/);
        expect(res.headers['cache-control']).toBe('public, max-age=3600');
        expect(res.text).toContain('<loc>https://canquery.com/resources/r1</loc>\n    <lastmod>2026-10-17T04:41:02.000Z</lastmod>');
        expect(res.text).toContain('<loc>https://canquery.com/resources/r%2F2</loc>\n    <lastmod>2026-10-21T08:00:00.000Z</lastmod>');
        expect(res.text).not.toContain('<changefreq>');
        // Built once an hour, like the other files.
        expect((await request(app).get('/sitemap-noindex-resources.xml')).text).toBe(res.text);
        expect(catalogRead.listNoindexResourceSitemap).toHaveBeenCalledTimes(1);
    });

    it('serves a valid empty file once Google has let every page go', async () => {
        const res = await request(app).get('/sitemap-noindex-resources.xml');
        expect(res.status).toBe(200);
        expect(res.text).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n\n</urlset>\n');
    });

    it('tells crawlers to retry when the list cannot be read', async () => {
        catalogRead.listNoindexResourceSitemap.mockRejectedValue(new Error('private database detail'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const res = await request(app).get('/sitemap-noindex-resources.xml');
            expect(res.status).toBe(503);
            expect(res.text).not.toContain('private database detail');
        } finally {
            log.mockRestore();
        }
    });
});

describe('recrawl sitemaps of the index policy', () => {
    const totals = () => {
        catalogRead.countSitemapDatasets.mockResolvedValue(10);
        catalogRead.countSitemapResources.mockResolvedValue(10);
        catalogRead.getCatalogLastModified.mockResolvedValue('2026-10-01T00:00:00Z');
        catalogRead.listDatasetSitemapChunkLastmods.mockResolvedValue([]);
        catalogRead.listResourceSitemapChunkLastmods.mockResolvedValue([]);
        catalogRead.listPlaceSitemap.mockResolvedValue([]);
        catalogRead.listOrganizationSitemap.mockResolvedValue([]);
    };
    const pages = (count, prefix, lastmod) => Array.from({ length: count }, (_, i) => ({
        id: prefix + String(i).padStart(5, '0'), name: null, lastmod }));

    it('lists every page the policy turned noindex in files of 25,000 for 90 days, from one read an hour', async () => atPolicyDay(1, async () => {
        totals();
        catalogRead.listPolicyNoindexDatasets.mockResolvedValue([
            ...pages(25000, 'd', '2026-11-16T07:59:59Z'), { id: 'dz', name: 'roads/2026', lastmod: '2026-11-20T00:00:00Z' }]);
        catalogRead.listPolicyNoindexResources.mockResolvedValue([{ id: 'r/1', lastmod: '2026-11-16T07:59:59Z' }, { id: 'r2', lastmod: null }]);
        const index = (await request(app).get('/sitemap.xml')).text;
        expect(index).toContain('<loc>https://canquery.com/sitemap-noindex-datasets-1.xml</loc><lastmod>2026-11-16T07:59:59.000Z</lastmod>');
        expect(index).toContain('<loc>https://canquery.com/sitemap-noindex-datasets-2.xml</loc><lastmod>2026-11-20T00:00:00.000Z</lastmod>');
        expect(index).not.toContain('sitemap-noindex-datasets-3.xml');
        expect(index).toContain('<loc>https://canquery.com/sitemap-noindex-resources-1.xml</loc><lastmod>2026-11-16T07:59:59.000Z</lastmod>');
        expect(index).not.toContain('sitemap-noindex-resources-2.xml');
        // While the numbered files run, the "still shown" dataset file has nothing to add.
        expect(index).not.toContain('sitemap-noindex-datasets.xml');
        expect(catalogRead.listShownNoindexDatasets).not.toHaveBeenCalled();
        expect(catalogRead.listPolicyNoindexDatasets).toHaveBeenCalledWith({ ids: alwaysIndexableDatasetIds(), since: POLICY_SINCE, limit: 200000 });
        expect(catalogRead.listPolicyNoindexResources).toHaveBeenCalledWith({ since: POLICY_SINCE, limit: 200000 });

        const first = await request(app).get('/sitemap-noindex-datasets-1.xml');
        expect(first.status).toBe(200);
        expect(first.headers['content-type']).toMatch(/xml/);
        expect(first.headers['cache-control']).toBe('public, max-age=3600');
        expect(first.text.match(/<url>/g)).toHaveLength(25000);
        expect(first.text).toContain('<loc>https://canquery.com/datasets/d00000</loc>\n    <lastmod>2026-11-16T07:59:59.000Z</lastmod>');
        expect(first.text).not.toContain('<changefreq>');
        const second = await request(app).get('/sitemap-noindex-datasets-2.xml');
        expect(second.text.match(/<url>/g)).toHaveLength(1);
        // A dataset is listed at its page address: its name when it has one.
        expect(second.text).toContain('<loc>https://canquery.com/datasets/roads%2F2026</loc>');
        const resources = await request(app).get('/sitemap-noindex-resources-1.xml');
        expect(resources.text).toContain('<loc>https://canquery.com/resources/r%2F1</loc>\n    <lastmod>2026-11-16T07:59:59.000Z</lastmod>');
        expect(resources.text).toContain('<loc>https://canquery.com/resources/r2</loc>\n  </url>');
        for (const path of ['/sitemap-noindex-datasets-3.xml', '/sitemap-noindex-resources-2.xml', '/sitemap-noindex-datasets-0.xml',
            '/sitemap-noindex-resources-1x.xml']) {
            expect((await request(app).get(path)).status).toBe(404);
        }
        // The index and every file came from the same two reads.
        expect(catalogRead.listPolicyNoindexDatasets).toHaveBeenCalledTimes(1);
        expect(catalogRead.listPolicyNoindexResources).toHaveBeenCalledTimes(1);
        // The "still shown" resource file keeps its download-only pages and gains nothing yet.
        await request(app).get('/sitemap-noindex-resources.xml');
        expect(catalogRead.listNoindexResourceSitemap).toHaveBeenCalledTimes(1);
        expect(catalogRead.listNoindexResourceSitemap).toHaveBeenCalledWith({
            pagePrefix: 'https://canquery.com/resources/', days: 28, since: '2026-10-17T04:41:02Z', limit: 50000 });
        const empty = await request(app).get('/sitemap-noindex-datasets.xml');
        expect(empty.status).toBe(200);
        expect(empty.text).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n\n</urlset>\n');
    }));

    it('keeps the index and the regular files when a recrawl list cannot be read', async () => atPolicyDay(1, async () => {
        totals();
        catalogRead.listPolicyNoindexDatasets.mockRejectedValue(new Error('private database detail'));
        catalogRead.listPolicyNoindexResources.mockResolvedValue([{ id: 'r1', lastmod: null }]);
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const index = await request(app).get('/sitemap.xml');
            expect(index.status).toBe(200);
            expect(index.text).toContain('<loc>https://canquery.com/sitemap-datasets-1.xml</loc>');
            expect(index.text).not.toContain('sitemap-noindex-datasets-');
            expect(index.text).toContain('<loc>https://canquery.com/sitemap-noindex-resources-1.xml</loc></sitemap>');
            const file = await request(app).get('/sitemap-noindex-datasets-1.xml');
            expect(file.status).toBe(503);
            expect(file.headers['retry-after']).toBe('60');
            expect(file.text).not.toContain('private database detail');
        } finally {
            log.mockRestore();
        }
    }));

    it('keeps serving the numbered files for two hours after the index stops naming them', async () => {
        const rows = () => {
            totals();
            catalogRead.listPolicyNoindexDatasets.mockResolvedValue(pages(3, 'd', '2026-11-16T07:59:59Z'));
            catalogRead.listPolicyNoindexResources.mockResolvedValue(pages(3, 'r', '2026-11-16T07:59:59Z'));
        };
        // One minute before the end: listed and served.
        await atPolicyDay(90 - 1 / 1440, async () => {
            rows();
            expect((await request(app).get('/sitemap.xml')).text).toContain('sitemap-noindex-datasets-1.xml');
            expect((await request(app).get('/sitemap-noindex-datasets-1.xml')).status).toBe(200);
        });
        // An hour after the end, with every cache expired: an index built before the end may still be
        // in a crawler's hands, so the files answer, though a new index no longer names them.
        resetSitemapCache();
        await atPolicyDay(90 + 1 / 24, async () => {
            rows();
            const index = (await request(app).get('/sitemap.xml')).text;
            expect(index).not.toContain('sitemap-noindex-datasets-1.xml');
            expect(index).not.toContain('sitemap-noindex-resources-1.xml');
            expect((await request(app).get('/sitemap-noindex-datasets-1.xml')).status).toBe(200);
            expect((await request(app).get('/sitemap-noindex-resources-1.xml')).status).toBe(200);
        });
        resetSitemapCache();
        await atPolicyDay(90 + 3 / 24, async () => {
            rows();
            expect((await request(app).get('/sitemap-noindex-datasets-1.xml')).status).toBe(404);
            expect((await request(app).get('/sitemap-noindex-resources-1.xml')).status).toBe(404);
        });
    });

    it('ends the numbered files after 90 days and lists the pages Google still shows instead', async () => atPolicyDay(91, async () => {
        totals();
        catalogRead.listPolicyNoindexDatasets.mockResolvedValue(pages(3, 'd', '2026-11-16T07:59:59Z'));
        catalogRead.listPolicyNoindexResources.mockResolvedValue(pages(3, 'r', '2026-11-16T07:59:59Z'));
        catalogRead.listNoindexResourceSitemap.mockImplementation(async ({ scope }) => (scope === 'policy'
            ? [{ id: 'r-csv', lastmod: '2026-11-16T07:59:59Z' }, { id: 'a-map', lastmod: '2026-12-01T00:00:00Z' }]
            : [{ id: 'r-pdf', lastmod: '2026-10-17T04:41:02Z' }]));
        catalogRead.listShownNoindexDatasets.mockResolvedValue([{ id: 'd1', name: 'roads', lastmod: '2026-11-16T07:59:59Z' }]);
        const index = (await request(app).get('/sitemap.xml')).text;
        expect(index).not.toContain('sitemap-noindex-datasets-1.xml');
        expect(index).not.toContain('sitemap-noindex-resources-1.xml');
        expect(index).toContain('<loc>https://canquery.com/sitemap-noindex-resources.xml</loc><lastmod>2026-12-01T00:00:00.000Z</lastmod>');
        expect(index).toContain('<loc>https://canquery.com/sitemap-noindex-datasets.xml</loc><lastmod>2026-11-16T07:59:59.000Z</lastmod>');
        expect((await request(app).get('/sitemap-noindex-datasets-1.xml')).status).toBe(404);
        expect((await request(app).get('/sitemap-noindex-resources-1.xml')).status).toBe(404);
        expect(catalogRead.listPolicyNoindexDatasets).not.toHaveBeenCalled();
        expect(catalogRead.listPolicyNoindexResources).not.toHaveBeenCalled();
        // Download-only pages keep their own date; the policy's pages are dated by the policy; one list in id order.
        const shown = { pagePrefix: 'https://canquery.com/resources/', days: 28, limit: 50000 };
        expect(catalogRead.listNoindexResourceSitemap).toHaveBeenCalledWith({ ...shown, since: '2026-10-17T04:41:02Z' });
        expect(catalogRead.listNoindexResourceSitemap).toHaveBeenCalledWith({ ...shown, since: POLICY_SINCE, scope: 'policy' });
        const resources = (await request(app).get('/sitemap-noindex-resources.xml')).text;
        expect([...resources.matchAll(/resources\/([a-z-]+)</g)].map(match => match[1])).toEqual(['a-map', 'r-csv', 'r-pdf']);
        const datasets = await request(app).get('/sitemap-noindex-datasets.xml');
        expect(datasets.text).toContain('<loc>https://canquery.com/datasets/roads</loc>\n    <lastmod>2026-11-16T07:59:59.000Z</lastmod>');
        expect(catalogRead.listShownNoindexDatasets).toHaveBeenCalledWith({ ids: alwaysIndexableDatasetIds(),
            pagePrefix: 'https://canquery.com/datasets/', days: 28, since: POLICY_SINCE, limit: 50000 });
    }));
});

describe('place sitemap', () => {
    it('emits only place rows supplied by the active-dataset query', async () => {
        catalogRead.listPlaceSitemap.mockResolvedValue([
            { slug: 'oshawa-on', metadata_modified: '2026-08-01T00:00:00Z' },
            { slug: 'ottawa-on', metadata_modified: '2026-08-23T00:00:00Z' }
        ]);
        const res = await request(app).get('/sitemap-places.xml');
        expect(res.status).toBe(200);
        expect(res.text).toContain('<loc>https://canquery.com/places/oshawa-on</loc>');
        expect(res.text).toContain('<loc>https://canquery.com/places/ottawa-on</loc>');
        expect(res.text).toContain('<lastmod>2026-08-01T00:00:00.000Z</lastmod>');
    });
});

describe('organization sitemap', () => {
    it('emits canonical organization pages with their latest dataset modification', async () => {
        catalogRead.listOrganizationSitemap.mockResolvedValue([
            { name: 'city-works', metadata_modified: '2026-08-30T00:00:00Z' }
        ]);
        const res = await request(app).get('/sitemap-organizations.xml');
        expect(res.status).toBe(200);
        expect(res.text).toContain('<loc>https://canquery.com/organizations/city-works</loc>');
        expect(res.text).toContain('<lastmod>2026-08-30T00:00:00.000Z</lastmod>');
    });
});

describe('resolveMeta routing', () => {
    it('resolves a dataset via the DB and includes Dataset JSON-LD', async () => {
        const deps = {
            getDatasetByIdOrName: jest.fn().mockResolvedValue({ id: 'd1', name: 'n1', title_en: 'T', notes_en: 'N' }),
            listResourcesForDataset: jest.fn().mockResolvedValue([]),
            getResourceById: jest.fn(),
        };
        const meta = await resolveMeta('/datasets/n1', deps);
        expect(deps.getDatasetByIdOrName).toHaveBeenCalledWith('n1');
        expect(meta.title).toBe('T - CanQuery');
        expect(meta.jsonLd[0]['@type']).toBe('Dataset');
    });

    it('returns noindex not-found meta for an unknown dataset (no resource lookup)', async () => {
        const deps = {
            getDatasetByIdOrName: jest.fn().mockResolvedValue(null),
            listResourcesForDataset: jest.fn(),
            getResourceById: jest.fn(),
        };
        const meta = await resolveMeta('/datasets/ghost', deps);
        expect(meta.noindex).toBe(true);
        expect(deps.listResourcesForDataset).not.toHaveBeenCalled();
    });

    it('resolves a resource page', async () => {
        const deps = {
            getResourceById: jest.fn().mockResolvedValue({
                id: 'r1', dataset_id: 'd1', dataset_name: 'dataset-slug',
                name_en: 'File', format: 'CSV', dataset_title_en: 'DS'
            }),
            getDatasetByIdOrName: jest.fn(),
            listResourcesForDataset: jest.fn(),
        };
        const meta = await resolveMeta('/resources/r1', deps);
        expect(meta.title).toBe('DS (CSV table) - CanQuery');
        expect(meta.canonical).toBe('https://canquery.com/resources/r1');
        const breadcrumb = meta.jsonLd.find(item => item['@type'] === 'BreadcrumbList');
        expect(breadcrumb.itemListElement[1].item).toBe('https://canquery.com/datasets/dataset-slug');
    });

    it('renders a place as a hub from injected reads and lists every place in the directory', async () => {
        const deps = {
            getPlaceByIdOrSlug: jest.fn().mockResolvedValue({ id: 'p1', slug: 'oshawa-on', kind: 'municipality', name_en: 'Oshawa', type_en: 'City',
                parent_id: 'sgc-cd-3518', dataset_count: 200, mappable_dataset_count: 150, ancestors: [{ id: 'on', slug: 'ontario', kind: 'province', name_en: 'Ontario' }], children: [] }),
            searchDatasets: jest.fn().mockResolvedValue([{ id: 'd1', name: 'parks', title_en: 'Parks', mappable_count: 1, preview_map_id: 'm1' }]),
            datasetFacets: jest.fn().mockResolvedValue({ total: 200, facets: { level: [{ value: 'municipal', count: 200 }], access: [{ value: 'queryable', count: 40 }],
                organization: [{ value: 'city-of-oshawa', count: 200 }], source: [], format: [], keyword: [] } }),
            listOrganizations: jest.fn().mockResolvedValue([{ name: 'city-of-oshawa', title_en: 'City of Oshawa', dataset_count: 200 }]),
            listSources: jest.fn().mockResolvedValue([{ id: 'oshawa-hub', name_en: 'Oshawa Open Data', homepage_url: 'https://data.oshawa.ca/', dataset_count: 200 }]),
            listPopularResources: jest.fn().mockResolvedValue([]),
            listRecentlyIngested: jest.fn().mockResolvedValue([]),
            listPlaces: jest.fn().mockResolvedValue([{ id: 'a', slug: 'ajax-on', name_en: 'Ajax', dataset_count: 430 }])
        };
        const page = await resolvePage('/places/oshawa-on', deps);
        expect(page.status).toBe(200);
        expect(page.meta.title).toBe('Oshawa, Ontario open data: 200 datasets and 150 maps - CanQuery');
        expect(page.meta.description).toBe('200 open datasets for Oshawa, Ontario: 200 municipal; 150 with maps, 40 with live tables. ' +
            'Publishers, portals, popular tables and guides on CanQuery.');
        for (const marker of ['<h2>Publishers</h2>', 'href="/organizations/city-of-oshawa"', '<h2>Official portals</h2>', 'href="https://data.oshawa.ca/"',
            '<h2>Datasets with maps</h2>', 'href="/resources/m1?view=map"', '<h2>Datasets</h2>', 'href="/datasets/parks"', '<h2>Nearby places</h2>',
            'href="/places/ontario"', 'href="/places/ajax-on"']) {
            expect(page.body).toContain(marker);
        }
        expect(deps.listPlaces).toHaveBeenCalledWith(expect.objectContaining({ parent: 'sgc-cd-3518', featured: true }));

        catalogRead.listPlaces.mockResolvedValue([{ id: 'ca', slug: 'canada', name_en: 'Canada', kind: 'country', dataset_count: 1 }]);
        const directory = await resolvePage('/places');
        expect(catalogRead.listPlaces).toHaveBeenCalledWith({ q: null, kind: null, parent: null, featured: null, limit: 51, offset: 0 });
        expect(directory.body).toContain('<h2>Canada</h2>');
    });

    it('resolves a place page from its stable slug', async () => {
        const deps = {
            getPlaceByIdOrSlug: jest.fn().mockResolvedValue({
                id: 'ca-on-oshawa', slug: 'oshawa-on', name_en: 'Oshawa', type_en: 'City',
                dataset_count: 10, mappable_dataset_count: 4,
                ancestors: [{ id: 'ca-on-oshawa', slug: 'oshawa-on', name_en: 'Oshawa' }]
            }),
            searchDatasets: jest.fn().mockResolvedValue([])
        };
        const meta = await resolveMeta('/places/oshawa-on', deps);
        expect(deps.getPlaceByIdOrSlug).toHaveBeenCalledWith('oshawa-on');
        expect(meta.title).toContain('Oshawa');
        expect(meta.noindex).not.toBe(true);
        expect(meta.jsonLd.some(item => item['@type'] === 'BreadcrumbList')).toBe(true);
    });

    it('uses static home meta without touching the DB', async () => {
        const deps = { getDatasetByIdOrName: jest.fn(), listResourcesForDataset: jest.fn(), getResourceById: jest.fn() };
        const meta = await resolveMeta('/', deps);
        expect(meta.jsonLd.some((o) => o['@type'] === 'WebSite')).toBe(true);
        expect(deps.getDatasetByIdOrName).not.toHaveBeenCalled();
    });
});

describe('resolvePage crawl responses', () => {
    test.each(['faq', 'about'])('resolves %s without any catalogue dependency', async type => {
        const unavailable = new Proxy({}, { get() { throw new Error('Catalogue must not be accessed'); } });
        const page = await resolvePage('/' + type + '?from=footer', unavailable);
        expect(page.status).toBe(200);
        expect(page.canonicalPath).toBe('/' + type);
        expect(page.meta.canonical).toBe('https://canquery.com/' + type);
        expect(page.body).toContain('href="mailto:support@canquery.com"');
    });

    it('renders homepage metadata, explanation and guides without accessing catalogue data', async () => {
        const unavailable = new Proxy({}, { get() { throw new Error('Catalogue must not be accessed'); } });
        const page = await resolvePage('/?q=climate&place=toronto-on', unavailable);
        expect(page.status).toBe(200);
        expect(page.canonicalPath).toBe('/');
        expect(page.meta.canonical).toBe('https://canquery.com/');
        expect(page.meta.title).toBe('Canadian open data & government datasets - CanQuery');
        expect(page.meta.description).toBe('Search Canadian government datasets by place and topic. Find CSV downloads, explore supported tables and maps, and use CanQuery’s free API.');
        expect(page.body).toContain('<h1>Search Canadian open data</h1>');
        expect(page.body).toContain('<h2>How CanQuery works</h2>');
        expect(page.body.match(/href="\/blog\//g)).toHaveLength(3);
    });

    it('returns a canonical dataset path and meaningful initial HTML', async () => {
        const deps = {
            getDatasetByIdOrName: jest.fn().mockResolvedValue({
                id: 'd1', name: 'roads', title_en: 'Road network', notes_en: 'Public road geometry.',
                org_name: 'city-works', org_title_en: 'City Works', places: []
            }),
            listResourcesForDataset: jest.fn().mockResolvedValue([{
                id: 'r1', name_en: 'Road lines', format: 'GEOJSON', url: 'https://example.test/roads.geojson',
                map_provider: 'arcgis'
            }])
        };
        const page = await resolvePage('/datasets/d1', deps);
        expect(page.status).toBe(200);
        expect(page.canonicalPath).toBe('/datasets/roads');
        expect(page.body).toContain('<h1>Road network</h1>');
        expect(page.body).toContain('<p data-cq-lead="true">Road network is an open dataset from City Works with 1 file (GEOJSON). ' +
            'On CanQuery you can explore its interactive map and follow the original downloads.</p>');
        expect(page.body).toContain('/resources/r1');
        expect(page.body).toContain('/organizations/city-works');
    });

    it('opens every snapshot with one section nav that reaches both guide indexes', async () => {
        const unavailable = new Proxy({}, { get() { throw new Error('Catalogue must not be accessed'); } });
        const about = await resolvePage('/about', unavailable);
        expect(about.body.match(/<nav aria-label="CanQuery sections"/g)).toHaveLength(1);
        for (const path of ['/datasets', '/places', '/organizations', '/insights', '/blog', '/fr/blog', '/docs', '/about']) {
            expect(about.body).toContain('<li><a href="' + path + '">');
        }
        expect(about.body.indexOf('<nav aria-label="CanQuery sections"')).toBeLessThan(about.body.indexOf('<h1>'));
        const deps = {
            getDatasetByIdOrName: jest.fn().mockResolvedValue({ id: 'd1', name: 'roads', title_en: 'Roads' }),
            listResourcesForDataset: jest.fn().mockResolvedValue([])
        };
        const dataset = await resolvePage('/datasets/roads', deps);
        expect(dataset.body.match(/<nav aria-label="CanQuery sections"/g)).toHaveLength(1);
        const guide = await resolvePage('/fr/blog');
        expect(guide.body.match(/<nav aria-label="CanQuery sections"/g)).toHaveLength(1);
    });

    it('keeps file pages out of the index unless they carry a live table or a pinned prepared copy', async () => {
        const base = { id: 'r1', name_en: 'Report', dataset_id: 'd1', dataset_name: 'limits', dataset_title_en: 'Limits',
            url: 'https://example.test/report.pdf', places: [] };
        const read = jest.fn();
        const resolve = resource => resolvePage('/resources/r1', { getResourceById: read.mockResolvedValue(resource) });
        const pdf = await resolve({ ...base, format: 'PDF' });
        expect(pdf.status).toBe(200);
        expect(pdf.meta.noindex).toBe(true);
        // Only the page asks for the pin: the shared read leaves it out for the workers.
        expect(read).toHaveBeenCalledWith('r1', undefined, { pinned: true });
        expect(pdf.meta.canonical).toBe('https://canquery.com/resources/r1');
        expect(pdf.body).toContain('href="https://example.test/report.pdf"');
        // A file CanQuery could prepare, a map and a copy that eviction may take stay usable and noindex.
        for (const resource of [{ ...base, format: 'CSV' }, { ...base, format: 'PDF', map_provider: 'arcgis' },
            { ...base, format: 'CSV', ingest_status: 'ready', pinned: false }]) {
            const page = await resolve(resource);
            expect(page.status).toBe(200);
            expect(page.meta.noindex).toBe(true);
            expect(page.meta.canonical).toBe('https://canquery.com/resources/r1');
        }
        expect((await resolve({ ...base, format: 'PDF', datastore_active: true })).meta.noindex).toBeUndefined();
        expect((await resolve({ ...base, format: 'CSV', ingest_status: 'ready', pinned: true })).meta.noindex).toBeUndefined();
    });

    it('indexes a dataset page with a live table and keeps its later pages and table-less datasets out', async () => {
        const files = Array.from({ length: 60 }, (_, i) => ({ id: 'r' + i, name_en: 'File ' + i, format: 'CSV', url: 'https://example.test/' + i + '.csv' }));
        const dataset = { id: 'd1', name: 'roads', title_en: 'Road network', notes_en: 'Public roads.', org_title_en: 'City Works' };
        const deps = resources => ({ getDatasetByIdOrName: jest.fn().mockResolvedValue(dataset),
            listResourcesForDataset: jest.fn().mockResolvedValue(resources) });
        const live = [...files.slice(0, 59), { ...files[59], datastore_active: true }];
        expect((await resolvePage('/datasets/roads', deps(live))).meta.noindex).toBeUndefined();
        // The table sits on page 2 of the file list: the dataset is indexable from its first page only.
        const second = await resolvePage('/datasets/roads?page=2', deps(live));
        expect(second.meta.noindex).toBe(true);
        expect(second.meta.canonical).toBe('https://canquery.com/datasets/roads?page=2');
        expect((await resolvePage('/datasets/roads', deps(files))).meta.noindex).toBe(true);
    });

    it('lists the Top 100 datasets on /insights before JavaScript, and keeps the static copy when they cannot be read', async () => {
        const links = jest.fn().mockResolvedValue([
            { rank: 1, dataset_id: 'd1', dataset_name: 'roads', title_en: 'Roads', title_fr: 'Routes', downloads: 5042 },
            { rank: 2, dataset_id: 'd2', dataset_name: null, title_en: null, title_fr: 'Routes du Nord', downloads: 7 }
        ]);
        const page = await resolvePage('/insights', { listTopDownloadLinks: links });
        expect(page.status).toBe(200);
        expect(page.body).toContain('<h2>Top 100 downloaded datasets</h2>');
        expect(page.body).toContain('<a href="/datasets/roads">#1 · Roads</a> <span>5,042 downloads</span>');
        expect(page.body).toContain('<a href="/datasets/d2">#2 · Routes du Nord</a> <span>7 downloads</span>');
        expect(page.body).toContain('<h2>Related open data</h2><ul><li><a href="/">Search all datasets</a>');
        expect(page.meta.title).toContain('Top 100');

        catalogReadCache.clear();
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const failed = await resolvePage('/insights', { listTopDownloadLinks: jest.fn().mockRejectedValue(new Error('db')) });
            expect(failed.status).toBe(200);
            expect(failed.body).toContain('<h2>Explore CanQuery</h2>');
            expect(failed.body).not.toContain('Top 100 downloaded datasets</h2>');
        } finally {
            warn.mockRestore();
        }
        const without = await resolvePage('/insights', {});
        expect(without.status).toBe(200);
        expect(without.body).toContain('<h1>Top downloaded Canadian datasets</h1>');
    });

    it('gives later resource pages their own snippet and a CollectionPage instead of a second Dataset', async () => {
        const resources = Array.from({ length: 60 }, (_, i) => ({
            id: 'r' + i, name_en: 'File ' + i, format: 'CSV', url: 'https://example.test/' + i + '.csv'
        }));
        const deps = {
            getDatasetByIdOrName: jest.fn().mockResolvedValue({ id: 'd1', name: 'roads', title_en: 'Road network', notes_en: 'Public roads.', org_title_en: 'City Works' }),
            listResourcesForDataset: jest.fn().mockResolvedValue(resources)
        };
        const first = await resolvePage('/datasets/roads', deps);
        expect(first.meta.title).toBe('Road network (City Works): 60 tables (CSV) - CanQuery');
        expect(first.meta.jsonLd.map(item => item['@type'])).toEqual(['Dataset', 'BreadcrumbList']);
        const second = await resolvePage('/datasets/roads?page=2', deps);
        expect(second.status).toBe(200);
        expect(second.meta.title).toBe('Road network (City Works): 60 tables (CSV) (page 2) - CanQuery');
        expect(second.meta.description.endsWith(' (page 2)')).toBe(true);
        expect(second.meta.canonical).toBe('https://canquery.com/datasets/roads?page=2');
        expect(second.meta.jsonLd.map(item => item['@type'])).toEqual(['CollectionPage', 'BreadcrumbList']);
        const collection = second.meta.jsonLd[0];
        expect(collection.url).toBe('https://canquery.com/datasets/roads?page=2');
        expect(collection.isPartOf).toBe('https://canquery.com/datasets/roads');
        expect(collection.mainEntity.numberOfItems).toBe(60);
        expect(collection.mainEntity.itemListElement).toHaveLength(10);
        expect(collection.mainEntity.itemListElement[0]).toMatchObject({ position: 51, url: 'https://canquery.com/resources/r50' });
        expect(second.body).toContain('<h1>Road network (page 2)</h1>');
        expect(second.body).toContain('href="/resources/r50"');
    });

    it('resolves organization pages with datasets and CollectionPage metadata', async () => {
        const deps = {
            getOrganizationByName: jest.fn().mockResolvedValue({
                id: 'o1', name: 'city-works', title_en: 'City Works',
                dataset_count: 4, queryable_dataset_count: 2, mappable_dataset_count: 1
            }),
            searchDatasets: jest.fn().mockResolvedValue([{ id: 'd1', name: 'roads', title_en: 'Roads' }])
        };
        const page = await resolvePage('/organizations/city-works', deps);
        expect(page.status).toBe(200);
        expect(page.canonicalPath).toBe('/organizations/city-works');
        expect(page.body).toContain('<h1>City Works open data</h1>');
        expect(page.meta.jsonLd.some(item => item['@type'] === 'CollectionPage')).toBe(true);
    });

    it('returns a real noindex 404 page model for unknown routes and entities', async () => {
        const route = await resolvePage('/not-a-route', {});
        expect(route.status).toBe(404);
        expect(route.meta.noindex).toBe(true);
        expect(route.body).toContain('<h1>Page not found</h1>');

        const dataset = await resolvePage('/datasets/missing', {
            getDatasetByIdOrName: jest.fn().mockResolvedValue(null)
        });
        expect(dataset.status).toBe(404);
        expect(dataset.body).toContain('<h1>Dataset not found</h1>');
    });
});

describe('production SPA response semantics', () => {
    let distDir;
    let spa;

    beforeAll(() => {
        distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-seo-'));
        fs.writeFileSync(path.join(distDir, 'index.html'),
            '<!doctype html><html><head><!-- seo:start --><title>x</title><!-- seo:end -->' +
            '<!-- analytics:config --></head><body><div id="root"></div></body></html>');
        spa = express();
        spa.get(/.*/, serveSpa(distDir));
    });

    afterAll(() => fs.rmSync(distDir, { recursive: true, force: true }));

    test.each([
        ['faq', 'Frequently asked questions'],
        ['about', 'About CanQuery']
    ])('serves complete indexable %s HTML during a catalogue outage', async (type, heading) => {
        for (const method of Object.values(catalogRead)) method.mockRejectedValue(new Error('Catalogue unavailable'));
        const res = await request(spa).get('/' + type);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/text\/html/);
        expect(res.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
        expect(res.text.match(/<h1>/g)).toHaveLength(1);
        expect(res.text).toContain('<h1>' + heading + '</h1>');
        expect(res.text).toContain('<link rel="canonical" href="https://canquery.com/' + type + '"');
        expect(res.text).toContain('href="mailto:support@canquery.com"');
        expect(res.text).not.toContain('name="robots" content="noindex');
        for (const method of Object.values(catalogRead)) expect(method).not.toHaveBeenCalled();
    });

    test.each(['faq', 'about'])('redirects the %s trailing slash and preserves query parameters', async type => {
        const res = await request(spa).get('/' + type + '/?from=footer');
        expect(res.status).toBe(301);
        expect(res.headers.location).toBe('/' + type + '?from=footer');
    });

    it('serves the homepage introduction and guide anchors in initial HTML during a catalogue outage', async () => {
        for (const method of Object.values(catalogRead)) method.mockRejectedValue(new Error('Catalogue unavailable'));
        const res = await request(spa).get('/');
        expect(res.status).toBe(200);
        expect(res.text.match(/<h1>/g)).toHaveLength(1);
        expect(res.text).toContain('<title>Canadian open data &amp; government datasets - CanQuery</title>');
        expect(res.text).toContain('<link rel="canonical" href="https://canquery.com/"');
        expect(res.text).toContain('Search Canadian government datasets by place and topic.');
        expect(res.text).toContain('<h2>How CanQuery works</h2>');
        expect(res.text.match(/href="\/blog\//g)).toHaveLength(3);
        for (const method of Object.values(catalogRead)) expect(method).not.toHaveBeenCalled();
    });

    it('301s aliases and trailing slashes while preserving the query string', async () => {
        catalogRead.getDatasetByIdOrName.mockResolvedValue({
            id: 'd1', name: 'roads', title_en: 'Roads', notes_en: 'Road data for public use.'
        });
        catalogRead.listResourcesForDataset.mockResolvedValue([]);
        const alias = await request(spa).get('/datasets/d1?highlight=r1');
        expect(alias.status).toBe(301);
        expect(alias.headers.location).toBe('/datasets/roads?highlight=r1');

        const slash = await request(spa).get('/docs/');
        expect(slash.status).toBe(301);
        expect(slash.headers.location).toBe('/docs');
    });

    it('serves semantic initial HTML with the canonical 200 response', async () => {
        catalogRead.getDatasetByIdOrName.mockResolvedValue({
            id: 'd1', name: 'roads', title_en: 'Roads', notes_en: 'Road data for public use.',
            org_title_en: 'City Works',
            provenance_sources: [{ authoritative: true, license_url: 'https://example.test/roads-license' }]
        });
        catalogRead.listResourcesForDataset.mockResolvedValue([]);
        const res = await request(spa).get('/datasets/roads');
        expect(res.status).toBe(200);
        expect(res.text).toContain('<h1>Roads</h1>');
        expect(res.text).toContain('data-cq-seo-snapshot="true"');
        expect(res.text).toContain('<link rel="canonical" href="https://canquery.com/datasets/roads"');
        const schema = [...res.text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)]
            .map(match => JSON.parse(match[1]));
        const dataset = schema.find(item => item['@type'] === 'Dataset');
        expect(dataset.description.length).toBeGreaterThanOrEqual(50);
        expect(dataset.description.length).toBeLessThanOrEqual(5000);
        expect(dataset.creator).toEqual({ '@type': 'Organization', name: 'City Works' });
        expect(dataset.license).toBe('https://example.test/roads-license');
    });

    test.each(['/resources/r1', '/resources/r1?view=map'])('serves the map-only %s noindex, with a parent URL instead of an incomplete Dataset', async route => {
        catalogRead.getResourceById.mockResolvedValue({
            id: 'r1', name_fr: 'Limites', format: 'GEOJSON', url: 'https://example.test/limits.geojson',
            dataset_id: 'd1', dataset_name: 'limits', dataset_title_fr: 'Limites municipales',
            map_provider: 'canquery', places: []
        });
        const res = await request(spa).get(route);
        expect(res.status).toBe(200);
        // A map without a table is not indexed; its links are followed and its structured data stays.
        expect(res.text).toContain('<meta name="robots" content="noindex, follow" />');
        expect(res.text).toContain('<link rel="canonical" href="https://canquery.com/resources/r1"');
        const schema = [...res.text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)]
            .map(match => JSON.parse(match[1]));
        const page = schema.find(item => item['@type'] === 'WebPage');
        expect(page.mainEntity['@type']).toBe('DataDownload');
        expect(page.mainEntity.isPartOf).toBe('https://canquery.com/datasets/limits');
        expect(page.mainEntity.contentUrl).toBe('https://example.test/limits.geojson');
        expect(JSON.stringify(schema)).not.toContain('"@type":"Dataset"');
        expect(schema.some(item => item['@type'] === 'BreadcrumbList')).toBe(true);
        expect(catalogRead.getDatasetByIdOrName).not.toHaveBeenCalled();
        expect(catalogRead.listResourcesForDataset).not.toHaveBeenCalled();
    });

    it('returns noindex 404s and retryable 503s instead of soft 200 pages', async () => {
        const missing = await request(spa).get('/not-a-route');
        expect(missing.status).toBe(404);
        expect(missing.text).toContain('name="robots" content="noindex');

        catalogRead.getDatasetByIdOrName.mockRejectedValue(new Error('db unavailable'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        const unavailable = await request(spa).get('/datasets/roads');
        log.mockRestore();
        expect(unavailable.status).toBe(503);
        expect(unavailable.headers['retry-after']).toBe('60');
        expect(unavailable.headers['cache-control']).toBe('no-store');
        expect(unavailable.text).toContain('<h1>Temporarily unavailable</h1>');
    });

    test.each([
        ['/organizations', 'listOrganizations'],
        ['/places', 'listPlaces'],
        ['/organizations/city-works', 'searchDatasets'],
        ['/places/example-on', 'searchDatasets']
    ])('returns a retryable 503 when required catalogue data fails for %s', async (route, method) => {
        catalogRead.getOrganizationByName.mockResolvedValue({ name: 'city-works', title_en: 'City Works' });
        catalogRead.getPlaceByIdOrSlug.mockResolvedValue({ id: 'p1', slug: 'example-on', name_en: 'Example' });
        catalogRead[method].mockRejectedValue(new Error('private database detail'));
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const res = await request(spa).get(route);
            expect(res.status).toBe(503);
            expect(res.headers['retry-after']).toBe('60');
            expect(res.text).toContain('name="robots" content="noindex');
            expect(res.text).not.toContain('private database detail');
        } finally {
            log.mockRestore();
        }
    });

    test.each(['/organizations', '/places'])('keeps an empty but available directory valid: %s', async route => {
        const res = await request(spa).get(route);
        expect(res.status).toBe(200);
        expect(res.text).not.toContain('name="robots" content="noindex');
    });
});

describe('resource page initial data', () => {
    let distDir;
    let spa;
    const ready = {
        id: 'r1', name_en: 'Permits', format: 'CSV', url: 'https://example.test/permits.csv',
        dataset_id: 'd1', dataset_name: 'permits', dataset_title_en: 'Building permits',
        ingest_status: 'ready', table_name: 'r_abc', ingested_at: '2026-09-01T00:00:00Z',
        ingested_columns: [{ id: 'name', type: 'TEXT' }], ingested_row_count: 120,
        last_accessed_at: '2026-10-01T00:00:00Z', places: [], provenance_sources: []
    };
    const readInitial = text => {
        const match = text.match(/<script type="application\/json" id="cq-initial">(.*?)<\/script>/s);
        return match ? JSON.parse(match[1]) : null;
    };
    const navigate = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };

    beforeAll(() => {
        distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-initial-'));
        fs.writeFileSync(path.join(distDir, 'index.html'),
            '<!doctype html><html><head><!-- seo:start --><title>x</title><!-- seo:end --></head><body><div id="root"></div></body></html>');
        spa = express();
        spa.get(/.*/, serveSpa(distDir));
    });
    afterAll(() => fs.rmSync(distDir, { recursive: true, force: true }));
    beforeEach(() => {
        catalogRead.getResourceById.mockResolvedValue(ready);
        store.queryStoreTable.mockResolvedValue({ records: [{ _id: 1, name: 'Ottawa' }], total: 120 });
        store.touchLastAccessed.mockResolvedValue(true);
        queryLog.logQueryHit.mockResolvedValue(undefined);
    });

    it('embeds the metadata and the first page for a browser navigation and records its popularity', async () => {
        const res = await request(spa).get('/resources/r1').set(navigate);
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
        expect(res.text).toContain('data-cq-seo-snapshot="true"');
        expect(res.text).toContain('<link rel="canonical" href="https://canquery.com/resources/r1"');
        const payload = readInitial(res.text);
        expect(payload).toMatchObject({ version: 1, path: '/resources/r1', page: 0 });
        expect(payload.resource.data.id).toBe('r1');
        expect(payload.resource.data.query_mode).toBe('ingested');
        expect(payload.resource.data.ingestion.row_count).toBe(120);
        expect(payload.resource.meta.source).toBe('canquery');
        expect(payload.rows.data.fields[0]).toEqual({ id: '_id', type: 'int' });
        expect(payload.rows.data.records).toEqual([{ _id: 1, name: 'Ottawa' }]);
        expect(payload.rows.data.total).toBe(120);
        expect(payload.rows.meta.query_mode).toBe('ingested');
        expect(payload.rows.meta.snapshot.id).toBe(payload.resource.data.ingestion.snapshot_id);
        expect(payload.rows.meta.retrieved_at).toBeTruthy();
        expect(payload.rows.meta.limits.max_page_rows).toBe(100);
        expect(store.queryStoreTable).toHaveBeenCalledWith(expect.objectContaining({ tableName: 'r_abc', limit: 50, offset: 0 }));
        expect(store.touchLastAccessed).not.toHaveBeenCalled();
        expect(queryLog.logQueryHit).toHaveBeenCalledWith('r1', 'ingested');
        expect(catalogRead.getResourceById).toHaveBeenCalledTimes(2);
    });

    it('embeds the data for a plain document request without recording popularity', async () => {
        const res = await request(spa).get('/resources/r1');
        expect(readInitial(res.text).rows.data.total).toBe(120);
        expect(queryLog.logQueryHit).not.toHaveBeenCalled();
        expect(store.touchLastAccessed).not.toHaveBeenCalled();
    });

    it('skips the data block for in-app HTML fetches and HEAD requests', async () => {
        const fetched = await request(spa).get('/resources/r1').set({ 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' });
        expect(fetched.status).toBe(200);
        expect(fetched.text).not.toContain('cq-initial');
        const head = await request(spa).head('/resources/r1');
        expect(head.status).toBe(200);
        expect(store.queryStoreTable).not.toHaveBeenCalled();
        expect(catalogRead.getResourceById).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['?page=2', 100, 2],
        ['?page=999', 10000, 200]
    ])('answers the requested page %s within the offset ceiling', async (search, offset, page) => {
        const res = await request(spa).get('/resources/r1' + search).set(navigate);
        const payload = readInitial(res.text);
        expect(payload.path).toBe('/resources/r1' + search);
        expect(payload.page).toBe(page);
        expect(store.queryStoreTable).toHaveBeenCalledWith(expect.objectContaining({ offset, limit: 50 }));
    });

    it.each(['?view=chart', '?q=ottawa', '?cf=%7B%22name%22%3A%22a%22%7D', '?sort=name%20desc', '?view=map'])(
        'embeds only the metadata for %s', async search => {
            const res = await request(spa).get('/resources/r1' + search).set(navigate);
            const payload = readInitial(res.text);
            expect(payload.resource.data.id).toBe('r1');
            expect(payload.rows).toBeNull();
            expect(payload.page).toBeNull();
            expect(store.queryStoreTable).not.toHaveBeenCalled();
            expect(queryLog.logQueryHit).not.toHaveBeenCalled();
        });

    it.each([
        ['datastore', { ingest_status: null, table_name: null, datastore_active: true }],
        ['file-only', { ingest_status: null, table_name: null, format: 'PDF', url: 'https://example.test/guide.pdf' }]
    ])('embeds only the metadata for a %s resource', async (mode, overrides) => {
        catalogRead.getResourceById.mockResolvedValue({ ...ready, ...overrides });
        const res = await request(spa).get('/resources/r1').set(navigate);
        const payload = readInitial(res.text);
        expect(payload.resource.data.query_mode).toBe(mode);
        expect(payload.rows).toBeNull();
        expect(store.queryStoreTable).not.toHaveBeenCalled();
    });

    it('escapes cell values so the data block can never close its script element', async () => {
        store.queryStoreTable.mockResolvedValue({ records: [{ _id: 1, name: '</script><!-- <b>&amp;' }], total: 1 });
        const res = await request(spa).get('/resources/r1').set(navigate);
        const block = res.text.slice(res.text.indexOf('id="cq-initial">'));
        expect(block.indexOf('</script>')).toBe(block.indexOf('</script>\n</body>'));
        expect(block).toContain('\\u003c/script\\u003e\\u003c!--');
        expect(readInitial(res.text).rows.data.records[0].name).toBe('</script><!-- <b>&amp;');
    });

    it('serves the page with metadata only when the first page read fails or is oversized', async () => {
        store.queryStoreTable.mockRejectedValue(new Error('store unavailable'));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const failed = await request(spa).get('/resources/r1').set(navigate);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('store unavailable');
        warn.mockRestore();
        expect(failed.status).toBe(200);
        expect(readInitial(failed.text).resource.data.id).toBe('r1');
        expect(readInitial(failed.text).rows).toBeNull();

        store.queryStoreTable.mockResolvedValue({ records: Array.from({ length: 50 }, (_, i) => ({ _id: i, name: 'x'.repeat(10 * 1024) })), total: 50 });
        const wide = await request(spa).get('/resources/r1').set(navigate);
        expect(readInitial(wide.text).rows).toBeNull();
        expect(readInitial(wide.text).resource.data.ingestion.row_count).toBe(120);
    });

    it('adds no data block to other pages', async () => {
        const res = await request(spa).get('/about').set(navigate);
        expect(res.status).toBe(200);
        expect(res.text).not.toContain('cq-initial');
        expect(catalogRead.getResourceById).not.toHaveBeenCalled();
    });
});

describe('resource page sample rows', () => {
    let distDir;
    let spa;
    const base = {
        id: 'r1', name_en: 'Permits', format: 'CSV', url: 'https://example.test/permits.csv', size_bytes: 1000,
        dataset_id: 'd1', dataset_name: 'permits', dataset_title_en: 'Building permits', places: [], provenance_sources: []
    };
    const live = { ...base, datastore_active: true, raw: { source_id: 'open-canada' } };
    const stored = (row, overrides = {}) => ({
        origin: row.datastore_active ? 'datastore' : 'file', source_version: resourceVersion(row), sampled_at: '2026-10-31T06:00:00Z',
        fields: [{ id: 'ward', label: 'Ward <name>', type: 'text' }], records: [['Rideau & Vanier']], columns_total: 1, upstream_total: '5000',
        ...overrides
    });
    const section = text => {
        const match = text.match(/<section data-cq-sample="([a-z]+)">.*?<\/section>/s);
        return match ? { origin: match[1], html: match[0] } : null;
    };
    const navigate = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };

    beforeAll(() => {
        distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-samples-'));
        fs.writeFileSync(path.join(distDir, 'index.html'),
            '<!doctype html><html><head><!-- seo:start --><title>x</title><!-- seo:end --></head><body><div id="root"></div></body></html>');
        spa = express();
        spa.get(/.*/, serveSpa(distDir));
    });
    afterAll(() => fs.rmSync(distDir, { recursive: true, force: true }));
    beforeEach(() => {
        store.touchLastAccessed.mockResolvedValue(true);
        queryLog.logQueryHit.mockResolvedValue(undefined);
    });
    afterEach(() => { delete process.env.ROW_SAMPLES_RENDER; });

    it('shows a live table\'s stored sample, escaped, for a document request', async () => {
        catalogRead.getResourceById.mockResolvedValue(live);
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(live));
        const res = await request(spa).get('/resources/r1').set(navigate);
        const sample = section(res.text);
        expect(sample.origin).toBe('datastore');
        expect(sample.html).toContain('<th scope="col">Ward &lt;name&gt;</th>');
        expect(sample.html).toContain('<td>Rideau &amp; Vanier</td>');
        expect(sample.html).toContain('The first row, as CanQuery read it from the publisher&#39;s live table on 2026-10-31. The table has 5,000 rows.');
        expect(rowSampleQueries.getResourceRowSample).toHaveBeenCalledWith('r1');
        // A crawler's plain request reads it too.
        expect(section((await request(spa).get('/resources/r1')).text).origin).toBe('datastore');
    });

    it('shows a CSV file\'s sample only while the resource is at the version it was read from', async () => {
        catalogRead.getResourceById.mockResolvedValue(base);
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(base));
        expect(section((await request(spa).get('/resources/r1').set(navigate)).text).origin).toBe('file');
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(base, { source_version: 'older' }));
        expect(section((await request(spa).get('/resources/r1').set(navigate)).text)).toBeNull();
        // A sample read from the file is not shown once the resource has a live table.
        catalogRead.getResourceById.mockResolvedValue(live);
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(base, { source_version: resourceVersion(live) }));
        expect(section((await request(spa).get('/resources/r1').set(navigate)).text)).toBeNull();
    });

    it('shows a prepared copy\'s first page from the rows the page already read, but not for later pages', async () => {
        catalogRead.getResourceById.mockResolvedValue({ ...base, ingest_status: 'ready', table_name: 'r_abc', ingested_at: '2026-09-01T00:00:00Z',
            ingested_columns: [{ id: 'name', type: 'TEXT' }], ingested_row_count: 120 });
        store.queryStoreTable.mockResolvedValue({ records: [{ _id: 1, name: 'Ottawa' }], total: 120 });
        const first = section((await request(spa).get('/resources/r1').set(navigate)).text);
        expect(first.origin).toBe('prepared');
        expect(first.html).toContain('<td>Ottawa</td>');
        expect(first.html).toContain('CanQuery&#39;s prepared copy on 2026-09-01. The table has 120 rows.');
        expect(section((await request(spa).get('/resources/r1?page=2').set(navigate)).text)).toBeNull();
        expect(rowSampleQueries.getResourceRowSample).not.toHaveBeenCalled();
    });

    it('reads no sample for in-app fetches, HEAD, download-only files or when samples are switched off', async () => {
        catalogRead.getResourceById.mockResolvedValue(live);
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(live));
        const fetched = await request(spa).get('/resources/r1').set({ 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' });
        expect(section(fetched.text)).toBeNull();
        await request(spa).head('/resources/r1');
        catalogRead.getResourceById.mockResolvedValue({ ...base, format: 'PDF', url: 'https://example.test/guide.pdf' });
        await request(spa).get('/resources/r1').set(navigate);
        catalogRead.getResourceById.mockResolvedValue({ ...base, format: 'XLSX', url: 'https://example.test/table.xlsx' });
        await request(spa).get('/resources/r1').set(navigate);
        process.env.ROW_SAMPLES_RENDER = 'false';
        catalogRead.getResourceById.mockResolvedValue(live);
        expect(section((await request(spa).get('/resources/r1').set(navigate)).text)).toBeNull();
        expect(rowSampleQueries.getResourceRowSample).not.toHaveBeenCalled();
    });

    it('serves the page without rows when the sample read fails or runs late', async () => {
        catalogRead.getResourceById.mockResolvedValue(live);
        rowSampleQueries.getResourceRowSample.mockRejectedValue(Object.assign(new Error('permission denied for table resource_row_samples'), { code: '42501' }));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const denied = await request(spa).get('/resources/r1').set(navigate);
        await request(spa).get('/resources/r1').set(navigate);
        warn.mockRestore();
        expect(denied.status).toBe(200);
        expect(section(denied.text)).toBeNull();
        expect(denied.text).toContain('data-cq-seo-snapshot="true"');
        expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
        rowSampleQueries.getResourceRowSample.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(stored(live)), 600)));
        const slow = await request(spa).get('/resources/r1').set(navigate);
        expect(slow.status).toBe(200);
        expect(section(slow.text)).toBeNull();
    });
});

describe('dataset page initial data', () => {
    let distDir;
    let spa;
    const LMIA = '90fed587-1364-4f33-a9ee-208181dc0b97';
    const dataset = {
        id: LMIA, name: 'tfwp-positive-lmia', title_en: 'Positive LMIA employers', title_fr: 'Employeurs EIMT positive',
        notes_en: 'Quarterly lists.', org_name: 'esdc-edsc', org_title_en: 'Employment and Social Development Canada',
        metadata_modified: '2026-07-01T00:00:00.000Z', places: [], provenance_sources: []
    };
    const files = [{ id: 'r1', dataset_id: LMIA, name_en: '2026Q1 employers', format: 'CSV', url: 'https://example.test/q1.csv' }];
    const readInitial = text => {
        const match = text.match(/<script type="application\/json" id="cq-initial">(.*?)<\/script>/s);
        return match ? JSON.parse(match[1]) : null;
    };
    const navigate = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };

    beforeAll(() => {
        distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-dataset-initial-'));
        fs.writeFileSync(path.join(distDir, 'index.html'),
            '<!doctype html><html><head><!-- seo:start --><title>x</title><!-- seo:end --></head><body><div id="root"></div></body></html>');
        spa = express();
        spa.get(/.*/, serveSpa(distDir));
    });
    afterAll(() => fs.rmSync(distDir, { recursive: true, force: true }));
    beforeEach(() => {
        catalogRead.getDatasetByIdOrName.mockResolvedValue(dataset);
        catalogRead.listResourcesForDataset.mockResolvedValue(files);
    });

    it('embeds the same dataset and guide envelopes the page would fetch', async () => {
        const res = await request(spa).get('/datasets/tfwp-positive-lmia?highlight=r1').set(navigate);
        expect(res.status).toBe(200);
        const payload = readInitial(res.text);
        expect(payload).toMatchObject({ version: 1, kind: 'dataset', path: '/datasets/tfwp-positive-lmia?highlight=r1' });
        const api = await request(app).get('/web-api/v1/datasets/tfwp-positive-lmia');
        expect(api.status).toBe(200);
        expect(payload.dataset).toEqual(api.body);
        for (const lang of ['en', 'fr']) {
            const guides = await request(app).get('/web-api/v1/blog').query({ lang, dataset: LMIA });
            expect(payload.guides[lang]).toEqual(guides.body);
            expect(payload.guides[lang].data.map(article => article.id)).toEqual(['check-employer-positive-lmia', 'lmia-employer-lists']);
        }
        expect(catalogRead.listResourcesForDataset).toHaveBeenCalledWith(LMIA);
    });

    it('embeds the block for a plain document request and skips it for in-app HTML fetches and HEAD', async () => {
        expect(readInitial((await request(spa).get('/datasets/tfwp-positive-lmia')).text).dataset.data.id).toBe(LMIA);
        const fetched = await request(spa).get('/datasets/tfwp-positive-lmia').set({ 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' });
        expect(fetched.status).toBe(200);
        expect(fetched.text).not.toContain('cq-initial');
        const head = await request(spa).head('/datasets/tfwp-positive-lmia');
        expect(head.status).toBe(200);
    });

    it('leaves the block out for a missing dataset and for a dataset with very many files', async () => {
        catalogRead.getDatasetByIdOrName.mockResolvedValueOnce(null);
        const missing = await request(spa).get('/datasets/nope').set(navigate);
        expect(missing.status).toBe(404);
        expect(missing.text).not.toContain('cq-initial');

        catalogRead.listResourcesForDataset.mockResolvedValue(Array.from({ length: 2000 }, (_, index) => ({
            id: 'r' + index, dataset_id: LMIA, name_en: 'Quarterly employer list ' + index + ' '.padEnd(60, 'x'),
            format: 'CSV', url: 'https://example.test/' + index + '.csv'
        })));
        const large = await request(spa).get('/datasets/tfwp-positive-lmia').set(navigate);
        expect(large.status).toBe(200);
        expect(large.text).toContain('data-cq-seo-snapshot="true"');
        expect(large.text).not.toContain('cq-initial');
    });
});

describe('guide page initial data', () => {
    let distDir;
    let spa;
    const readInitial = text => {
        const match = text.match(/<script type="application\/json" id="cq-initial">(.*?)<\/script>/s);
        return match ? JSON.parse(match[1]) : null;
    };
    const navigate = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };

    beforeAll(() => {
        distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-guide-initial-'));
        fs.writeFileSync(path.join(distDir, 'index.html'),
            '<!doctype html><html><head><!-- seo:start --><title>x</title><!-- seo:end --></head><body><div id="root"></div></body></html>');
        spa = express();
        spa.get(/.*/, serveSpa(distDir));
    });
    afterAll(() => fs.rmSync(distDir, { recursive: true, force: true }));

    it.each([['en', '/blog/ontario-ward-maps', 'ontario-ward-maps'], ['fr', '/fr/blog/cartes-quartiers-ontario', 'cartes-quartiers-ontario']])(
        'embeds the %s article and guide list the page would fetch, without a catalogue query', async (lang, route, slug) => {
            const calls = Object.values(catalogRead).filter(fn => typeof fn?.mock?.calls?.length === 'number').map(fn => fn.mock.calls.length);
            const res = await request(spa).get(route).set(navigate);
            expect(res.status).toBe(200);
            const payload = readInitial(res.text);
            expect(payload).toMatchObject({ version: 1, kind: 'guide', path: route, lang });
            const article = await request(app).get('/web-api/v1/blog/' + lang + '/' + slug);
            expect(payload.article).toEqual(article.body);
            const guides = await request(app).get('/web-api/v1/blog').query({ lang });
            expect(payload.guides).toEqual(guides.body);
            expect(payload.guides.data).toHaveLength(listArticles({ lang }).length);
            // The article is still in the page's HTML for crawlers and readers without JavaScript.
            expect(res.text).toContain('<main data-cq-blog');
            expect(Object.values(catalogRead).filter(fn => typeof fn?.mock?.calls?.length === 'number').map(fn => fn.mock.calls.length)).toEqual(calls);
        });

    it('embeds the guide list on an index and keeps the query string in the path it answers', async () => {
        const res = await request(spa).get('/fr/blog?utm_source=bluesky').set(navigate);
        expect(res.status).toBe(200);
        const payload = readInitial(res.text);
        expect(payload).toMatchObject({ version: 1, kind: 'guides', path: '/fr/blog?utm_source=bluesky', lang: 'fr' });
        expect(payload.article).toBeUndefined();
        expect(payload.guides).toEqual((await request(app).get('/web-api/v1/blog').query({ lang: 'fr' })).body);
    });

    it('skips the block for in-app HTML fetches, HEAD and a missing guide', async () => {
        expect(readInitial((await request(spa).get('/blog/toronto-ward-map')).text).article.data.id).toBe('toronto-ward-map');
        const fetched = await request(spa).get('/blog/toronto-ward-map').set({ 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' });
        expect(fetched.status).toBe(200);
        expect(fetched.text).not.toContain('cq-initial');
        expect((await request(spa).head('/blog/toronto-ward-map')).status).toBe(200);
        const missing = await request(spa).get('/blog/no-such-guide').set(navigate);
        expect(missing.status).toBe(404);
        expect(missing.text).not.toContain('cq-initial');
    });
});

describe('what is in the data, on resource and dataset pages', () => {
    let distDir;
    let spa;
    const navigate = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };
    const span = { coverage_start: '2011-01-01 00:00:00', coverage_end: '2025-12-31 00:00:00', frequency: 'P1Y' };
    const dataset = { id: 'd1', name: 'permits', title_en: 'Building permits', title_fr: 'Permis de construire', notes_en: 'Active permits.',
        metadata_modified: '2026-07-01T00:00:00.000Z', places: [], provenance_sources: [], ...span };
    const live = { id: 'r1', dataset_id: 'd1', name_en: 'Active permits', format: 'CSV', url: 'https://example.test/permits.csv', size_bytes: 1000,
        datastore_active: true, raw: { source_id: 'toronto-open-data' }, dataset_name: 'permits', dataset_title_en: 'Building permits',
        places: [], provenance_sources: [], dataset_coverage_start: span.coverage_start, dataset_coverage_end: span.coverage_end, dataset_frequency: 'P1Y' };
    const stored = row => ({
        origin: 'datastore', source_version: resourceVersion(row), sampled_at: '2026-12-05T06:00:00Z', columns_total: 4, upstream_total: '5000',
        fields: [{ id: 'STREET_NAME', label: 'Street <name>', type: 'text' }, { id: 'EST_COST', label: 'EST_COST', type: 'numeric' }],
        records: [['KING ST W', '120000']]
    });
    const section = text => { const match = text.match(/<section data-cq-summary="([a-z]+)">.*?<\/section>/s); return match ? match[0] : null; };
    const readInitial = text => {
        const match = text.match(/<script type="application\/json" id="cq-initial">(.*?)<\/script>/s);
        return match ? JSON.parse(match[1]) : null;
    };
    const datasetLd = text => {
        const blocks = [...text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(match => JSON.parse(match[1]));
        return blocks.flat().find(item => item['@type'] === 'Dataset');
    };

    beforeAll(() => {
        distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-summary-'));
        fs.writeFileSync(path.join(distDir, 'index.html'),
            '<!doctype html><html><head><!-- seo:start --><title>x</title><!-- seo:end --></head><body><div id="root"></div></body></html>');
        spa = express();
        spa.get(/.*/, serveSpa(distDir));
    });
    afterAll(() => fs.rmSync(distDir, { recursive: true, force: true }));
    beforeEach(() => {
        catalogRead.getResourceById.mockResolvedValue(live);
        catalogRead.getDatasetByIdOrName.mockResolvedValue(dataset);
        catalogRead.listResourcesForDataset.mockResolvedValue([{ ...live, id: 'r0', datastore_active: false, format: 'PDF', url: 'https://example.test/a.pdf' }, live]);
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(live));
    });

    it('tells a crawler what a live table holds, before its first rows, and gives the application the same summary', async () => {
        const res = await request(spa).get('/resources/r1').set(navigate);
        expect(res.status).toBe(200);
        const html = section(res.text);
        expect(html).toContain('<p>The publisher’s live table has 5,000 rows and 4 columns. CanQuery read its first rows on 2026-12-05. ' +
            'The publisher says the data covers 2011 to 2025. Update frequency stated by the publisher: yearly.</p>');
        expect(html).toContain('<tr><th scope="row">Street &lt;name&gt;</th><td>Text</td></tr>');
        expect(res.text.indexOf('data-cq-summary=')).toBeLessThan(res.text.indexOf('data-cq-sample='));
        // A live table's size is said once, in the summary: a longer list of facts would move the page when the web font arrives.
        expect(res.text).not.toContain('<dt>Rows</dt>');
        const payload = readInitial(res.text);
        expect(payload.summary).toMatchObject({ version: 1, resource: { id: 'r1' }, table: { origin: 'datastore', rows: 5000, columns_total: 4 },
            coverage: { start: '2011-01-01', end: '2025-12-31' }, frequency: 'P1Y' });
        expect(rowSampleQueries.getResourceRowSample).toHaveBeenCalledTimes(1);
    });

    it('reads nothing for an in-app HTML fetch or HEAD', async () => {
        const fetched = await request(spa).get('/resources/r1').set({ 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' });
        expect(section(fetched.text)).toBeNull();
        await request(spa).head('/resources/r1');
        expect(rowSampleQueries.getResourceRowSample).not.toHaveBeenCalled();
    });

    it('describes a dataset\'s first indexable table on its first page, with its file and first rows, in its structured data too', async () => {
        const res = await request(spa).get('/datasets/permits').set(navigate);
        expect(res.status).toBe(200);
        const html = section(res.text);
        expect(html).toContain('<p>From the file: <a href="/resources/r1">Active permits (CSV)</a></p>');
        expect(html).toContain('<h3>Its first rows</h3>');
        expect(html).toContain('<td>KING ST W</td><td>120000</td>');
        // Its one table describes the dataset: the columns are its variables.
        expect(datasetLd(res.text)).toMatchObject({ temporalCoverage: '2011-01-01/2025-12-31', variableMeasured: ['Street <name>', 'EST_COST'] });
        expect(readInitial(res.text).summary).toMatchObject({ resource: { id: 'r1' }, only_table: true });
        expect(rowSampleQueries.getResourceRowSample).toHaveBeenCalledWith('r1');
    });

    it('leaves the section to the first page, and the variables to pages a browser or crawler loads', async () => {
        catalogRead.listResourcesForDataset.mockResolvedValue([live, ...Array.from({ length: 60 }, (_, index) => ({
            id: 'p' + index, dataset_id: 'd1', name_en: 'Agenda ' + index, format: 'PDF', url: 'https://example.test/' + index + '.pdf' }))]);
        const later = await request(spa).get('/datasets/permits?page=2').set(navigate);
        expect(later.status).toBe(200);
        expect(section(later.text)).toBeNull();
        const fetched = await request(spa).get('/datasets/permits').set({ 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' });
        expect(datasetLd(fetched.text)).toMatchObject({ temporalCoverage: '2011-01-01/2025-12-31' });
        expect(datasetLd(fetched.text).variableMeasured).toBeUndefined();
        expect(rowSampleQueries.getResourceRowSample).not.toHaveBeenCalled();
    });

    it('serves the summary to the application\'s in-app visits, on the website API only', async () => {
        const resource = await request(app).get('/web-api/v1/resources/r1/summary');
        expect(resource.status).toBe(200);
        expect(resource.headers['cache-control']).toBe('public, max-age=300');
        expect(resource.headers['x-robots-tag']).toBe('noindex');
        expect(resource.body.data).toMatchObject({ resource: { id: 'r1' }, table: { rows: 5000 } });
        expect(catalogRead.getResourceById).toHaveBeenCalledWith('r1', undefined, { pinned: true });
        const set = await request(app).get('/web-api/v1/datasets/permits/summary');
        expect(set.status).toBe(200);
        expect(set.body.data).toMatchObject({ resource: { id: 'r1' }, only_table: true });
        catalogRead.getResourceById.mockResolvedValue(null);
        catalogRead.getDatasetByIdOrName.mockResolvedValue(null);
        expect((await request(app).get('/web-api/v1/resources/nope/summary')).status).toBe(404);
        expect((await request(app).get('/web-api/v1/datasets/nope/summary')).status).toBe(404);
        expect((await request(app).get('/api/v1/resources/r1/summary')).status).toBe(404);
        // Nothing to say is said as null.
        catalogRead.getResourceById.mockResolvedValue({ ...live, datastore_active: false, format: 'PDF', dataset_coverage_start: null, dataset_frequency: null });
        expect((await request(app).get('/web-api/v1/resources/r1/summary')).body.data).toBeNull();
    });
});
