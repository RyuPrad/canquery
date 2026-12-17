const {
    WORKER_LOCK_KEYS,
    acquireWorkerLock,
    recoverOrphanedJobs,
    claimJob,
    finishJob,
    requeueJob,
    recordSourceFailure,
    upsertMapCandidates
} = require('../db/mapIndexQueries');

describe('versioned map-index queue', () => {
    test('uses a distinct process-wide advisory lock', async () => {
        const db = { query: jest.fn().mockResolvedValue({ rows: [{ acquired: true }] }) };
        await expect(acquireWorkerLock(db)).resolves.toBe(true);
        expect(db.query).toHaveBeenCalledWith(expect.stringContaining('pg_try_advisory_lock'), WORKER_LOCK_KEYS);
        expect(WORKER_LOCK_KEYS).not.toEqual([1667329649, 2003792491]);
    });

    test('candidate upsert preserves same-version terminal state and resets changed versions', async () => {
        const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
        await upsertMapCandidates(db, [{ resourceId: 'r1', desiredVersion: 'v2', sourceUrl: 'https://example.test' }]);
        const sql = db.query.mock.calls[0][0];
        expect(sql).toContain('map_index_jobs.desired_version = EXCLUDED.desired_version');
        expect(sql).toContain("ELSE 'pending'");
        expect(db.query.mock.calls[0][1][0]).toBe('r1');
    });

    test('recovers leases and claims one pending version with SKIP LOCKED', async () => {
        const db = { query: jest.fn()
            .mockResolvedValueOnce({
                rowCount: 2,
                rows: [
                    { resource_id: 'r1', status: 'pending' },
                    { resource_id: 'r2', status: 'failed' }
                ]
            })
            .mockResolvedValueOnce({ rows: [{ resource_id: 'r1', claimed_version: 'v1', candidate: {}, attempts: 1 }] }) };
        await expect(recoverOrphanedJobs(db, 3)).resolves.toMatchObject({
            rowCount: 2,
            rows: expect.arrayContaining([
                expect.objectContaining({ status: 'pending' }),
                expect.objectContaining({ status: 'failed' })
            ])
        });
        await expect(claimJob(db, '00000000-0000-4000-8000-000000000001')).resolves.toEqual(expect.objectContaining({
            resource_id: 'r1', claimed_version: 'v1'
        }));
        expect(db.query.mock.calls[0][0]).toContain("attempts >= $1 THEN 'failed'");
        expect(db.query.mock.calls[0][0]).toContain('RETURNING resource_id, status');
        expect(db.query.mock.calls[0][1]).toEqual([3]);
        expect(db.query.mock.calls[1][0]).toContain('FOR UPDATE OF j SKIP LOCKED');
        expect(db.query.mock.calls[1][0]).toContain("candidate->>'expectedBytes'");
        expect(db.query.mock.calls[1][0]).toContain("candidate->>'expectedRows'");
        expect(db.query.mock.calls[1][0]).toContain('NULLS LAST');
        expect(db.query.mock.calls[1][0]).toContain('s.eligible_at <= now()');
        expect(db.query.mock.calls[1][0]).toContain('public.map_job_schedule');
    });

    test('terminal and retry transitions are lease and version guarded', async () => {
        const db = { query: jest.fn()
            .mockResolvedValueOnce({ rows: [{ status: 'pending' }] })
            .mockResolvedValueOnce({ rowCount: 1 }) };
        const job = { resource_id: 'r1', claimed_version: 'v1' };
        await expect(finishJob(db, job, 'worker', 'ready', { featureCount: 4 })).resolves.toEqual({ status: 'pending' });
        await expect(requeueJob(db, job, 'worker', 'temporary')).resolves.toBe(true);
        expect(db.query.mock.calls[0][0]).toContain("desired_version <> $3");
        expect(db.query.mock.calls[1][0]).toContain('desired_version = $3');
    });

    test('only a current lease can set a publisher cooldown', async () => {
        const db = { query: jest.fn().mockResolvedValue({ rowCount: 0 }) };
        const job = { resource_id: 'r1', claimed_version: 'v1' };
        const retryAt = new Date();
        await expect(recordSourceFailure(db, job, 'worker', 'source-a', {
            error: 'timeout', exhausted: true, retryAt
        })).resolves.toBe(false);
        expect(db.query).toHaveBeenCalledTimes(1);
        const [sql, params] = db.query.mock.calls[0];
        expect(sql).toContain("j.status = 'running' AND j.worker_id = $2");
        expect(sql).toContain('j.desired_version = $3');
        expect(sql).toContain('INSERT INTO public.map_source_cooldowns');
        expect(params).toEqual(['r1', 'worker', 'v1', 'source-a', true, 'timeout', 'MAP_SOURCE_UNAVAILABLE', retryAt]);
    });
});
