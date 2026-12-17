jest.mock('../db/rowSampleQueries');
jest.mock('../db/catalogReadQueries');
jest.mock('../db/preparedSummaryQueries', () => ({ MAX_ENTRIES: 500, restore: jest.fn(), save: jest.fn() }));
jest.mock('../db/snapshotRead', () => ({ withSnapshot: async (_id, callback) => callback(), snapshotDb: () => require('../db/pool') }));
jest.mock('../services/queryService');
jest.mock('../services/insightsService', () => ({ analyzeCandidate: jest.fn() }));

const rowSampleQueries = require('../db/rowSampleQueries');
const catalogRead = require('../db/catalogReadQueries');
const queryService = require('../services/queryService');
const { analyzeCandidate } = require('../services/insightsService');
const { resourceVersion } = require('../services/resourceVersion');
const dataSummaries = require('../services/dataSummaries');
const prepared = require('../services/preparedSummaries');

const base = { id: 'r1', dataset_id: 'd1', name_en: 'Permits', format: 'CSV', url: 'https://example.test/permits.csv', size_bytes: 1000,
    dataset_title_en: 'Building permits', dataset_title_fr: 'Permis de construire', raw: { source_id: 'open-canada' } };
const live = { ...base, datastore_active: true };
const revision = 'a'.repeat(64);
const copy = { ...base, summary_revision: revision, ingest_status: 'ready', table_name: 'r_abc', ingested_at: '2026-09-01T00:00:00Z', ingested_row_count: 120, pinned: true,
    ingested_columns: [{ id: '_id', type: 'INTEGER' }, { id: 'province', original_label: 'Province', type: 'TEXT' }, { id: 'amount', type: 'NUMERIC' }] };
const stored = (row, overrides = {}) => ({
    origin: 'datastore', source_version: resourceVersion(row), sampled_at: '2026-12-05T06:00:00Z',
    fields: [{ id: 'ward', label: 'Ward', type: 'int4' }], records: [['3']], columns_total: 4, upstream_total: '5000', ...overrides
});
const chart = { id: 'c1', kind: 'bars', fit: { tab: true, card: true }, x: { type: 'category', column: 'province', label: 'Province' },
    y: { agg: 'count' }, points: [{ label: 'ON', value: 5 }, { label: 'QC', value: 3 }], notes: [], scope: { complete: true, groups_total: 2, groups_shown: 2 } };
const analysis = { model: { shape: 'records', columns: [{ id: 'province', role: 'category' }, { id: 'amount', role: 'measure' }] }, charts: [chart] };

beforeEach(() => {
    jest.resetAllMocks();
    prepared.clear();
    require('../db/preparedSummaryQueries').restore.mockResolvedValue([]);
});

