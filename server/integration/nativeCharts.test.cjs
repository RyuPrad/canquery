// The native CI job requires both the release executable and an isolated PostgreSQL
// database. A source-only installation can still run the regular integration suite.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { existsSync } = require('node:fs');
const path = require('node:path');

const url = process.env.CANQUERY_DATABASE_URL;
const disposable = url && url === process.env.SPATIAL_TEST_DATABASE_URL && url === process.env.COMMERCIAL_TEST_DATABASE_URL &&
    process.env.NODE_ENV !== 'production' && process.env.STRIPE_MODE !== 'live';
const executable = path.join(__dirname, '../native/bin/canquery-charts');
if (!disposable || !existsSync(executable)) {
    const reason = !disposable ? 'Native chart tests require three matching disposable database URLs' : 'Native chart executable missing';
    test('native chart prerequisites', { skip: process.env.CHART_NATIVE_TEST_REQUIRED === 'true' ? false : reason }, () => assert.fail(reason));
} else {
    const pool = require('../db/pool');
    const { withSnapshot, snapshotKey } = require('../db/snapshotRead');
    const { readSample, runBatch } = require('../db/chartQueries');
    const { samplePlan, profileSample } = require('../services/charts/profile');
    const AppError = require('../utils/AppError');
    const { quoteIdent } = require('../utils/filterGrammar');
    const engine = require('../services/charts/chartEngine');
    const native = require('../services/charts/native');
    delete process.env.CHART_AUTO_SUMS;
    after(async () => {
        try { await native.close(); } finally { await pool.end(); }
    });

    // Each fixture is visible on both connections. Only drop a table we
    // successfully created, with a name independent of the input data.
    async function fixture(t, rowCount, fields, values = []) {
        const tableName = 'r_' + randomBytes(12).toString('hex');
        const columns = fields.map(([id, type]) => ({ id, type, original_label: id }));
        const expressions = fields.map(([id, , sql]) => sql + ' AS ' + quoteIdent(id));
        const relation = 'store.' + quoteIdent(tableName);
        await pool.query('CREATE TABLE ' + relation + ' AS SELECT i::bigint AS "_id", ' + expressions.join(', ') +
            ' FROM generate_series(1, $1::integer) AS series(i)', [rowCount, ...values]);
        t.after(() => pool.query('DROP TABLE ' + relation));
        return { tableName, columns, rowCount, ingestedAt: '2026-01-01T00:00:00.000Z' };
    }

    function operations() {
        const { profile, counts } = native.stats();
        return { profile, counts };
    }

    // Compare complete responses with independent cold caches. Check the
    // operation counters too, so a silent fallback cannot make parity pass.
    async function compare(table, read, { profile = true, counts = true } = {}) {
        const run = () => withSnapshot(table.tableName, () => read(table));
        const before = operations();
        process.env.CHART_NATIVE_ENABLED = 'false';
        engine.clearCaches();
        const reference = await run();
        assert.deepEqual(operations(), before);
        process.env.CHART_NATIVE_ENABLED = 'true';
        engine.clearCaches();
        const result = await run();
        assert.deepEqual(result, reference);
        const done = operations();
        assert.equal(done.profile - before.profile, Number(profile), 'native profiles');
        assert.equal(done.counts > before.counts, counts, 'native count scans');
        assert.deepEqual(await run(), reference);
        assert.deepEqual(operations(), done, 'cache hits must not run the helper');
        return result;
    }

    const reference = ['Reference number', 'TEXT', "'R-' || i"];
    const status = ['Status', 'TEXT', "CASE WHEN i % 3 = 0 THEN 'Closed' ELSE 'Active' END"];

    // Compare the internal profiles too. A difference in unused evidence
    // may not be visible in the current selection of charts.
    async function compareProfiles(table, name) {
        process.env.CHART_NATIVE_ENABLED = 'true';
        return withSnapshot(table.tableName, async () => {
            const input = { ...table, plan: samplePlan(table) };
            const opts = { timeoutMs: engine.TIMEOUTS.sample };
            const rows = await readSample(input, opts);
            const expected = await profileSample({ ...input, rows });
            const actual = await native.profile(input, opts, () => assert.fail('unexpected fallback for ' + name));
            // The internal protocol, like the website, transports JSON.
            assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)), name);
        });
    }

    test('every chart fixture gives the same bounded profile in both engines', async t => {
        for (const [name, make] of Object.entries(require('../__tests__/fixtures/charts/tables'))) {
            const { columns, rows } = make();
            const fields = columns.map(({ id, type }, i) => {
                assert.ok(['TEXT', 'DATE', 'NUMERIC', 'INTEGER'].includes(type));
                return [id, type, '($' + (i + 2) + '::text[])[i]::' + type];
            });
            const table = await fixture(t, rows.length, fields, columns.map((_, i) => rows.map(row => row[i + 1])));
            await compareProfiles({ ...table, columns }, name);
        }
    });

    test('publisher keys, Unicode boundaries and invisible spaces are data in both engines', async t => {
        const labels = ["'Québec'", 'l’ Atlantique', 'Total\uFEFFCanada', 'Québec\u0085Total',
            'Total: all\u2028ages', 'a'.repeat(79) + '📊', 'Note\uFEFF: provisional', 'Total'];
        const table = await fixture(t, 160, [
            ['constructor', 'TEXT', '($2::text[])[1 + i % 8]'],
            ['__proto__', 'TEXT', "CASE i % 10 WHEN 1 THEN 'constructor' WHEN 2 THEN '__proto__' ELSE i::text END"],
            ['Empty', 'TEXT', 'NULL::text'],
            ['When', 'TIMESTAMPTZ', "timestamptz '2024-01-01 03:00+00' + i * interval '1 day'"]
        ], [labels]);
        await compareProfiles(table, 'edge labels');
        await compare(table, snapshot => engine.analyzeSnapshot(snapshot), { counts: false });
    });

    test('scattered sampling and full counts preserve spelling ties, accents, totals and dates in both languages', async t => {
        const table = await fixture(t, 26002, [
            reference, status,
            ['Bureau', 'TEXT', 'CASE WHEN i <= 2 THEN $2::text ELSE ($3::text[])[1 + (i % 10)] END'],
            ['Award date', 'DATE', "date '2018-01-01' + (i % 607)"],
            ['Description', 'TEXT', "repeat('É', 240) || i"]
        ], [' Total général ', ['École Nord', 'ÉCOLE\u00a0  NORD ', 'Québec', ' QUÉBEC ', 'Québec', 'Ottawa', 'Ottawa', 'Ottawa', 'Ottawa', null]]);
        for (const lang of ['en', 'fr']) {
            const result = await compare(table, async snapshot => {
                const tab = await engine.analyzeSnapshot(snapshot, { lang });
                const card = await engine.analyzeSnapshot(snapshot, { lang, purpose: 'card', limit: 1 });
                const social = await engine.analyzeSnapshot(snapshot, { lang, purpose: 'social' });
                return { tab, card, social };
            });
            assert.equal(result.tab.model.sample.complete, false);
            assert.ok(result.tab.model.sample.rows < table.rowCount);
            assert.equal(result.tab.scope.total_rows_left_out, 2);
            assert.ok(result.tab.charts.some(chart => chart.x.column === 'Bureau'));
        }
    });

    for (const format of ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']) {
        test('small text dates grouped across a leap day use native counts for ' + format, async t => {
            // An extra half-year at the start avoids a uniform one-record-a-day
            // schedule, which the engine intentionally leaves uncharted.
            const table = await fixture(t, 920, [
                reference, ['Award date', 'TEXT', "to_char(date '2019-01-01' + ((i - 1) % 731), $2::text)"]
            ], [format]);
            const result = await compare(table, snapshot => engine.analyzeSnapshot(snapshot));
            const line = result.charts.find(chart => chart.template === 'records_over_time');
            assert.equal(line.points.find(point => point.start === '2020-02-01').value, 29);
        });
    }

    test('category threshold and SQL handling for filtered, searched and custom charts', async t => {
        const fields = [reference, status, ['Amount', 'NUMERIC', '((i % 397) * (1 + i % 3))::numeric / 100']];
        const small = await fixture(t, 9999, fields);
        const large = await fixture(t, 10000, fields);
        await compare(small, snapshot => engine.analyzeSnapshot(snapshot), { counts: false });
        await compare(large, snapshot => engine.analyzeSnapshot(snapshot));
        const sql = { profile: false, counts: false };
        for (const options of [{ q: 'Active' }, { filters: [{ column: 'Status', op: 'eq', value: 'Active' }] }]) {
            const result = await compare(large, snapshot => engine.analyzeSnapshot(snapshot, options), sql);
            assert.equal(result.scope.filtered, true);
        }
        for (const y of [{ agg: 'count' }, { agg: 'sum', column: 'Amount' }, { agg: 'avg', column: 'Amount' }]) {
            const result = await compare(large, snapshot => engine.customChart(snapshot, { x: { column: 'Status' }, y }), sql);
            assert.equal(result.chart.y.agg, y.agg);
        }
        // Enabling sums makes this same eligible count share a batch with
        // decimal arithmetic. PostgreSQL must compute the entire batch.
        process.env.CHART_AUTO_SUMS = 'all';
        try {
            const result = await compare(large, snapshot => engine.analyzeSnapshot(snapshot), { counts: false });
            assert.ok(result.charts.some(chart => chart.y.agg === 'sum'));
        } finally {
            delete process.env.CHART_AUTO_SUMS;
        }
    });

    test('a replacement uses its own model and snapshot even for the same resource', async t => {
        process.env.CHART_NATIVE_ENABLED = 'true';
        const original = await fixture(t, 520, [reference, status]);
        const replacement = await fixture(t, 520, [reference, ['Region', 'TEXT', "CASE WHEN i % 2 = 0 THEN 'East' ELSE 'West' END"]]);
        const analyze = table => withSnapshot('same-resource', () => engine.analyzeSnapshot(table));
        const before = operations();
        const first = await analyze(original);
        const second = await analyze(replacement);
        assert.deepEqual(first.model.columns.map(c => c.id), ['Reference number', 'Status']);
        assert.deepEqual(second.model.columns.map(c => c.id), ['Reference number', 'Region']);
        assert.deepEqual(await analyze(replacement), second);
        assert.equal(operations().profile - before.profile, 2);
    });

    test('a projection over 64 MiB falls back with time left and the next native read succeeds', async t => {
        process.env.CHART_NATIVE_ENABLED = 'true';
        const before = native.stats();
        // Materialize no large fixture. The view streams 70 MB of identical
        // text with only one entry in the dictionary.
        const tableName = 'r_' + randomBytes(12).toString('hex');
        const relation = 'store.' + quoteIdent(tableName);
        const column = { id: 'Region', type: 'TEXT' };
        const rowCount = 350000;
        await pool.query('CREATE VIEW ' + relation + ' AS SELECT i::bigint AS "_id", ' +
            "repeat('X', 200) AS \"Region\" FROM generate_series(1, 350000) s(i)");
        t.after(() => pool.query('DROP VIEW ' + relation));
        const input = { tableName, excluded: [], measures: [], totals: [],
            sets: [{ key: { kind: 'category', column }, rank: [{ by: 'n', limit: 10 }] }] };
        const timeoutMs = engine.TIMEOUTS.batch;
        const result = await withSnapshot(tableName, () => native.counts(input, { rowCount, timeoutMs }, remaining => {
            assert.ok(remaining > 0 && remaining < timeoutMs);
            return runBatch(input, { timeoutMs: remaining });
        }));
        assert.equal(result.grand.n, rowCount);
        assert.equal(native.stats().limits - before.limits, 1);
        assert.equal(native.stats().fallback - before.fallback, 1);
        await compareProfiles(await fixture(t, 20, [reference, status]), 'after limit');
        assert.equal(native.stats().failures, before.failures);
    });

    // Hold a real reader in PostgreSQL without expensive queries or wall-clock
    // assumptions. Observe only the lock on this test's own random table.
    async function untilBlocked(table) {
        const until = Date.now() + 4000;
        while (Date.now() < until) {
            const blocked = await pool.query(
                "SELECT 1 FROM pg_locks JOIN pg_stat_activity USING (pid) WHERE relation = $1::regclass " +
                "AND NOT granted AND application_name = 'canquery-charts'", ['store.' + table.tableName]);
            if (blocked.rowCount) return;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail('native reader did not request the fixture lock');
    }

    test('an interrupted owner releases the helper, a joined preview retries and unrelated work uses SQL', async t => {
        process.env.CHART_NATIVE_ENABLED = 'true';
        const table = await fixture(t, 1200, [reference,
            ['Status', 'TEXT', "CASE WHEN i % 7 = 0 THEN 'Scheduled' WHEN i % 3 = 0 THEN 'Closed' ELSE 'Active' END"]]);
        const other = await fixture(t, 310, [reference, status]);
        const before = native.stats();
        const owner = new AbortController();
        const reason = new AppError('Client disconnected', 499);
        const locker = await pool.connect();
        const run = (signal, purpose = 'tab') => withSnapshot(table.tableName,
            () => engine.analyzeSnapshot(table, { purpose, signal }), pool, { signal });
        let preview;
        try {
            await locker.query('BEGIN');
            await locker.query('LOCK TABLE store.' + quoteIdent(table.tableName) + ' IN ACCESS EXCLUSIVE MODE');
            const stopped = assert.rejects(run(owner.signal), err => err === reason);
            await untilBlocked(table);
            const second = await withSnapshot(other.tableName, () => engine.analyzeSnapshot(other));
            assert.ok(second.charts.length);
            assert.equal(native.stats().busy - before.busy, 1);
            // A joining visitor may leave without cancelling the owner.
            const visitor = new AbortController();
            const left = assert.rejects(withSnapshot(table.tableName, async () => {
                const answer = engine.analyzeSnapshot(table, { signal: visitor.signal });
                await new Promise(resolve => setImmediate(resolve));
                visitor.abort(reason);
                return answer;
            }, pool, { signal: visitor.signal }), err => err === reason);
            await left;
            assert.equal(native.stats().cancelled, before.cancelled);
            // No signal for a shared homepage card. Wait for its snapshot
            // lock so the owner cannot exit before it joins the same work.
            let joined;
            const ready = new Promise(resolve => { joined = resolve; });
            preview = withSnapshot(table.tableName, () => {
                const answer = engine.analyzeSnapshot(table, { purpose: 'card', signal: null });
                joined();
                return answer;
            });
            await ready;
            await new Promise(resolve => setImmediate(resolve));
            owner.abort(reason);
            await stopped;
        } finally {
            owner.abort(reason);
            try { await locker.query('ROLLBACK'); } finally { locker.release(); }
        }
        const result = await preview;
        assert.ok(result.charts.length);
        assert.equal(native.stats().cancelled - before.cancelled, 1);
        assert.equal(native.stats().profile - before.profile, 1);
        assert.equal(native.stats().failures, before.failures);
        const lock = await pool.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS free', [snapshotKey(table.tableName)]);
        assert.equal(lock.rows[0].free, true);
    });
}
