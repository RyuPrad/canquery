const pool = require('./pool');

// A physical table name identifies a snapshot. Repairs can change the
// column metadata without republishing it. Keep both in the revision, using
// the same representation on detail pages, the pin list and cache writes.
// The digest lets a dataset page check a copy without fetching its schema.
const REVISION = `CASE WHEN ir.status = 'ready' THEN
    encode(sha256(convert_to(jsonb_build_array(ir.resource_id, ir.table_name, EXTRACT(EPOCH FROM ir.ingested_at),
        ir.columns, ir.row_count, ir.source_version)::text, 'UTF8')), 'hex') END`;
const MAX_ENTRIES = 500;

// Discard copies outside the bounded working set. A different engine,
// summary format or sample policy makes the old readings unusable.
async function restore(ids, missing, settings, db = pool) {
    const result = await db.query(`
        WITH expired AS (
            DELETE FROM public.prepared_summary_cache WHERE resource_id <> ALL($1::text[]) OR settings <> $3
        )
        SELECT resource_id, revision, summary FROM public.prepared_summary_cache
        WHERE resource_id = ANY($2::text[]) AND settings = $3
    `, [ids, missing, settings]);
    return result.rows;
}

// A copy may have been replaced, unpinned or evicted during the scan. Only
// store the result for the exact revision that was read. Reuse its slot on
// replacement and never touch the prepared copy's own access timestamp.
async function save(id, revision, settings, table, db = pool) {
    const result = await db.query(`
        INSERT INTO public.prepared_summary_cache (resource_id, slot, revision, settings, summary)
        SELECT ir.resource_id, COALESCE(
            (SELECT slot FROM public.prepared_summary_cache WHERE resource_id = $1),
            (SELECT n FROM generate_series(1, $5::int) n
             WHERE NOT EXISTS (SELECT 1 FROM public.prepared_summary_cache WHERE slot = n) LIMIT 1)
        ), $2, $3, $4::jsonb
        FROM ingested_resources ir JOIN pinned_resources pin USING (resource_id)
        WHERE ir.resource_id = $1 AND ${REVISION} = $2
        ON CONFLICT (resource_id) DO UPDATE
        SET revision = excluded.revision, settings = excluded.settings,
            summary = excluded.summary, computed_at = now()
    `, [id, revision, settings, table, MAX_ENTRIES]);
    return result.rowCount === 1;
}

module.exports = { REVISION, MAX_ENTRIES, restore, save };