describe('a resource page\'s summary', () => {
    test('says what a live table\'s stored sample holds, with the dataset\'s stated span', async () => {
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(live));
        const row = { ...live, dataset_coverage_start: '2011-01-01 00:00:00', dataset_coverage_end: '2025-12-31 00:00:00', dataset_frequency: 'P1Y' };
        const sample = await dataSummaries.pageSample(row, null);
        const summary = dataSummaries.resourceSummary(row, { sample });
        expect(summary).toMatchObject({
            resource: { id: 'r1', title: { en: 'Permits (CSV)' } },
            table: { origin: 'datastore', rows: 5000, columns_total: 4, columns: [{ id: 'ward', label: 'Ward', type: 'number' }] },
            coverage: { start: '2011-01-01', end: '2025-12-31' }, frequency: 'P1Y', only_table: false
        });
        // The page shows the table itself: its summary carries no first rows.
        expect(summary.table.preview).toBeNull();
    });

    test('shows a pinned copy\'s background reading, else what its first page and catalogue row say', async () => {
        // Not read yet: the first page the page holds.
        const sample = { fields: [{ id: 'province', label: 'Province', type: 'TEXT' }, { id: 'amount', label: 'amount', type: 'NUMERIC' }],
            records: [['Ontario', '5']], columns_total: 2, upstream_total: 120, origin: 'prepared', read_at: copy.ingested_at };
        expect(dataSummaries.resourceSummary(copy, { sample }).table).toMatchObject({ origin: 'prepared', rows: 120, columns_total: 2, shape: null });
        // Without even a first page: the catalogue row.
        expect(dataSummaries.resourceSummary(copy).table).toMatchObject({ origin: 'prepared', rows: 120, columns_total: 2, preview: null });
        // Read in the background: the engine's reading, for this snapshot only.
        const peek = { peek: row => (row.ingested_at === copy.ingested_at ? { origin: 'prepared', rows: 120, columns_total: 2, columns: [], shape: 'records', preview: null, charts: null } : null) };
        expect(dataSummaries.resourceSummary(copy, { sample, prepared: peek }).table.shape).toBe('records');
        expect(dataSummaries.resourceSummary({ ...copy, ingested_at: '2026-10-01T00:00:00Z' }, { sample, prepared: peek }).table.shape).toBeNull();
        // An unpinned copy is never read in the background.
        expect(dataSummaries.resourceSummary({ ...copy, pinned: false }, { sample, prepared: peek }).table.shape).toBeNull();
    });

    test('has only the stated span for a file without a table, and nothing without one', () => {
        const pdf = { ...base, format: 'PDF', url: 'https://example.test/a.pdf' };
        expect(dataSummaries.resourceSummary(pdf)).toBeNull();
        expect(dataSummaries.resourceSummary({ ...pdf, dataset_coverage_start: '2020-01-01', dataset_coverage_end: null }))
            .toMatchObject({ table: null, resource: null, coverage: { start: '2020-01-01', end: null } });
    });

    test('never throws', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        expect(dataSummaries.resourceSummary({ ...copy, ingested_columns: 'broken', get dataset_coverage_start() { throw new Error('boom'); } })).toBeNull();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Data summary skipped for r1'));
        warn.mockRestore();
    });
});

