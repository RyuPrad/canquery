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
    listTopDownloadLinks: jest.fn(),
    getPlaceByIdOrSlug: jest.fn(),
    pingDb: jest.fn(),
    getLastSyncTime: jest.fn(),
    listRecentlyIngested: jest.fn(),
    getJobHealth: jest.fn(),
    listPortalDirectory: jest.fn(),
}));
// The OAS amounts pages read their quarter here: none loaded, unless a test holds one.
jest.mock('../db/oasQueries', () => ({ getOasPeriod: jest.fn(async () => null), listOasPeriods: jest.fn(async () => []) }));
jest.mock('../services/catalogFacets', () => ({ datasetFacets: jest.fn(), refreshDatasetFacets: jest.fn(), startFacetWarming: jest.fn() }));
jest.mock('../db/queryLogQueries', () => ({ logQueryHit: jest.fn(() => Promise.resolve()), listPopularResources: jest.fn(), countOlderThan: jest.fn(), pruneOlderThan: jest.fn() }));

const request = require('supertest');
const express = require('express');
const helmet = require('helmet');
const fs = require('fs');
const os = require('os');
const path = require('path');
const catalogRead = require('../db/catalogReadQueries');
const { CSP_DIRECTIVES } = require('../config/contentSecurityPolicy');
const { serveSpa } = require('../controllers/spaController');

const SITE_POLICY = "img-src 'self' data: blob: https://maps-cartes.services.geo.ca;connect-src 'self' https://maps-cartes.services.geo.ca;" +
    "worker-src 'self' blob:;default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';" +
    "frame-ancestors 'self';object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';" +
    'upgrade-insecure-requests';
// A built index.html in miniature: theme script, analytics marker, the managed SEO
// block, Vite's entry, a modulepreload and the stylesheet.
const TEMPLATE = '<!doctype html><html><head>\n' +
    '    <script src="/theme-init.js"></script>\n' +
    '    <!-- analytics:config -->\n' +
    '    <!-- seo:start --><title>x</title><!-- seo:end -->\n' +
    '    <script type="module" crossorigin src="/assets/index-a.js"></script>\n' +
    '    <link rel="modulepreload" crossorigin href="/assets/i18n-b.js">\n' +
    '    <link rel="stylesheet" crossorigin href="/assets/index-c.css">\n' +
    '</head><body><div id="root"></div></body></html>';
const MANIFEST = {
    'src/pages/FaqPage.jsx': { file: 'assets/FaqPage-d.js', imports: ['_shared-e.js'], css: ['assets/FaqPage-f.css'] },
    '_shared-e.js': { file: 'assets/shared-e.js' }
};

let distDir;
let spa;
const previous = process.env.ADSENSE_CLIENT;

beforeAll(() => {
    // A legacy production setting cannot opt a deployment back into advertising.
    process.env.ADSENSE_CLIENT = 'ca-pub-1234567890123456';
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'canquery-ad-free-'));
    fs.writeFileSync(path.join(distDir, 'index.html'), TEMPLATE);
    fs.writeFileSync(path.join(distDir, 'asset-manifest.json'), JSON.stringify(MANIFEST));
    spa = express();
    spa.use(helmet({ contentSecurityPolicy: { directives: CSP_DIRECTIVES } }));
    spa.use(require('../routes/seo'));
    spa.get(/.*/, serveSpa(distDir));
});

afterAll(() => {
    if (previous === undefined) delete process.env.ADSENSE_CLIENT;
    else process.env.ADSENSE_CLIENT = previous;
    fs.rmSync(distDir, { recursive: true, force: true });
});

function expectAdFree(res) {
    expect(res.text || '').not.toMatch(/adsbygoogle|google-adsense-account|googlesyndication|ca-pub-|ads:config|nonce=/);
    expect(res.headers['content-security-policy']).toBe(SITE_POLICY);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
}

