// A page's summary (services/dataSummary.js) from what the page has or can
// read at once: the first rows a resource page already holds (a prepared
// copy's first page, or the sample scripts/sample-resource-rows.js stored for a
// live table), the background reading of a pinned copy
// (services/preparedSummaries.js) and the span and frequency the publisher
// states. One stored sample read at most, within the page's 250 ms; never an
// upstream request, never a scan. Never throws.
const rowSampleQueries = require('../db/rowSampleQueries');
const { fromPrepared } = require('./rowSamples');
const { classifyResource } = require('./resourceCapabilities');
const { resourceVersion } = require('./resourceVersion');
const { resourcePresentation } = require('./catalogPresentation');
const { isIndexableResource } = require('./indexPolicy');
const preparedSummaries = require('./preparedSummaries');
const { sampleTable, preparedTable, coverageOf, frequencyOf, buildSummary } = require('./dataSummary');
const { withinBudget } = require('../utils/timeBudget');

const SAMPLE_READ_MS = 250;
const SAMPLE_ORIGINS = { datastore: 'datastore', ingestable: 'file' };
let sampleWarned = false;

/**
 * The first rows of a resource's table for its page (services/rowSamples.js
 * renders them), with their origin and read time: a prepared copy's from the
 * first page the page already read for its initial data; a live table's and a
 * CSV file's from the sample scripts/sample-resource-rows.js stored, while the
 * resource is still at the version it was read from. ROW_SAMPLES_RENDER=false
 * hides every sample.
 */
const samplesShown = () => process.env.ROW_SAMPLES_RENDER !== 'false';

async function pageSample(row, initial, readSample = rowSampleQueries.getResourceRowSample) {
    if (!samplesShown()) return null;
    const capability = classifyResource(row).capability;
    if (capability === 'ingested') {
        const data = initial && initial.page === 0 && initial.rows ? initial.rows.data : null;
        const sample = data ? fromPrepared(data, data.total) : null;
        return sample && { ...sample, origin: 'prepared', read_at: row.ingested_at || null };
    }
    const origin = SAMPLE_ORIGINS[capability];
    if (!origin || (origin === 'file' && String(row.format || '').toUpperCase() !== 'CSV')) return null;
    return storedSample(row, origin, readSample);
}

// The sample stored for a resource, while the resource is still at the version it was read from.
async function storedSample(row, origin, readSample) {
    let stored;
    try {
        stored = await withinBudget(readSample(row.id), SAMPLE_READ_MS);
    } catch (err) {
        // A missing table or grant (an older database) is logged once, not per page.
        if (!sampleWarned) console.warn('Resource row samples unavailable:', err.message);
        sampleWarned = true;
        return null;
    }
    if (!stored || stored.origin !== origin || stored.source_version !== resourceVersion(row) ||
        !Array.isArray(stored.fields) || !Array.isArray(stored.records)) return null;
    return { fields: stored.fields, records: stored.records, columns_total: stored.columns_total,
        upstream_total: stored.upstream_total == null ? null : Number(stored.upstream_total), origin, read_at: stored.sampled_at };
}

// A table part without its first rows: a resource page shows the table itself, and
// ROW_SAMPLES_RENDER=false hides every sample.
const withoutPreview = table => (table && table.preview ? { ...table, preview: null } : table);
// Files the site can show as a table: a live one, a prepared copy, or one it prepares on demand.
const TABULAR = new Set(['datastore', 'ingested', 'ingestable']);

// The table part of a resource's summary: the background reading of a pinned
// copy, else what its first rows and catalogue row say.
function tableOf(row, sample, prepared) {
    const capability = classifyResource(row).capability;
    if (capability === 'ingested') {
        return (row.pinned && prepared.peek(row)) || (sample && sample.origin === 'prepared' ? sampleTable({ ...sample, columns_total:
            Array.isArray(row.ingested_columns) ? row.ingested_columns.filter(column => column && column.id !== '_id').length : sample.columns_total }) : null) ||
            preparedTable({ columns: row.ingested_columns, rowCount: row.ingested_row_count, preparedAt: row.ingested_at });
    }
    return capability === 'datastore' && sample && sample.origin === 'datastore' ? sampleTable(sample) : null;
}

const titleOf = (row, dataset = {}) => resourcePresentation({
    ...row, dataset_title_en: row.dataset_title_en || dataset.title_en, dataset_title_fr: row.dataset_title_fr || dataset.title_fr
}).title;

/**
 * A resource page's summary from the sample its page holds (pageSample).
 * `prepared` is injectable for tests.
 */
function resourceSummary(row, { sample = null, prepared = preparedSummaries } = {}) {
    try {
        return buildSummary({
            resource: { id: row.id, title: titleOf(row) },
            table: withoutPreview(tableOf(row, sample, prepared)),
            coverage: coverageOf(row.dataset_coverage_start, row.dataset_coverage_end),
            frequency: frequencyOf(row.dataset_frequency)
        });
    } catch (err) {
        console.warn('Data summary skipped for ' + row.id + ': ' + err.message);
        return null;
    }
}

/**
 * A dataset page's summary: its first table a search engine may index (a
 * pinned prepared copy, else a live table, in the page's own order), with the
 * dataset's stated span and frequency. A live table costs one stored sample
 * read within the page's budget.
 */
async function datasetSummary(dataset, resources, { readSample = rowSampleQueries.getResourceRowSample, prepared = preparedSummaries } = {}) {
    try {
        const files = Array.isArray(resources) ? resources : [];
        const target = files.find(isIndexableResource) || null;
        let table = null;
        if (target && target.ingest_status === 'ready' && target.pinned) table = prepared.peek(target);
        // A live table: its stored sample, also while a visitor's prepared copy of it lasts. With samples
        // hidden, a dataset page says no more of it than the table's own page does.
        else if (target && target.datastore_active && samplesShown()) table = sampleTable(await storedSample(target, 'datastore', readSample));
        if (table && !samplesShown()) table = withoutPreview(table);
        // Its columns describe the dataset only when no other file of it is a table.
        const tabular = files.filter(file => TABULAR.has(classifyResource(file).capability));
        return buildSummary({
            resource: target ? { id: target.id, title: titleOf(target, dataset) } : null,
            table,
            coverage: coverageOf(dataset.coverage_start, dataset.coverage_end),
            frequency: frequencyOf(dataset.frequency),
            onlyTable: Boolean(target) && tabular.length === 1 && tabular[0] === target
        });
    } catch (err) {
        console.warn('Data summary skipped for ' + dataset.id + ': ' + err.message);
        return null;
    }
}

module.exports = { pageSample, resourceSummary, datasetSummary, samplesShown, SAMPLE_READ_MS };