describe('a dataset page\'s summary', () => {
    const dataset = { id: 'd1', title_en: 'Building permits', title_fr: 'Permis', coverage_start: '2011-01-01', coverage_end: null, frequency: 'as_needed' };

    test('describes its first indexable table, in the page\'s order, and says when it is the only one', async () => {
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored({ ...live, id: 'r2' }));
        const resources = [{ ...base, id: 'r0', format: 'PDF', url: 'https://example.test/a.pdf' }, { ...live, id: 'r2' }];
        const summary = await dataSummaries.datasetSummary(dataset, resources);
        expect(rowSampleQueries.getResourceRowSample).toHaveBeenCalledWith('r2');
        expect(summary).toMatchObject({ resource: { id: 'r2', title: { en: 'Permits (CSV)' } }, table: { origin: 'datastore', rows: 5000 },
            coverage: { start: '2011-01-01', end: null }, frequency: 'as_needed', only_table: true });
        const two = await dataSummaries.datasetSummary(dataset, [...resources, { ...live, id: 'r3' }]);
        expect(two.only_table).toBe(false);
    });

    test('uses a pinned copy\'s background reading and reads no sample for it', async () => {
        const peek = { peek: jest.fn(() => ({ origin: 'prepared', rows: 120, columns_total: 2, columns: [], shape: 'records', preview: null, charts: null })) };
        const summary = await dataSummaries.datasetSummary(dataset, [copy, { ...live, id: 'r2' }], { prepared: peek });
        expect(summary.resource.id).toBe('r1');
        expect(summary.table.shape).toBe('records');
        expect(rowSampleQueries.getResourceRowSample).not.toHaveBeenCalled();
        // Not read yet: the span alone.
        expect(await dataSummaries.datasetSummary(dataset, [copy])).toMatchObject({ table: null, resource: null, coverage: { start: '2011-01-01' } });
    });

    test('names the table\'s columns as the dataset\'s only when no other file of it is a table', async () => {
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored({ ...live, id: 'r2' }));
        const withPdf = await dataSummaries.datasetSummary(dataset, [{ ...live, id: 'r2' }, { ...base, id: 'r0', format: 'PDF', url: 'https://example.test/a.pdf' }]);
        expect(withPdf.only_table).toBe(true);
        // A CSV file that CanQuery would prepare on demand is a table too.
        const withCsv = await dataSummaries.datasetSummary(dataset, [{ ...live, id: 'r2' }, { ...base, id: 'r4' }]);
        expect(withCsv.only_table).toBe(false);
    });

    test('reads a live table\'s stored sample also while a visitor\'s prepared copy of it lasts', async () => {
        const visited = { ...live, ingest_status: 'ready', table_name: 'r_x', ingested_at: '2026-12-01T00:00:00Z', pinned: false };
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(visited));
        const summary = await dataSummaries.datasetSummary(dataset, [visited]);
        expect(summary.table).toMatchObject({ origin: 'datastore', rows: 5000 });
    });

    test('says nothing a stored sample holds when samples are hidden', async () => {
        process.env.ROW_SAMPLES_RENDER = 'false';
        try {
            rowSampleQueries.getResourceRowSample.mockResolvedValue(stored({ ...live, id: 'r2' }));
            expect(await dataSummaries.datasetSummary(dataset, [{ ...live, id: 'r2' }])).toMatchObject({ table: null, coverage: { start: '2011-01-01' } });
            expect(rowSampleQueries.getResourceRowSample).not.toHaveBeenCalled();
            const peek = { peek: () => ({ origin: 'prepared', rows: 120, columns_total: 1, columns: [], shape: 'records', preview: [['x']], charts: null }) };
            expect((await dataSummaries.datasetSummary(dataset, [copy], { prepared: peek })).table.preview).toBeNull();
        } finally {
            delete process.env.ROW_SAMPLES_RENDER;
        }
    });

    test('skips a stale or failing sample, and says nothing without a table or a span', async () => {
        rowSampleQueries.getResourceRowSample.mockResolvedValue(stored(live, { source_version: 'older' }));
        expect(await dataSummaries.datasetSummary({ id: 'd1' }, [live])).toBeNull();
        rowSampleQueries.getResourceRowSample.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(stored(live)), 400)));
        expect(await dataSummaries.datasetSummary({ id: 'd1' }, [live])).toBeNull();
        expect(await dataSummaries.datasetSummary({ id: 'd1' }, [{ ...base, format: 'PDF' }])).toBeNull();
        expect(await dataSummaries.datasetSummary({ id: 'd1' }, null)).toBeNull();
    });
});

