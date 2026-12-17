// Exercise a real bilingual scan, snapshot locks, first rows and a restart.
// Cache reads and writes use a transaction so the global prune is rolled back.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const url = process.env.SPATIAL_TEST_DATABASE_URL;

if (!url || url !== process.env.CANQUERY_DATABASE_URL || url !== process.env.COMMERCIAL_TEST_DATABASE_URL ||
    process.env.NODE_ENV === 'production' || process.env.STRIPE_MODE === 'live') {
    test('prepared summaries require matching disposable database URLs', { skip: true }, () => {});
} else {
    const pool = require('../db/pool');
    const queries = require('../db/catalogReadQueries');
    const cache = require('../db/preparedSummaryQueries');
    const prepared = require('../services/preparedSummaries');
    const { datasetSummary } = require('../services/dataSummaries');
    const metrics = require('../services/catalogReadMetrics');
    const engine = require('../services/charts/chartEngine');
    const { cleanEvents } = require('../__tests__/fixtures/charts/tables');

    after(() => pool.end());

    test('a restart reuses only current pinned readings without scanning or renewing snapshots', async () => {
        const table = 'r_' + randomBytes(12).toString('hex');
        const id = 'summary-' + table;
        const { columns, rows } = cleanEvents();
        const originalSamples = process.env.ROW_SAMPLES_RENDER;
        const originalSums = process.env.CHART_AUTO_SUMS;
        const db = await pool.connect();
        const deps = {
            listPinnedCopies: async () => (await queries.listPinnedCopies(db)).filter(copy => copy.resource_id === id),
            restore: (...args) => cache.restore(...args, db),
            save: (...args) => cache.save(...args, db),
            pause: async () => {}
        };
        const pass = () => prepared.refreshPreparedSummaries({ deps });
        const row = () => queries.getResourceById(id, db, { pinned: true });
        const saved = async () => (await db.query('SELECT * FROM public.prepared_summary_cache WHERE resource_id = $1', [id])).rows[0];
        delete process.env.ROW_SAMPLES_RENDER;
        delete process.env.CHART_AUTO_SUMS;
        try {
            await db.query('CREATE TABLE store."' + table + '" (_id bigint, "Corporation number" bigint, "Incorporation date" date, ' +
                '"Jurisdiction" text, "Status" text, "Share capital" bigint)');
            const marks = rows.map((_, i) => '(' + rows[i].map((_, j) => '$' + (i * 6 + j + 1)).join(',') + ')');
            await db.query('INSERT INTO store."' + table + '" VALUES ' + marks.join(','), rows.flat());
            await db.query('INSERT INTO datasets (id, name) VALUES ($1,$1)', [id]);
            await db.query("INSERT INTO resources (id, dataset_id, format) VALUES ($1,$1,'CSV')", [id]);
            await db.query(`INSERT INTO ingested_resources (resource_id, table_name, columns, row_count, last_accessed_at)
                VALUES ($1, $2, $3::jsonb, $4, '2026-01-01T00:00:00Z')`, [id, table, JSON.stringify(columns), rows.length]);
            await db.query('INSERT INTO pinned_resources (resource_id) VALUES ($1)', [id]);
            await db.query('BEGIN');
            const current = await row();
            const files = await queries.listResourcesForDataset(id, db);
            assert.match(current.summary_revision, /^[0-9a-f]{64}$/);
            assert.equal(files[0].summary_revision, current.summary_revision);
            assert.equal(files[0].ingested_columns, undefined);
            assert.equal(files[0].table_name, undefined);

            assert.deepEqual(await pass(), { read: 1, failed: 0, held: 1 });
            const first = await saved();
            assert.ok(first?.summary?.charts?.en && first.summary.charts.fr);
            assert.ok(first.summary.preview.length);
            assert.equal(first.revision, current.summary_revision);
            assert.equal((await row()).last_accessed_at.toISOString(), '2026-01-01T00:00:00.000Z');
            assert.equal((await db.query('SELECT 1 FROM query_log WHERE resource_id = $1', [id])).rowCount, 0);

            prepared.clear();
            engine.clearCaches();
            metrics.flush();
            assert.deepEqual(await pass(), { read: 0, failed: 0, held: 1 });
            const report = metrics.flush();
            assert.equal(report.timings.summarize.count, 0);
            assert.equal(report.timings.save.count, 0);
            assert.equal(report.counters.restored, 1);
            assert.deepEqual(prepared.peek(current), first.summary);
            assert.deepEqual((await datasetSummary({ id }, files)).table, first.summary);

            // A corrected schema can keep the same publication timestamp.
            await db.query("UPDATE ingested_resources SET columns = jsonb_set(columns, '{1,original_label}', $2::jsonb) WHERE resource_id = $1",
                [id, JSON.stringify('Corrected label')]);
            const corrected = await row();
            assert.notEqual(corrected.summary_revision, first.revision);
            assert.equal(prepared.peek(corrected), null);
            assert.equal(await cache.save(id, first.revision, first.settings, first.summary, db), false);
            await db.query('UPDATE ingested_resources SET table_name = $2 WHERE resource_id = $1', [id, table + '_1']);
            assert.notEqual((await row()).summary_revision, corrected.summary_revision);
            await db.query('UPDATE ingested_resources SET table_name = $2, columns = $3::jsonb WHERE resource_id = $1',
                [id, table, JSON.stringify(columns)]);

            process.env.CHART_AUTO_SUMS = 'all';
            assert.equal(prepared.peek(current), null);
            assert.equal((await pass()).read, 1);
            assert.notEqual((await saved()).settings, first.settings);
            process.env.ROW_SAMPLES_RENDER = 'false';
            assert.equal(prepared.peek(current), null);
            assert.equal((await pass()).read, 1);
            assert.equal((await saved()).summary.preview, null);
            prepared.clear();
            assert.equal((await pass()).read, 0);
            assert.equal((await datasetSummary({ id }, files)).table.preview, null);

            for (const parent of ['pinned_resources', 'ingested_resources']) {
                await db.query('SAVEPOINT before_removal');
                await db.query('DELETE FROM ' + parent + ' WHERE resource_id = $1', [id]);
                assert.equal(await saved(), undefined);
                assert.equal(prepared.peek(await row()), null);
                await db.query('ROLLBACK TO before_removal');
            }
            for (const change of ["summary = summary || jsonb_build_object('large', repeat('a', 65536))", 'slot = 501']) {
                await db.query('SAVEPOINT before_invalid');
                await assert.rejects(db.query('UPDATE public.prepared_summary_cache SET ' + change + ' WHERE resource_id = $1', [id]),
                    { code: '23514' });
                await db.query('ROLLBACK TO before_invalid');
            }
            await cache.restore([], [], first.settings, db);
            assert.equal(await saved(), undefined);
        } finally {
            if (originalSamples === undefined) delete process.env.ROW_SAMPLES_RENDER;
            else process.env.ROW_SAMPLES_RENDER = originalSamples;
            if (originalSums === undefined) delete process.env.CHART_AUTO_SUMS;
            else process.env.CHART_AUTO_SUMS = originalSums;
            try {
                await db.query('ROLLBACK');
                for (const relation of ['query_log', 'pinned_resources', 'ingested_resources']) {
                    await db.query('DELETE FROM ' + relation + ' WHERE resource_id = $1', [id]);
                }
                await db.query('DELETE FROM resources WHERE id = $1', [id]);
                await db.query('DELETE FROM datasets WHERE id = $1', [id]);
                await db.query('DROP TABLE IF EXISTS store."' + table + '"');
            } finally {
                db.release();
            }
        }
    });
}
