const defaultPool = require('../db/pool');
const { withMunicipalSyncLock } = require('../db/catalogSyncLock');
const { getSourceAdapter } = require('./sourceAdapters');
const {
    upsertCatalogSource,
    upsertOrganizations,
    upsertDatasets,
    upsertDatasetSources,
    replaceResources,
    replaceDatasetPlaces,
    replaceResourceMaps,
    refreshOrganizationDatasetCounts,
    sweepMissingDatasets,
    startSourceRun,
    finishSourceRun
} = require('../db/catalogWriteQueries');
const { upsertMapCandidates, sweepMapCandidates } = require('../db/mapIndexQueries');

function uniqueBy(rows, key) {
    return Array.from(new Map(rows.map(row => [row[key], row])).values());
}

function finiteFraction(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 && number <= 1 ? number : fallback;
}

async function mapConcurrent(rows, concurrency, callback) {
    const results = new Array(rows.length);
    let cursor = 0;
    async function worker() {
        while (cursor < rows.length) {
            const index = cursor;
            cursor += 1;
            try {
                results[index] = await callback(rows[index], index);
            } catch (error) {
                results[index] = { status: 'failed', error };
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, worker));
    return results;
}

async function listStoredExternalIds(db, sourceId) {
    const result = await db.query('SELECT external_id FROM dataset_sources WHERE source_id = $1', [sourceId]);
    return result.rows.map(row => row.external_id);
}

async function previewCatalogueDiff(db, sourceId, admittedExternalIds, keptExternalIds) {
    const result = await db.query(`
        WITH existing AS (
            SELECT external_id FROM dataset_sources WHERE source_id = $3
        ), admitted AS (
            SELECT DISTINCT unnest($1::text[]) AS external_id
        ), kept AS (
            SELECT DISTINCT unnest($2::text[]) AS external_id
        )
        SELECT (SELECT count(*)::int FROM existing) AS stored,
               (SELECT count(*)::int FROM admitted i
                WHERE NOT EXISTS (SELECT 1 FROM existing e WHERE e.external_id = i.external_id)) AS would_add,
               (SELECT count(*)::int FROM existing e
                WHERE NOT EXISTS (SELECT 1 FROM kept k WHERE k.external_id = e.external_id)) AS would_delete
    `, [admittedExternalIds, keptExternalIds, sourceId]);
    const row = result.rows[0] || {};
    return {
        stored: Number(row.stored) || 0,
        would_add: Number(row.would_add) || 0,
        would_delete: Number(row.would_delete) || 0
    };
}

async function syncMunicipalSource(source, options = {}) {
    const pool = options.pool || defaultPool;
    if (options.dryRun) return syncSource(source, pool, options);
    let run;
    try {
        return await withMunicipalSyncLock(pool, source.id, async (client, session) => {
            await upsertCatalogSource(client, source);
            run = { id: await startSourceRun(client, source.id), session };
            return syncSource(source, client, options, run);
        });
    } finally {
        // A dead session has released its lock and been discarded. Only the
        // unfinished receipt can be retried on a fresh connection.
        if (run?.failure) {
            try {
                await finishSourceRun(pool, run.failure);
            } catch (error) {
                (options.log || console).error('municipal sync run log failed: ' + error.message);
            }
        }
    }
}

async function syncSource(source, client, {
    dryRun = false,
    limit = null,
    fetchJson,
    concurrency = 2,
    maxFailureFraction = 0.05,
    compareCatalogue = false,
    sourceAdapter,
    knownKeys,
    log = console
} = {}, run) {
    try {
        const adapter = sourceAdapter || getSourceAdapter(source.kind);
        // An adapter that maps changed upstream records back to the identities already stored reads them first.
        const storedKeys = adapter.usesKnownKeys
            ? (dryRun && knownKeys ? knownKeys : await listStoredExternalIds(client, source.id))
            : undefined;
        const discovered = await adapter.discover(source, { fetchJson, knownKeys: storedKeys, limit });
        run?.session.assertConnected();
        const records = limit == null ? discovered : discovered.slice(0, limit);
        const results = await mapConcurrent(records, concurrency, record => adapter.enrichRecord(record, source, { fetchJson }));
        run?.session.assertConnected();
        const included = results.filter(result => result && result.status === 'included').map(result => result.value);
        const excluded = results.filter(result => result && result.status === 'excluded');
        const failed = results.filter(result => result && result.status === 'failed');
        const failureFraction = records.length === 0 ? 0 : failed.length / records.length;
        if (failureFraction > finiteFraction(maxFailureFraction, 0.05)) {
            throw new Error('metadata enrichment failed for ' + failed.length + '/' + records.length + ' records');
        }

        const failedExternalIds = [];
        for (let index = 0; index < results.length; index += 1) {
            if (!results[index] || results[index].status !== 'failed') continue;
            const identity = adapter.identityFor(records[index]);
            if (identity) failedExternalIds.push(adapter.canonicalKey(identity));
            log.warn(source.id + ' record failed: ' + (results[index].error && results[index].error.message));
        }
        const keepExternalIds = Array.from(new Set(included.map(row => row.externalId).concat(failedExternalIds)));
        if (included.length === 0) throw new Error('catalogue source produced no eligible records');

        const summary = {
            source_id: source.id,
            discovered: discovered.length,
            ...(discovered.expansion ? { expansion: discovered.expansion } : {}),
            processed: records.length,
            included: included.length,
            excluded: excluded.length,
            failed: failed.length,
            mappable: included.reduce((count, item) => count +
                (item.maps || (item.map ? [item.map] : [])).length +
                (item.mapCandidates || []).length, 0),
            authoritative: included.filter(item => item.source && item.source.isAuthoritative === true).length,
            licenses: included.reduce((counts, item) => {
                const key = item.source && item.source.licenseUrl || 'none';
                counts[key] = (counts[key] || 0) + 1;
                return counts;
            }, {}),
            relationships: included.flatMap(item => item.places || []).reduce((counts, item) => {
                counts[item.relationship] = (counts[item.relationship] || 0) + 1;
                return counts;
            }, {}),
            map_modes: included.flatMap(item => item.mapCandidates || []).reduce((counts, item) => {
                const key = item.mode || 'ckan-datastore-csv';
                counts[key] = (counts[key] || 0) + 1;
                return counts;
            }, {}),
            formats: included.reduce((counts, item) => {
                const resources = item.resources || (item.resource ? [item.resource] : []);
                for (const resource of resources) {
                    const format = resource && resource.format;
                    if (format) counts[format] = (counts[format] || 0) + 1;
                }
                return counts;
            }, {}),
            places: included.flatMap(item => item.places || []).reduce((counts, item) => {
                counts[item.placeId] = (counts[item.placeId] || 0) + 1;
                return counts;
            }, {}),
            exclusion_reasons: excluded.reduce((counts, item) => {
                counts[item.reason] = (counts[item.reason] || 0) + 1;
                return counts;
            }, {})
        };
        if (dryRun) {
            if (compareCatalogue) {
                summary.catalogue_diff = await previewCatalogueDiff(
                    client,
                    source.id,
                    included.map(row => row.externalId),
                    keepExternalIds
                );
            }
            return summary;
        }

        try {
            await client.query('BEGIN');
            const organizations = uniqueBy(included.map(row => row.organization), 'id');
            const datasets = uniqueBy(included.map(row => row.dataset), 'id');
            const sources = uniqueBy(included.map(row => row.source), 'externalId');
            const resources = uniqueBy(included.flatMap(row => row.resources || (row.resource ? [row.resource] : [])), 'id');
            const datasetIds = datasets.map(row => row.id);
            const places = included.flatMap(row => row.places);
            const maps = included.flatMap(row => row.maps || (row.map ? [row.map] : []));
            const managedMapResourceIds = included
                .filter(row => row.manageMaps !== false)
                .flatMap(row => (row.resources || (row.resource ? [row.resource] : [])).map(resource => resource.id));
            const mapCandidates = included.flatMap(row => row.mapCandidates || []);
            const candidateDatasetIds = included
                .filter(row => row.manageMapCandidates === true)
                .map(row => row.dataset.id);

            await upsertOrganizations(client, organizations);
            await upsertDatasets(client, datasets);
            await upsertDatasetSources(client, sources);
            await replaceResources(client, datasetIds, resources);
            await replaceDatasetPlaces(client, source.id, datasetIds, places);
            await replaceResourceMaps(client, managedMapResourceIds, maps);
            await upsertMapCandidates(client, mapCandidates);
            summary.map_sweep = await sweepMapCandidates(
                client, candidateDatasetIds, mapCandidates.map(candidate => candidate.resourceId)
            );
            if (limit == null) {
                summary.sweep = await sweepMissingDatasets(client, keepExternalIds, {
                    sourceId: source.id,
                    maxDeleteFraction: finiteFraction(source.maxDeleteFraction, 0.1)
                });
            }
            await refreshOrganizationDatasetCounts(client);
            const logged = await finishSourceRun(client, {
                id: run.id, finishedAt: new Date(), ok: true,
                datasets: summary.included, resources: Object.values(summary.formats).reduce((a, b) => a + b, 0)
            });
            if (!logged) throw new Error('municipal sync receipt was no longer open');
            await client.query('COMMIT');
        } catch (error) {
            try { await client.query('ROLLBACK'); } catch {}
            throw error;
        }
        return summary;
    } catch (error) {
        if (run) {
            const { lost } = run.session;
            run.failure = {
                id: run.id, finishedAt: lost?.at || new Date(), ok: false,
                error: (lost?.error || error).message
            };
            if (!lost) {
                try {
                    await finishSourceRun(client, run.failure);
                    run.failure = null;
                } catch {
                    // The caller will retry this receipt after releasing the session.
                }
            }
        }
        throw error;
    }
}

module.exports = { syncMunicipalSource, mapConcurrent, previewCatalogueDiff };
