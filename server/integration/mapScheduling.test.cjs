const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const url = process.env.SPATIAL_TEST_DATABASE_URL;
if (!url || url !== process.env.CANQUERY_DATABASE_URL || url !== process.env.COMMERCIAL_TEST_DATABASE_URL) {
    test('map scheduling requires matching disposable database URLs', { skip: true }, () => {});
} else {
    const pool = require('../db/pool');
    const { withMunicipalSyncLock } = require('../db/catalogSyncLock');
    const { startSourceRun, finishSourceRun } = require('../db/catalogWriteQueries');
    const {
        claimJob, finishJob, getMapQueueHealth, upsertMapCandidates,
        recordSourceFailure, recordSourceSuccess
    } = require('../db/mapIndexQueries');
    after(() => pool.end());

    test('manual and scheduled municipal writers contend only on the same portal', async () => {
        const source = randomUUID();
        const run = (id, fn) => withMunicipalSyncLock(pool, id, fn);
        await run(source, async client => {
            assert.deepEqual(await run(source, () => assert.fail('busy writer ran')), { source_id: source, skipped: 'busy' });
            await run(randomUUID(), async other => {
                assert.notEqual(other.processID, client.processID);
                const { rows: [activity] } = await other.query(
                    'SELECT state FROM pg_stat_activity WHERE pid = $1', [client.processID]);
                assert.equal(activity.state, 'idle');
            });
        });
        await assert.rejects(run(source, async () => { throw new Error('upstream failed'); }), /upstream failed/);
        assert.equal(await run(source, async () => 'released'), 'released');
    });

    test('a lost session can close a rolled-back receipt but cannot overwrite a published run', async () => {
        const db = await pool.connect();
        const source = randomUUID();
        try {
            await db.query('BEGIN');
            await db.query(`INSERT INTO catalog_sources(id, kind, name_en, homepage_url, upstream_host)
                VALUES ($1, 'ckan', 'test', 'https://example.test', 'example.test')`, [source]);
            const done = await startSourceRun(db, source);
            const rolledBack = await startSourceRun(db, source);
            const success = { ok: true, finishedAt: new Date(), datasets: 1, resources: 2 };
            const failure = { ok: false, finishedAt: new Date(), error: 'connection lost' };
            assert.equal(await finishSourceRun(db, { id: done, ...success }), true);
            await db.query('SAVEPOINT publication');
            assert.equal(await finishSourceRun(db, { id: rolledBack, ...success }), true);
            await db.query('ROLLBACK TO publication');
            assert.equal(await finishSourceRun(db, { id: done, ...failure }), false);
            assert.equal(await finishSourceRun(db, { id: rolledBack, ...failure }), true);
            assert.equal(await finishSourceRun(db, { id: rolledBack, ...failure }), false);
            const result = await db.query(`SELECT ok, datasets_upserted, resources_upserted, error
                FROM sync_runs WHERE source_id = $1 AND finished_at IS NOT NULL ORDER BY id`, [source]);
            assert.deepEqual(result.rows, [
                { ok: true, datasets_upserted: 1, resources_upserted: 2, error: null },
                { ok: false, datasets_upserted: 0, resources_upserted: 0, error: 'connection lost' }
            ]);
        } finally {
            await db.query('ROLLBACK');
            db.release();
        }
    });

    test('an overdue probe competes with fresh work and eligible portals take turns', async () => {
        const db = await pool.connect();
        const [a, b, c, worker] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
        const recent = new Set();
        const candidates = [
            [a, 'probe', 10000], [a, 'next', 1],
            [b, 'small', 2], [b, 'also-small', 3], [c, 'large', 400]
        ].map(([source, name, expectedBytes]) => ({
            resourceId: source + name, desiredVersion: 'v1', expectedBytes, source
        }));
        const take = async expected => {
            const job = await claimJob(db, worker, null, recent);
            assert.equal(job.resource_id, expected);
            assert.equal((await finishJob(db, job, worker, 'ready')).status, 'ready');
            await recordSourceSuccess(db, job);
            return job;
        };
        try {
            await db.query('BEGIN');
            await db.query(`INSERT INTO catalog_sources(id, kind, name_en, homepage_url, upstream_host)
                SELECT id, 'ckan', id, 'https://example.test', 'example.test' FROM unnest($1::text[]) AS id`, [[a, b, c]]);
            for (const { resourceId, source } of candidates) {
                await db.query(`INSERT INTO resources(id, dataset_id, raw)
                    VALUES ($1, $2, jsonb_build_object('source_id', $2::text))`, [resourceId, source]);
            }
            await upsertMapCandidates(db, candidates.filter(row => row.resourceId !== a + 'next'));
            await db.query(`UPDATE map_index_jobs SET attempts = 1, next_attempt_at = now() - interval '1 hour'
                WHERE resource_id = $1`, [a + 'probe']);
            const { rows: [clock] } = await db.query(`INSERT INTO map_source_cooldowns (source_id, retry_at)
                VALUES ($1, now() - interval '20 minutes') RETURNING retry_at`, [a]);
            assert.deepEqual((await getMapQueueHealth(db)).oldest_pending_at, clock.retry_at);
            assert.equal((await take(a + 'probe')).probe_source_id, a);
            await upsertMapCandidates(db, [candidates[1]]);
            await take(b + 'small');
            await take(c + 'large');
            await take(a + 'next');
            await take(b + 'also-small');
        } finally {
            await db.query('ROLLBACK');
            db.release();
        }
    });

    test('a failed export defers its portal, a different map probes it, and job deadlines remain independent', async () => {
        const db = await pool.connect();
        const portal = randomUUID(), other = randomUUID();
        const [a, b, c, later] = ['a', 'b', 'c', 'later'].map(key => portal + '-' + key);
        const worker = randomUUID(), restarted = randomUUID();
        const candidate = (resourceId, desiredVersion = 'v1') => ({
            resourceId, desiredVersion, expectedBytes: resourceId === a ? 1 : 100
        });
        const state = async id => (await db.query(
            'SELECT status, attempts, indexed_version, failure_code, next_attempt_at FROM map_index_jobs WHERE resource_id = $1', [id]
        )).rows[0];
        try {
            await db.query('BEGIN');
            const baseline = await getMapQueueHealth(db);
            await db.query(`INSERT INTO catalog_sources(id, kind, name_en, homepage_url, upstream_host)
                SELECT id, 'ckan', id, 'https://example.test', 'example.test' FROM unnest($1::text[]) AS id`, [[portal, other]]);
            await db.query(`INSERT INTO resources(id, dataset_id, raw)
                SELECT id, $2, jsonb_build_object('source_id', CASE WHEN id = $3 THEN $4::text ELSE $2 END)
                FROM unnest($1::text[]) AS id`, [[a, b, c, later], portal, c, other]);
            await upsertMapCandidates(db, [candidate(a), candidate(b), candidate(c), candidate(later)]);
            // Old jobs can re-enter the queue on a changed version. A same-version
            // sync touches updated_at but must leave their actual wait unchanged.
            await db.query(`UPDATE map_index_jobs SET created_at = now() - interval '90 days',
                next_attempt_at = now() - interval '2 hours', indexed_version = 'v0'
                WHERE resource_id = ANY($1::text[])`, [[a, b]]);
            await db.query("UPDATE map_index_jobs SET next_attempt_at = now() + interval '2 hours' WHERE resource_id = $1", [later]);
            const untouched = await state(b), originalDelay = await state(later);
            const { rows: [clock] } = await db.query(`SELECT now() + interval '5 minutes' AS due,
                now() - interval '2 minutes' AS eligible, now() + interval '30 minutes' AS retry`);
            const first = await claimJob(db, worker, a);
            const failure = { error: 'HTTP 503', exhausted: false, retryAt: clock.due };
            assert.equal(await recordSourceFailure(db, first, restarted, portal, failure), false);
            assert.equal(await recordSourceFailure(db, first, worker, other, failure), false);
            assert.equal(await recordSourceFailure(db, first, worker, portal, failure), true);
            assert.deepEqual(await state(b), untouched);
            assert.deepEqual(await state(later), originalDelay);
            assert.equal(await claimJob(db, restarted, b), null);
            const unaffected = await claimJob(db, restarted, c);
            await finishJob(db, unaffected, restarted, 'ready');
            const blocked = await getMapQueueHealth(db);
            assert.equal(blocked.pending, baseline.pending + 3);
            assert.equal(blocked.deferred, baseline.deferred + 3);
            assert.equal(blocked.failed, baseline.failed);
            assert.equal(blocked.retrying_sources, baseline.retrying_sources + 1);
            assert.deepEqual(blocked.oldest_pending_at, baseline.oldest_pending_at);
            assert.deepEqual(blocked.next_retry_at, clock.due);

            // Simulate elapsed wall clock without sleeping. The smaller failed
            // map is eligible too, but B gets the next probe.
            await db.query('UPDATE map_source_cooldowns SET retry_at = $2 WHERE source_id = $1', [portal, clock.eligible]);
            await db.query('UPDATE map_index_jobs SET next_attempt_at = $2 WHERE resource_id = $1', [a, clock.eligible]);
            await upsertMapCandidates(db, [candidate(b)]);
            const probing = await getMapQueueHealth(db);
            assert.deepEqual(probing.oldest_pending_at, clock.eligible);
            assert.equal(probing.deferred, baseline.deferred + 1);
            const probe = await claimJob(db, restarted);
            assert.equal(probe.resource_id, b);
            assert.equal(probe.probe_source_id, portal);
            await finishJob(db, probe, restarted, 'ready');
            await recordSourceSuccess(db, probe);
            assert.deepEqual((await getMapQueueHealth(db)).oldest_pending_at, clock.eligible);
            const retry = await claimJob(db, restarted, a);
            assert.equal(retry.probe_source_id, null);
            // A version change invalidates a late failure before it can close
            // the portal or consume the replacement job's first attempt.
            await upsertMapCandidates(db, [candidate(a, 'v2')]);
            assert.equal(await recordSourceFailure(db, retry, restarted, portal, failure), false);
            assert.equal((await state(a)).attempts, 0);
            await db.query('UPDATE map_index_jobs SET attempts = 2 WHERE resource_id = $1', [a]);
            const final = await claimJob(db, restarted, a);
            assert.equal(final.attempts, 3);
            await upsertMapCandidates(db, [candidate(b, 'v2')]);
            assert.equal(await recordSourceFailure(db, final, restarted, portal, {
                error: 'HTTP 503', exhausted: true, retryAt: clock.retry
            }), true);
            await upsertMapCandidates(db, [candidate(a, 'v2'), candidate(b, 'v3')]);
            assert.equal((await state(a)).status, 'failed');
            assert.equal((await state(a)).indexed_version, 'v0');
            assert.equal((await state(b)).status, 'pending');
            assert.equal((await state(b)).attempts, 0);
            assert.equal((await state(b)).failure_code, null);
            assert.equal(await claimJob(db, worker, b), null);
            assert.deepEqual(await state(later), originalDelay);
            const terminal = await getMapQueueHealth(db);
            assert.equal(terminal.failed, baseline.failed + 1);
            assert.equal(terminal.deferred, baseline.deferred + 2);
            assert.deepEqual(terminal.next_retry_at, clock.retry);
        } finally {
            await db.query('ROLLBACK');
            db.release();
        }
    });
}
