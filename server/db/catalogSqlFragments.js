// Shared dataset search conditions. The paged list and the facet counts are
// built from these fragments, so meta.total always describes the same records
// a client can page through. Fragments receive positional parameter text
// ($n) from their caller and never interpolate request values.

const LEVELS = ['federal', 'provincial', 'municipal'];

// Request lists are deduplicated and sorted, so equivalent searches share one
// cache entry. Scalars are accepted for existing callers.
function listParam(value, transform = item => item) {
    const items = (Array.isArray(value) ? value : [value])
        .filter(item => typeof item === 'string')
        .map(item => transform(item.trim()))
        .filter(Boolean);
    return items.length ? Array.from(new Set(items)).sort() : null;
}

const upper = value => value.toUpperCase();

function selectedPlaceCte(param) {
    return `selected_place AS (
    SELECT p.id, p.parent_id, 0 AS depth
    FROM places p
    WHERE ${param}::text IS NOT NULL
      AND (p.id = ${param} OR p.slug = ${param} OR EXISTS (
          SELECT 1 FROM place_aliases pa WHERE pa.place_id = p.id AND pa.slug = ${param}
      ))
    UNION ALL
    SELECT parent.id, parent.parent_id, selected_place.depth + 1
    FROM places parent
    JOIN selected_place ON selected_place.parent_id = parent.id
)`;
}

// Federal records declare their jurisdiction. Other sources are placed by the
// kind of their direct place: a provincial or territorial portal, or a
// regional or municipal one.
function levelFromKinds(kind) {
    return `CASE WHEN bool_or(${kind} IN ('province', 'territory')) THEN 'provincial'
        WHEN bool_or(${kind} IN ('region', 'municipality')) THEN 'municipal'
        WHEN bool_or(${kind} = 'country') THEN 'federal' END`;
}

// Compute the fallback once per dataset. A correlated aggregate across the
// whole catalogue can make even a short page pay for PostgreSQL JIT.
const PLACE_LEVELS = `SELECT dp.dataset_id, ${levelFromKinds('p.kind')} AS level
    FROM dataset_places dp JOIN places p ON p.id = dp.place_id
    WHERE dp.relationship = 'direct'
    GROUP BY dp.dataset_id`;

// Same definition as queryable_count: a live DataStore table or a ready
// prepared copy. Uncorrelated sets are hashed once per statement.
const HAS_TABLE = `d.id IN (
    SELECT rq.dataset_id FROM resources rq WHERE rq.datastore_active
    UNION
    SELECT ri.dataset_id FROM ingested_resources iq JOIN resources ri ON ri.id = iq.resource_id
    WHERE iq.status = 'ready')`;

const HAS_MAP = `d.id IN (
    SELECT r3.dataset_id FROM resource_maps rm3 JOIN resources r3 ON r3.id = rm3.resource_id)`;

const match = {
    search: expression => `d.search_tsv @@ (to_tsquery('english', ${expression}) || to_tsquery('french', ${expression}))`,
    org: param => `o.name = ANY(${param}::text[])`,
    format: param => `EXISTS (
               SELECT 1 FROM resources r2
               WHERE r2.dataset_id = d.id AND r2.format = ANY(${param}::text[]))`,
    keyword: param => `(d.keywords_en && ${param}::text[] OR d.keywords_fr && ${param}::text[])`,
    source: param => `EXISTS (
               SELECT 1 FROM dataset_sources ds2 WHERE ds2.dataset_id = d.id AND ds2.source_id = ANY(${param}::text[]))`,
    level: param => `(d.jurisdiction = ANY(${param}::text[]) OR (
        d.jurisdiction IS NULL AND d.id IN (
            SELECT pl.dataset_id FROM (${PLACE_LEVELS}) pl WHERE pl.level = ANY(${param}::text[])
        )))`
};

// A data-bearing resource: a live DataStore table, a prepared copy, a map, or a
// CSV/XLSX/XLS file CanQuery can prepare within its caps. Mirrors
// resourceCapabilities.isIngestableFile; the caps arrive as positional
// parameters so the SQL tracks config/ingest.js. It tells the two kinds of
// noindex resource page apart in the recrawl sitemaps: download-only pages
// (not data-bearing, noindex since October 2026) and the data-bearing pages
// the index policy below turned noindex.
//
// A publisher's count is text. Only a run of digits short enough for its type
// is cast (a CASE, whose order PostgreSQL keeps), so no value can fail the
// read; a longer run of digits is over any cap, and text that is not a count
// says nothing, as in the JavaScript rule. The two rules still part on values
// no adapter writes: a count such as "1e9", " 500 " or 5000000.5, a file
// address that is not an absolute http(s) one, or one with text after ".zip".
const withinCap = (value, digits, type, cap) => `CASE
              WHEN coalesce(${value}, '') ~ '^\\d{1,${digits}}$' THEN (${value})::${type} <= ${cap}::${type}
              ELSE coalesce(${value}, '') !~ '^\\d+$' END`;
