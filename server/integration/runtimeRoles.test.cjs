// This suite creates cluster roles and changes only its explicitly isolated DB.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const enabled = process.env.COMMERCIAL_TEST_DATABASE_URL;
if (!enabled || enabled !== process.env.CANQUERY_DATABASE_URL || enabled !== process.env.SPATIAL_TEST_DATABASE_URL) {
    test('runtime roles require three matching disposable database URLs', { skip: true }, () => {});
} else {
    const { Pool } = require('pg');
    const { applyRoleScript, connectAs, dbFor, quoteId } = require('./roleFixture.cjs');
    const { loadCsvIntoStore } = require('../services/csvLoad');
    const { prepareResource } = require('../services/preparationService');
    const { cleanRetiredTables } = require('../services/retiredIngestTables');
    const { claimJob: claimMapJob, getMapQueueHealth, recordSourceFailure } = require('../db/mapIndexQueries');
    const { listNoindexResourceSitemap, listShownNoindexDatasets, listPolicyNoindexDatasets, listPolicyNoindexResources,
        countSitemapDatasets, countSitemapResources, listDatasetSitemap, listResourceSitemap, listChangedSitemapPages,
        listResourcesForDataset, getResourceById, listPinnedCopies, listPortalDirectory } = require('../db/catalogReadQueries');
    const { getResourceRowSample } = require('../db/rowSampleQueries');
    const { readSample, runBatch } = require('../db/chartQueries');
    const { samplePlan } = require('../services/charts/profile');
    const { getLmiaSummary, searchLmiaEmployers, getLmiaEmployerRows, getLmiaEmployer } = require('../db/lmiaQueries');
    const { listOasFiles, listOasPeriods, getOasPeriod } = require('../db/oasQueries');
    const admin = new Pool({ connectionString: enabled });
    const prefix = 'runtime-role-' + randomUUID();
    const table = 'r_' + randomUUID().replaceAll('-', '');
    let job, directory;
    const clients = [];
    const asRole = role => connectAs(admin, role, clients);
    before(async () => {
        await applyRoleScript(admin, path.join(__dirname, '../../deploy/database/runtime-roles.sql'));
        await admin.query('INSERT INTO datasets(id,name) VALUES ($1,$1)', [prefix]);
        await admin.query("INSERT INTO resources(id,dataset_id,format,url) VALUES ($1,$1,'CSV','https://example.test/fixture.csv')", [prefix]);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'canquery-roles-'));
    });
    after(async () => {
        for (const client of clients) {
            await client.query('ROLLBACK');
            await client.query('RESET SESSION AUTHORIZATION');
            client.release();
        }
        await admin.query('DROP TABLE IF EXISTS store.' + quoteId(table));
        for (const relation of ['ingest_jobs','ingested_resources','retired_ingest_tables']) {
            await admin.query('DELETE FROM ' + relation + ' WHERE resource_id=$1', [prefix]);
        }
        await admin.query('DELETE FROM resources WHERE id=$1', [prefix]);
        await admin.query('DELETE FROM datasets WHERE id=$1', [prefix]);
        if (directory) await fs.rm(directory, { recursive: true });
        await admin.end();
    });
    test('runtime identities cannot change catalogue, pins, code-owned schema or the deployment role, nor read the Search Console tables', async () => {
        const { rows: [owner] } = await admin.query('SELECT current_user AS name');
        for (const role of ['canquery_api','canquery_ingest','canquery_map']) {
            const client = await asRole(role);
            for (const sql of ['UPDATE resources SET name_en=name_en WHERE false',
                'INSERT INTO pinned_resources(resource_id) VALUES (\'forbidden\')',
                'CREATE TABLE public.runtime_forbidden(id int)', 'SET ROLE ' + quoteId(owner.name),
                'SELECT * FROM search_console_daily LIMIT 0', 'SELECT * FROM search_console_breakdowns LIMIT 0',
                'SELECT * FROM search_console_query_pages LIMIT 0']) {
                await assert.rejects(client.query(sql), { code: '42501' });
            }
            // Derived summaries have their own bounded cache. Neither worker
            // can read or modify it, and the API cannot bypass bounds with DDL.
            for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
                const { rows: [access] } = await client.query(
                    "SELECT has_table_privilege('public.prepared_summary_cache', $1) AS allowed", [privilege]);
                assert.equal(access.allowed, role === 'canquery_api' && privilege !== 'TRUNCATE');
            }
            if (role === 'canquery_ingest') {
                await assert.rejects(getMapQueueHealth(dbFor(client)), { code: '42501' });
            } else {
                assert.equal(typeof (await getMapQueueHealth(dbFor(client))).deferred, 'number');
            }
            if (role !== 'canquery_map') {
                await assert.rejects(client.query('SELECT * FROM map_source_cooldowns LIMIT 0'), { code: '42501' });
                await assert.rejects(client.query('UPDATE map_source_cooldowns SET needs_probe = false WHERE false'), { code: '42501' });
            }
            await assert.rejects(client.query('DELETE FROM map_source_cooldowns WHERE false'), { code: '42501' });
            // Only the deployment owner writes the resource row samples.
            await assert.rejects(client.query(`INSERT INTO resource_row_samples (resource_id, origin, status, checked_version, next_check_at, failure_code)
                VALUES ('forbidden', 'file', 'failed', 'v', now(), 'error')`), { code: '42501' });
            // Only the deployment owner's build-lmia-history job writes the LMIA history and refreshes its view.
            await assert.rejects(client.query(`INSERT INTO lmia_files (resource_id, period_key, period_kind, period_start, period_end)
                VALUES ('forbidden', 190003, 'quarter', '1900-01-01', '1900-03-31')`), { code: '42501' });
            await assert.rejects(client.query('REFRESH MATERIALIZED VIEW public.lmia_employers'), { code: '42501' });
            // Only the deployment owner's load-oas-amounts job writes the OAS benefit amounts.
            await assert.rejects(client.query(`INSERT INTO oas_files (period_key, table_no, benefit_year, benefit_quarter, income_year,
                resource_id, source_version, content_sha256, row_count)
                VALUES (190003, 1, 1900, 1, 1899, 'forbidden', 'v', repeat('0', 64), 1)`), { code: '42501' });
            await assert.rejects(client.query('DELETE FROM oas_rows WHERE false'), { code: '42501' });
            await assert.rejects(client.query('UPDATE oas_files SET source_version = source_version WHERE false'), { code: '42501' });
            // Every runtime identity reads a resource through the same function: the map worker's role cannot
            // read pins, so the read names that table only when the caller asks for the pin.
            const resource = await getResourceById(prefix, dbFor(client));
            assert.equal(resource.id, prefix);
            assert.equal('pinned' in resource, false);
            if (role === 'canquery_map') {
                await assert.rejects(getResourceById(prefix, dbFor(client), { pinned: true }), { code: '42501' });
            } else {
                assert.equal(typeof (await getResourceById(prefix, dbFor(client), { pinned: true })).pinned, 'boolean');
            }
            // The resource read carries its dataset's stated span and frequency for the pages' summaries.
            assert.ok(['dataset_coverage_start', 'dataset_coverage_end', 'dataset_frequency'].every(column => column in resource));
            // Only a role that may read pins can list the pinned copies, which the API reads for the pages' summaries.
            if (role === 'canquery_map') await assert.rejects(listPinnedCopies(dbFor(client)), { code: '42501' });
            else assert.ok(Array.isArray(await listPinnedCopies(dbFor(client))));
            // Only the API reads which pages Google showed, for the noindex sitemap, and only these two columns;
            // and only the API reads the samples a resource page shows, the LMIA history and the OAS benefit amounts.
            if (role !== 'canquery_api') {
                await assert.rejects(client.query('SELECT * FROM search_console_page_dates LIMIT 0'), { code: '42501' });
                await assert.rejects(client.query('SELECT * FROM resource_row_samples LIMIT 0'), { code: '42501' });
                for (const relation of ['lmia_files', 'lmia_positive_rows', 'lmia_employers', 'oas_files', 'oas_rows', 'oas_periods']) {
                    await assert.rejects(client.query(`SELECT * FROM ${relation} LIMIT 0`), { code: '42501' });
                }
                continue;
            }
            const summary = await getLmiaSummary(dbFor(client));
            assert.ok(summary === null || Array.isArray(summary.periods));
            assert.ok(Number.isInteger((await searchLmiaEmployers({ key: 'forbidden' }, dbFor(client))).total));
            assert.ok(Array.isArray(await getLmiaEmployerRows('forbidden', {}, dbFor(client))));
            assert.equal(await getLmiaEmployer('forbidden', dbFor(client)), null);
            assert.ok(Array.isArray(await listOasFiles(dbFor(client))));
            assert.ok(Array.isArray(await listOasPeriods(dbFor(client))));
            const shown = await getOasPeriod({}, dbFor(client));
            assert.ok(shown === null || Array.isArray(shown.tables));
            assert.equal(await getOasPeriod({ period: 190003 }, dbFor(client)), null);
            assert.equal((await client.query('SELECT count(*)::int AS rows FROM oas_rows WHERE false')).rows[0].rows, 0);
            assert.equal(await getResourceRowSample(prefix, dbFor(client)), null);
            const { fields } = await client.query('SELECT * FROM search_console_page_dates LIMIT 0');
            assert.deepEqual(fields.map(field => field.name), ['data_date', 'page']);
            assert.ok(Array.isArray(await listNoindexResourceSitemap({ pagePrefix: 'https://canquery.com/resources/', days: 28,
                since: '2026-10-17T04:41:02Z', limit: 10 }, dbFor(client))));
            // The index policy reads pins and, for its recrawl lists, the same page-dates view: every statement
            // the API runs for it, as the API.
            const db = dbFor(client);
            const policy = { ids: [prefix], since: '2026-11-16T07:59:59Z', limit: 10 };
            assert.equal(typeof await countSitemapDatasets({ ids: [prefix] }, db), 'number');
            assert.equal(typeof await countSitemapResources(db), 'number');
            assert.ok(Array.isArray(await listDatasetSitemap({ limit: 10, offset: 0, ids: [prefix] }, db)));
            assert.ok(Array.isArray(await listResourceSitemap({ limit: 10, offset: 0 }, db)));
            assert.ok(Array.isArray(await listPolicyNoindexDatasets(policy, db)));
            assert.ok(Array.isArray(await listPolicyNoindexResources(policy, db)));
            assert.ok(Array.isArray(await listNoindexResourceSitemap({ pagePrefix: 'https://canquery.com/resources/', days: 28,
                since: policy.since, limit: 10, scope: 'policy' }, db)));
            assert.ok(Array.isArray(await listShownNoindexDatasets({ ...policy, pagePrefix: 'https://canquery.com/datasets/', days: 28 }, db)));
            const changed = await listChangedSitemapPages({ since: new Date(0), until: new Date(), limit: 10, ids: [prefix] }, db);
            assert.ok(Array.isArray(changed.datasets) && Array.isArray(changed.resources));
            assert.ok((await listResourcesForDataset(prefix, db)).every(row => typeof row.pinned === 'boolean'));
            // The portal directory reads sources, their records, tables, maps, places and sync history in one
            // statement, as the API.
            assert.ok(Array.isArray(await listPortalDirectory({ homes: [[prefix, prefix]] }, db)));
        }
    });
    test('API admits work and takes narrow catalogue locks without arbitrary writes', async () => {
        const client = await asRole('canquery_api');
        job = await prepareResource(prefix, prefix, dbFor(client));
        assert.equal(job.status, 'pending');
        await client.query('BEGIN');
        assert.equal((await client.query('SELECT public.canquery_lock_public_resource($1) AS present', [prefix])).rows[0].present, true);
        const other = await admin.connect();
        try {
            await other.query('BEGIN');
            await other.query("SET LOCAL lock_timeout='50ms'");
            await assert.rejects(other.query('DELETE FROM resources WHERE id=$1', [prefix]), { code: '55P03' });
        } finally { await other.query('ROLLBACK'); other.release(); }
        await client.query('COMMIT');
        await assert.rejects(client.query('SELECT public.canquery_lock_pins()'), { code: '42501' });
        await assert.rejects(client.query('CREATE TABLE store.r_ffff(_id int)'), { code: '42501' });
    });
    test('ingest builds a shared-owner snapshot that API can read and deployment can retire', async () => {
        const client = await asRole('canquery_ingest');
        const filePath = path.join(directory, 'input.csv');
        await fs.writeFile(filePath, 'code,amount\n00123,7\n00234,9\n');
        process.env.CANQUERY_STORE_OWNER_ROLE = 'canquery_store_owner';
        let loaded;
        try {
            await client.query('BEGIN');
            loaded = await loadCsvIntoStore(client, { filePath, tableName: table, delimiter: ',', encoding: 'utf8', maxRows: 10, maxCols: 10 });
            await client.query('SELECT public.canquery_lock_resource_publication($1)', [prefix]);
            await client.query(`INSERT INTO ingested_resources(resource_id,table_name,row_count,columns)
                VALUES ($1,$2,$3,$4)`, [prefix, table, loaded.rowCount, JSON.stringify(loaded.columns)]);
            await client.query('SELECT public.canquery_lock_pins()');
            await client.query('COMMIT');
        } finally { delete process.env.CANQUERY_STORE_OWNER_ROLE; }
        assert.equal((await admin.query('SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid=$1::regclass', ['store.' + table])).rows[0].owner,
            'canquery_store_owner');
        const api = await asRole('canquery_api');
        const { rows } = await api.query('SELECT code FROM store.' + quoteId(table) + ' ORDER BY _id');
        assert.deepEqual(rows.map(row => row.code), ['00123','00234']);
        await assert.rejects(api.query('DROP TABLE store.' + quoteId(table)), { code: '42501' });
        await assert.rejects(api.query('UPDATE store.' + quoteId(table) + ' SET amount=0'), { code: '42501' });
        await api.query('UPDATE ingested_resources SET last_accessed_at=now() WHERE resource_id=$1', [prefix]);
        // The chart engine's two statements under the API's identity: a
        // read-only transaction with its own time and memory bounds.
        const columns = loaded.columns;
        assert.deepEqual(await readSample({ tableName: table, columns, plan: samplePlan({ rowCount: 2, columns }) }, { timeoutMs: 5000, db: api }),
            [['1', '00123', '7'], ['2', '00234', '9']]);
        const batch = await runBatch({ tableName: table, sets: [{ key: { kind: 'category', column: columns[0] }, rank: [{ by: 'sum', measure: 0, limit: 10 }] }],
            measures: [{ column: columns[1], clean: null }, { column: columns[0], clean: { core: 'plain', symbols: '', codes: [], paren: false, missing: [] } }] },
        { timeoutMs: 5000, db: api });
        assert.deepEqual([batch.grand.n, batch.grand.measures[0].sum, batch.grand.measures[1].sum], [2, 16, 357]);
        assert.deepEqual(batch.sets[0].map(group => [group.label, group.measures[0].sum]), [['00123', 7], ['00234', 9]]);
    });
    test('map worker claims its queue and transforms geometry without snapshot access', async () => {
        await admin.query(`UPDATE resources SET raw = '{"source_id":"open-canada"}' WHERE id = $1`, [prefix]);
        await admin.query("INSERT INTO map_index_jobs(resource_id,desired_version,candidate) VALUES ($1,'fixture','{}')", [prefix]);
        const client = await asRole('canquery_map');
        const worker = randomUUID();
        const claimed = await claimMapJob(dbFor(client), worker, prefix);
        assert.equal(claimed.resource_id, prefix);
        await client.query('BEGIN');
        try {
            assert.equal(await recordSourceFailure(client, claimed, worker, 'open-canada', {
                error: 'fixture', exhausted: false, retryAt: new Date(Date.now() + 300_000)
            }), true);
            assert.equal(await claimMapJob(client, worker, prefix), null);
        } finally {
            await client.query('ROLLBACK');
        }
        await client.query('BEGIN');
        await client.query('CREATE TEMP TABLE map_stage(geom geometry(Geometry,4326)) ON COMMIT DROP');
        await client.query('INSERT INTO map_stage VALUES (ST_SetSRID(ST_Point(-79,43),4326))');
        await client.query("INSERT INTO map_store.features(resource_id,feature_id,geom) SELECT $1,1,geom FROM map_stage", [prefix]);
        await client.query('COMMIT');
        await assert.rejects(client.query('SELECT * FROM store.' + quoteId(table)), { code: '42501' });
    });
    test('ingest retirement can drop shared snapshots and pins remain protected', async () => {
        const client = await asRole('canquery_ingest');
        await client.query(`INSERT INTO retired_ingest_tables(table_name,resource_id,byte_size) VALUES ($1,$2,1)`, [table,prefix]);
        await client.query('DELETE FROM ingested_resources WHERE resource_id=$1', [prefix]);
        await cleanRetiredTables(dbFor(client));
        assert.equal((await admin.query('SELECT to_regclass($1) AS name', ['store.' + table])).rows[0].name, null);
    });
}
