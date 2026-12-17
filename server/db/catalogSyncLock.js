// Two signed int32 keys spelling "canq" / "sync". A session-level advisory
// lock held on a dedicated client prevents the federal full and incremental
// catalogue syncs from running at the same time.
const CATALOG_SYNC_LOCK_KEYS = [1667329649, 1937337955];

/**
 * Acquire the process-wide federal catalogue sync lock.
 *
 * The returned client must remain checked out for the whole sync run. A busy
 * lock returns null and releases the client immediately so the caller can
 * treat contention as an expected, successful skip.
 */
async function acquireCatalogSyncLock(pool) {
    const client = await pool.connect();
    try {
        const result = await client.query(
            'SELECT pg_try_advisory_lock($1, $2) AS acquired',
            CATALOG_SYNC_LOCK_KEYS
        );
        if (result.rows[0]?.acquired !== true) {
            client.release();
            return null;
        }
        return client;
    } catch (error) {
        client.release();
        throw error;
    }
}

/**
 * Release a previously acquired catalogue sync lock and return its client.
 * The client is released even if PostgreSQL reports an error while unlocking.
 */
async function releaseCatalogSyncLock(client) {
    if (!client) return false;
    try {
        const result = await client.query(
            'SELECT pg_advisory_unlock($1, $2) AS released',
            CATALOG_SYNC_LOCK_KEYS
        );
        return result.rows[0]?.released === true;
    } finally {
        client.release();
    }
}

// Separate two-key namespace from the federal sync and the workers. Keep the
// session through discovery and publication, without an open transaction
// during network I/O. Never return an uncertain session lock to the pool.
async function withMunicipalSyncLock(pool, sourceId, publish) {
    const client = await pool.connect();
    const keys = [0x6d756e69, sourceId]; // "muni" / portal
    let reusable = false;
    const session = {
        lost: null,
        assertConnected() {
            if (this.lost) throw this.lost.error;
        }
    };
    const disconnected = error => { session.lost ||= { error, at: new Date() }; };
    async function unlock() {
        session.assertConnected();
        const result = await client.query('SELECT pg_advisory_unlock($1, hashtext($2)) AS released', keys);
        if (!result.rows[0].released) throw new Error('municipal sync lost its source lock');
        reusable = true;
    }
    client.on('error', disconnected);
    try {
        const lock = await client.query('SELECT pg_try_advisory_lock($1, hashtext($2)) AS acquired', keys);
        if (!lock.rows[0].acquired) {
            reusable = true;
            return { source_id: sourceId, skipped: 'busy' };
        }
        try {
            return await publish(client, session);
        } finally {
            await unlock();
        }
    } finally {
        client.off('error', disconnected);
        client.release(!reusable || Boolean(session.lost));
    }
}

module.exports = {
    CATALOG_SYNC_LOCK_KEYS,
    acquireCatalogSyncLock,
    releaseCatalogSyncLock,
    withMunicipalSyncLock
};