// Both resource_id columns are primary keys. Reading each set once keeps
// the recrawl and IndexNow scans inexpensive even on a large catalogue.
function dataBearingResource({ csvCap, xlsxCap, maxRows, maxCols }) {
    return `(r.datastore_active
     OR r.id IN (SELECT ir.resource_id FROM ingested_resources ir WHERE ir.status = 'ready')
     OR r.id IN (SELECT rm.resource_id FROM resource_maps rm)
     OR (r.format IN ('CSV', 'XLSX', 'XLS')
         AND NOT (r.format = 'CSV' AND split_part(coalesce(r.url, ''), '?', 1) ~* '\\.zip$')
         AND (r.size_bytes IS NULL OR r.size_bytes <= CASE WHEN r.format = 'CSV' THEN ${csvCap}::bigint ELSE ${xlsxCap}::bigint END)
         AND (jsonb_typeof(r.raw) IS DISTINCT FROM 'object' OR ${withinCap("r.raw->>'record_count'", 18, 'bigint', maxRows)})
         AND (jsonb_typeof(r.raw) IS DISTINCT FROM 'object' OR ${withinCap("r.raw->>'field_count'", 9, 'int', maxCols)})))`;
}

// The pages a search engine may index (services/indexPolicy.js is the same
// rule in JavaScript). Only the resource page carries the map guide. Its
// parent dataset must still qualify on its own through a stable table, a
// published article or a hub. Uncorrelated sets, hashed once.
const STABLE_TABLE_IDS = `SELECT tr.id FROM resources tr WHERE tr.datastore_active
        UNION
        SELECT ti.resource_id FROM ingested_resources ti
        JOIN pinned_resources tp ON tp.resource_id = ti.resource_id
        WHERE ti.status = 'ready'`;
// Verify just the handful of reviewed ids against the catalogue. A missing
// layer or field also removes the city's featured link (config/mapGuides.js).
const guidedMaps = param => `SELECT g.id, g.place, g.reviewed
    FROM jsonb_to_recordset(${param}::jsonb)
        AS g(id text, dataset_id text, place text, geometry text, fields jsonb, reviewed timestamptz)
    JOIN resources file ON file.id = g.id AND file.dataset_id = g.dataset_id
    JOIN resource_maps m ON m.resource_id = file.id AND m.provider = 'arcgis'
        AND m.geometry_type = g.geometry AND m.fields @> g.fields
    WHERE EXISTS (
        SELECT 1 FROM dataset_places dp JOIN places p ON p.id = dp.place_id
        WHERE dp.dataset_id = file.dataset_id AND dp.relationship = 'direct' AND p.slug = g.place
    )`;
// Verify the layers once per statement. Keep the small set of eligible ids
// independent of the lastmod join so PostgreSQL can filter before joining.
const mapGuideCte = param => `reviewed_maps AS MATERIALIZED (${guidedMaps(param)})`;
const MAP_GUIDE_JOIN = 'LEFT JOIN reviewed_maps guide ON guide.id = r.id';
const INDEXABLE_RESOURCE = `r.id IN (
        ${STABLE_TABLE_IDS}
        UNION SELECT id FROM reviewed_maps)`;
function indexableDataset(idsParam) {
    return `d.id IN (
        SELECT td.dataset_id FROM resources td WHERE td.id IN (
        ${STABLE_TABLE_IDS})
        UNION
        SELECT unnest(${idsParam}::text[]))`;
}

// When an indexable page last changed for a crawler: the record's own change,
// or the moment a pinned prepared copy made the page indexable (the pin, or the
// copy it waited for). A page that turns indexable would otherwise keep an old
// date, and a crawler that last saw it noindex would have no reason to return.
// The joins read the few pinned copies once; `r` and `d` are the caller's rows.
const RESOURCE_PIN_JOIN = `LEFT JOIN (
        SELECT pc.resource_id, GREATEST(pc.created_at, pi.ingested_at) AS changed
        FROM pinned_resources pc
        JOIN ingested_resources pi ON pi.resource_id = pc.resource_id AND pi.status = 'ready'
    ) pin ON pin.resource_id = r.id`;
const DATASET_PIN_JOIN = `LEFT JOIN (
        SELECT pr.dataset_id, max(GREATEST(pc.created_at, pi.ingested_at)) AS changed
        FROM pinned_resources pc
        JOIN ingested_resources pi ON pi.resource_id = pc.resource_id AND pi.status = 'ready'
        JOIN resources pr ON pr.id = pc.resource_id
        GROUP BY pr.dataset_id
    ) pin ON pin.dataset_id = d.id`;
// Start with the file's date, falling back to its dataset. A later map
// review also changes the page. Clamp future publisher dates to now.
const RESOURCE_LASTMOD = 'LEAST(GREATEST(COALESCE(r.last_modified, d.metadata_modified), pin.changed, guide.reviewed), now())';
const CATALOGUE_LASTMOD = 'LEAST(GREATEST(COALESCE(r.last_modified, d.metadata_modified), guide.reviewed), now())';
const DATASET_LASTMOD = 'GREATEST(d.metadata_modified, pin.changed)';

module.exports = { LEVELS, listParam, upper, selectedPlaceCte, PLACE_LEVELS, HAS_TABLE, HAS_MAP, match, dataBearingResource,
    INDEXABLE_RESOURCE, indexableDataset, RESOURCE_PIN_JOIN, DATASET_PIN_JOIN, RESOURCE_LASTMOD, DATASET_LASTMOD,
    guidedMaps, mapGuideCte, MAP_GUIDE_JOIN, CATALOGUE_LASTMOD };