describe('ad-free pages even with a legacy publisher id', () => {
    it.each(['document', 'empty'])('serves the standard policy and preloads for %s requests', async destination => {
        const res = await request(spa).get('/faq').set('Sec-Fetch-Dest', destination);
        expect(res.status).toBe(200);
        expectAdFree(res);
        expect(res.text).toContain('<script src="/theme-init.js">');
        expect(res.text).toContain('<link rel="modulepreload" crossorigin href="/assets/FaqPage-d.js" />');
        expect(res.text).toContain('<link rel="stylesheet" crossorigin href="/assets/FaqPage-f.css" />');
        expect(res.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    });

    it('publishes no seller file and keeps the standard headers on HEAD', async () => {
        for (const method of ['get', 'head']) {
            const missing = await request(spa)[method]('/ads.txt');
            expect(missing.status).toBe(404);
            expectAdFree(missing);
            expect(missing.text || '').not.toMatch(/google.com, pub-/);
        }
        const head = await request(spa).head('/');
        expect(head.status).toBe(200);
        expectAdFree(head);
    });

    it('keeps analytics controls and omits advertising disclosures', async () => {
        const res = await request(spa).get('/privacy');
        expect(res.status).toBe(200);
        expectAdFree(res);
        expect(res.text).toContain('Global Privacy Control');
        expect(res.text).not.toMatch(/Advertising|aboutads|Google AdSense|settings\/ads/);
    });

    it('keeps error pages ad-free and preserves retry and cache behavior', async () => {
        catalogRead.getDatasetByIdOrName.mockRejectedValueOnce(new Error('Catalogue unavailable'));
        const outage = await request(spa).get('/datasets/roads');
        expect(outage.status).toBe(503);
        expectAdFree(outage);
        expect(outage.headers['cache-control']).toBe('no-store');
        expect(outage.headers['retry-after']).toBe('60');
    });

    it('keeps the OAS amounts pages, where a visitor types an income, free of ads', async () => {
        const oasPages = require('../services/oasPages');
        const oasQueries = require('../db/oasQueries');
        const band = (table, from) => [from, from + 2399, 113890 - from, table === 4 ? 113890 - from : null,
            table === 5 ? null : 190140 - from, table === 5 ? null : 197765 - from];
        const loaded = { period_key: 202612, benefit_year: 2026, benefit_quarter: 4, income_year: 2025, loaded_at: new Date('2026-11-11T12:00:00Z'),
            tables: [1, 2, 3, 4, 5].map(table => ({ table, resource_id: 'r' + table, rows: [band(table, 0), band(table, 2400)] })) };
        // Before a quarter is loaded, and with one: the page is a 200 either way and never an ad page.
        for (const held of [null, loaded]) {
            oasQueries.getOasPeriod.mockResolvedValue(held);
            oasQueries.listOasPeriods.mockResolvedValue(held ? [held] : []);
            oasPages.cache.clear();
            for (const address of ['/oas', '/oas/table-4', '/fr/sv', '/fr/sv/tableau-1']) {
                const res = await request(spa).get(address).set('Sec-Fetch-Dest', 'document').set('Sec-Fetch-Mode', 'navigate');
                expect([address, res.status]).toEqual([address, 200]);
                expectAdFree(res);
                expect(res.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
                expect(Boolean(held)).toBe(!res.text.includes('noindex'));
            }
        }
    });

    it('keeps the portal directory ad-free with and without portals', async () => {
        const portalPages = require('../services/portalPages');
        const visit = () => request(spa).get('/portals').set('Sec-Fetch-Dest', 'document').set('Sec-Fetch-Mode', 'navigate');
        try {
            // Nothing mirrored yet: a 200 that only says so.
            catalogRead.listPortalDirectory.mockResolvedValue([]);
            portalPages.cache.clear();
            const empty = await visit();
            expect(empty.status).toBe(200);
            expect(empty.text).toContain('No open data portal is mirrored here yet.');
            expect(empty.text).toContain('noindex');
            expectAdFree(empty);
            // With a portal to list it is a public page like the others.
            catalogRead.listPortalDirectory.mockResolvedValue([{ id: 'open-canada', kind: 'ckan', name_en: 'Government of Canada Open Data',
                name_fr: 'Données ouvertes du gouvernement du Canada', homepage_url: 'https://open.canada.ca/data/en/', dataset_count: 5,
                table_count: 1, map_count: 0, distinct_datasets: 5, last_synced_at: new Date('2026-11-15T12:00:00Z') }]);
            portalPages.cache.clear();
            const listed = await visit();
            expect(listed.status).toBe(200);
            expect(listed.text).not.toContain('noindex');
            expectAdFree(listed);
        } finally {
            portalPages.cache.clear();
        }
    });
});