describe('the background reading of pinned copies', () => {
    const deps = overrides => ({
        listPinnedCopies: jest.fn().mockResolvedValue([{ resource_id: 'r1', summary_revision: revision, ingested_at: copy.ingested_at }]),
        analyze: jest.fn().mockResolvedValue({ analysis, revision, preparedAt: '2026-09-01T00:00:00.000Z' }),
        getResourceById: jest.fn().mockResolvedValue(copy),
        queryRows: jest.fn().mockResolvedValue({ fields: [{ id: 'province', type: 'TEXT' }, { id: 'amount', type: 'NUMERIC' }],
            records: [{ province: 'Ontario', amount: 5 }], total: 120 }),
        withSnapshot: (_id, callback) => callback(),
        pause: jest.fn().mockResolvedValue(),
        restore: jest.fn().mockResolvedValue([]),
        save: jest.fn().mockResolvedValue(true),
        now: () => 1e12,
        warn: jest.fn(),
        ...overrides
    });

    test('reads each copy in both languages with its first rows, and pages show it for that snapshot only', async () => {
        const d = deps();
        expect(await prepared.refreshPreparedSummaries({ deps: d })).toEqual({ read: 1, failed: 0, held: 1 });
        expect(d.analyze.mock.calls.map(call => call.slice(0, 2))).toEqual([['r1', 'en'], ['r1', 'fr']]);
        expect(d.queryRows).toHaveBeenCalledWith(copy, expect.stringMatching(/^cqs1_/));
        expect(prepared.peek(copy)).toMatchObject({ origin: 'prepared', rows: 120, shape: 'records',
            columns: [{ id: 'province', label: 'Province', role: 'category' }, { id: 'amount', role: 'measure' }],
            preview: [['Ontario', '5']], charts: { en: { id: 'c1' }, fr: { id: 'c1' } } });
        expect(prepared.peek({ ...copy, ingested_at: '2026-10-01T00:00:00Z' })).toBeNull();
        expect(prepared.peek({ ...copy, id: 'r9' })).toBeNull();
    });

    test('reads a copy again only when its snapshot changes, and forgets copies no longer pinned', async () => {
        let now = 1e12;
        const d = deps({ now: () => now });
        await prepared.refreshPreparedSummaries({ deps: d });
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(d.analyze).toHaveBeenCalledTimes(2);
        // A snapshot's reading never changes.
        now += 10 * 24 * 60 * 60 * 1000;
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(d.analyze).toHaveBeenCalledTimes(2);
        d.listPinnedCopies.mockResolvedValue([{ resource_id: 'r1', summary_revision: revision, ingested_at: '2026-10-01T00:00:00Z' }]);
        d.getResourceById.mockResolvedValue({ ...copy, ingested_at: '2026-10-01T00:00:00Z' });
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(d.analyze).toHaveBeenCalledTimes(4);
        expect(prepared.peek({ ...copy, ingested_at: '2026-10-01T00:00:00Z' })).not.toBeNull();
        d.listPinnedCopies.mockResolvedValue([]);
        expect(await prepared.refreshPreparedSummaries({ deps: d })).toEqual({ read: 0, failed: 0, held: 0 });
        expect(prepared.peek({ ...copy, ingested_at: '2026-10-01T00:00:00Z' })).toBeNull();
    });

    test('a cache outage falls back to memory and retries saving without more scans', async () => {
        const d = deps();
        d.restore.mockRejectedValueOnce(new Error('no permission'));
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(prepared.peek(copy)?.shape).toBe('records');
        expect(d.save).not.toHaveBeenCalled();
        expect(d.warn).toHaveBeenCalledWith('[prepared-summaries] persistence unavailable');
        d.save.mockRejectedValueOnce(new Error('connection lost'));
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(prepared.peek(copy)?.shape).toBe('records');
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(d.save).toHaveBeenCalledTimes(2);
        expect(d.analyze).toHaveBeenCalledTimes(2);
        expect(d.queryRows).toHaveBeenCalledTimes(1);
    });

    test('a same-time replacement between readings cannot mix revisions or persist a partial reading', async () => {
        const d = deps();
        d.analyze.mockResolvedValueOnce({ analysis, preparedAt: '2026-09-01T00:00:00.000Z', revision: 'b'.repeat(64) });
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(prepared.peek(copy).charts).toEqual({ en: null, fr: expect.objectContaining({ id: 'c1' }) });
        expect(prepared.peek({ ...copy, summary_revision: 'b'.repeat(64) })).toBeNull();
        expect(prepared.peek({ ...copy, pinned: false })).toBeNull();
        expect(d.save).not.toHaveBeenCalled();
    });

    test('one cache constraint failure leaves the other pins writable', async () => {
        const d = deps({
            listPinnedCopies: async () => ['r1', 'r2'].map(resource_id => ({
                resource_id, summary_revision: revision, ingested_at: copy.ingested_at
            })),
            getResourceById: async id => ({ ...copy, id })
        });
        d.save.mockRejectedValueOnce(Object.assign(new Error('slot in use'), { code: '23505' }));
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(d.save.mock.calls.map(call => call[0])).toEqual(['r1', 'r2']);
        expect(prepared.peek(copy)?.shape).toBe('records');
        expect(prepared.peek({ ...copy, id: 'r2' })?.shape).toBe('records');
    });

    test('an incomplete first-row read stays retryable and cannot become a permanent cache hit', async () => {
        const d = deps();
        d.queryRows.mockRejectedValueOnce(new Error('timeout'));
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(prepared.peek(copy)).toMatchObject({ preview: null, shape: 'records' });
        expect(d.save).not.toHaveBeenCalled();
        d.now = () => 1e12 + prepared.RETRY_MS;
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(d.save).toHaveBeenCalledTimes(1);
        expect(prepared.peek(copy).preview).toHaveLength(1);
    });

    test('tries a reading that missed a part again later, waiting longer each time, until it is whole', async () => {
        let now = 1e12;
        const d = deps({ now: () => now, analyze: jest.fn().mockRejectedValue(Object.assign(new Error('busy'), { publicCode: 'CHARTS_BUSY' })) });
        const pass = () => prepared.refreshPreparedSummaries({ deps: d });
        await pass();
        expect(d.analyze).toHaveBeenCalledTimes(2);
        expect(prepared.peek(copy)).toMatchObject({ shape: null, charts: null });
        now += prepared.RETRY_MS - 1;
        await pass();
        expect(d.analyze).toHaveBeenCalledTimes(2);
        now += 1;
        await pass();
        expect(d.analyze).toHaveBeenCalledTimes(4);
        // Four times longer after a second miss.
        now += prepared.RETRY_MS;
        await pass();
        expect(d.analyze).toHaveBeenCalledTimes(4);
        now += 3 * prepared.RETRY_MS;
        await pass();
        expect(d.analyze).toHaveBeenCalledTimes(6);
        // Once whole, it stays.
        d.analyze.mockResolvedValue({ analysis, revision, preparedAt: '2026-09-01T00:00:00.000Z' });
        now += 16 * prepared.RETRY_MS;
        await pass();
        expect(d.analyze).toHaveBeenCalledTimes(8);
        expect(prepared.peek(copy).shape).toBe('records');
        now += 100 * prepared.RETRY_MS;
        await pass();
        expect(d.analyze).toHaveBeenCalledTimes(8);
    });

    test('describes a copy the engine cannot read without its reading, and drops a reading of an older snapshot', async () => {
        const d = deps({ analyze: jest.fn().mockRejectedValue(Object.assign(new Error('too large'), { publicCode: 'CHARTS_TIMEOUT' })) });
        await prepared.refreshPreparedSummaries({ deps: d });
        expect(prepared.peek(copy)).toMatchObject({ rows: 120, shape: null, charts: null, preview: [['Ontario', '5']] });
        prepared.clear();
        const older = deps({ analyze: jest.fn().mockResolvedValue({ analysis, revision, preparedAt: '2026-08-01T00:00:00.000Z' }) });
        await prepared.refreshPreparedSummaries({ deps: older });
        expect(prepared.peek(copy)).toMatchObject({ shape: null, charts: null });
        // The table replaced between the two readings: the English one, of the older snapshot, is left out.
        prepared.clear();
        const french = { ...analysis, charts: [{ ...analysis.charts[0], id: 'c-fr' }] };
        const mixed = deps({ analyze: jest.fn(async (_id, lang) => (lang === 'en' ? { analysis, revision, preparedAt: '2026-08-01T00:00:00.000Z' }
            : { analysis: french, revision, preparedAt: '2026-09-01T00:00:00.000Z' })) });
        await prepared.refreshPreparedSummaries({ deps: mixed });
        expect(prepared.peek(copy).charts).toEqual({ en: null, fr: expect.objectContaining({ id: 'c-fr' }) });
    });

    test('keeps going past a copy that fails, stops between copies when asked, and paces itself', async () => {
        const d = deps({
            listPinnedCopies: jest.fn().mockResolvedValue([{ resource_id: 'bad', ingested_at: copy.ingested_at }, { resource_id: 'r1', summary_revision: revision, ingested_at: copy.ingested_at }]),
            getResourceById: jest.fn(async id => { if (id === 'bad') throw new Error('gone'); return copy; })
        });
        expect(await prepared.refreshPreparedSummaries({ deps: d })).toEqual({ read: 1, failed: 1, held: 1 });
        expect(d.warn).toHaveBeenCalledWith('[prepared-summaries] 1 of 2 copies could not be read');
        expect(d.pause).toHaveBeenCalledTimes(2);
        expect(d.pause.mock.calls[0][0]).toBe(prepared.PACE_MS);
        // Stopped during a copy's first reading: no second reading, no first rows, no more copies.
        prepared.clear();
        const controller = new AbortController();
        const stopping = deps({ analyze: jest.fn(async () => { controller.abort(); return null; }),
            listPinnedCopies: jest.fn().mockResolvedValue([{ resource_id: 'r1', summary_revision: revision, ingested_at: copy.ingested_at }, { resource_id: 'r2', ingested_at: copy.ingested_at }]) });
        expect(await prepared.refreshPreparedSummaries({ deps: stopping, signal: controller.signal })).toEqual({ read: 0, failed: 0, held: 0 });
        expect(stopping.analyze).toHaveBeenCalledTimes(1);
        expect(stopping.getResourceById).not.toHaveBeenCalled();
    });

    test('waits between copies no longer than it is let', async () => {
        const controller = new AbortController();
        const waited = prepared.pause(60 * 60 * 1000, controller.signal);
        controller.abort();
        await expect(waited).resolves.toBeUndefined();
        await expect(prepared.pause(60 * 60 * 1000, controller.signal)).resolves.toBeUndefined();
    });

    test('reads no first rows when samples are hidden', async () => {
        process.env.ROW_SAMPLES_RENDER = 'false';
        try {
            const d = deps();
            await prepared.refreshPreparedSummaries({ deps: d });
            expect(d.queryRows).not.toHaveBeenCalled();
            expect(prepared.peek(copy)).toMatchObject({ shape: 'records', preview: null });
        } finally {
            delete process.env.ROW_SAMPLES_RENDER;
        }
    });

    test('reads the first rows without renewing the copy or counting a visit', async () => {
        queryService.queryResource.mockResolvedValue({ fields: [], records: [], total: 0 });
        catalogRead.listPinnedCopies.mockResolvedValue([{ resource_id: 'r1', summary_revision: revision, ingested_at: copy.ingested_at }]);
        catalogRead.getResourceById.mockResolvedValue(copy);
        analyzeCandidate.mockResolvedValue(null);
        await prepared.refreshPreparedSummaries({ deps: { pause: async () => {} } });
        expect(queryService.queryResource).toHaveBeenCalledWith('r1', { limit: 10, offset: 0, snapshot: expect.stringMatching(/^cqs1_/) },
            { initial: copy, touch: false, log: false });
        expect(analyzeCandidate).toHaveBeenCalledWith({ resource_id: 'r1' }, 'en', { signal: undefined });
    });

    test('restores immediately, delays scans, runs one pass at a time and stops', async () => {
        jest.useFakeTimers();
        try {
            const d = deps({ pause: prepared.pause });
            const stop = prepared.startPreparedSummaryWarming({ delayMs: 1000, intervalMs: 5000, deps: d });
            await jest.advanceTimersByTimeAsync(0);
            expect(d.restore).toHaveBeenCalledTimes(1);
            expect(d.analyze).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1000);
            expect(d.analyze).toHaveBeenCalledTimes(2);
            await jest.advanceTimersByTimeAsync(4000);
            expect(d.listPinnedCopies).toHaveBeenCalledTimes(1);
            await jest.advanceTimersByTimeAsync(5000);
            expect(d.listPinnedCopies).toHaveBeenCalledTimes(2);
            stop();
            await jest.advanceTimersByTimeAsync(20000);
            expect(d.listPinnedCopies).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });
});
