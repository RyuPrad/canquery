jest.mock('../db/catalogFacetQueries', () => ({ readDatasetFacets: jest.fn() }));
jest.mock('../db/catalogReadQueries', () => ({ searchDatasets: jest.fn(async () => []) }));

const request = require('supertest');
const metrics = require('../services/catalogReadMetrics');
const { readDatasetFacets } = require('../db/catalogFacetQueries');
const app = require('../app');

test('bounded read metrics distinguish rows, combined requests, counts and cache hits without user content', async () => {
    const path = '/web-api/v1/datasets';
    const marker = 'private-fixture-keyword';
    readDatasetFacets.mockResolvedValue([{ facet: 'total', count: 12 }]);
    await request(app).get(path).query({ q: marker }).expect(200);
    await request(app).get(path + '/search/facets').query({ q: marker }).expect(200);
    await request(app).get(path).query({ q: marker, facets: '1' }).expect(200);
    expect(readDatasetFacets).toHaveBeenCalledTimes(1);
    await expect(metrics.time('save', () => Promise.reject(new Error(marker)))).rejects.toThrow(marker);
    metrics.count(marker);
    const interval = metrics.flush();
    expect(JSON.stringify(interval)).not.toContain(marker);
    expect(interval.counters.facetHit).toBe(1);
    expect(interval.timings.save.failed).toBe(1);
    for (const name of ['rows', 'combined', 'counts', 'facetSQL']) {
        const timing = interval.timings[name];
        expect(timing.count).toBe(1);
        expect(timing.buckets).toHaveLength(interval.upperMs.length + 1);
        expect(timing.buckets.reduce((sum, value) => sum + value)).toBe(1);
    }
    expect(metrics.flush().timings.rows.count).toBe(0);
});

test('a cached page and requests sharing a pending read record only one database call', async () => {
    const pool = require('../db/pool');
    const { searchDatasets } = jest.requireActual('../db/catalogReadQueries');
    const query = jest.spyOn(pool, 'query').mockResolvedValue({ rows: [{ id: 'fixture' }] });
    try {
        const list = () => searchDatasets({ q: 'synthetic', limit: 10, offset: 0 });
        await Promise.all([list(), list()]);
        await list();
        expect(query).toHaveBeenCalledTimes(1);
        const report = metrics.flush();
        expect(report.timings.rowSQL).toMatchObject({ count: 1, failed: 0 });
        expect(report.discoveryCache).toEqual({ hits: 1, joined: 1, misses: 1 });
    } finally {
        query.mockRestore();
        require('../services/catalogReadCache').clear();
    }
});
