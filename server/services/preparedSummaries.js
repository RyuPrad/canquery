// The part of a pinned prepared copy's summary (services/dataSummary.js) that
// takes a scan to know: what the chart engine reads each column as, the
// table's shape and one chart from the whole table, with the copy's first
// rows. A page never computes it: the API reads every pinned copy in the
// background, one at a time, soon after it starts, and a page shows what is
// ready (peek). Restore complete readings on startup, then pace only the
// missing scans. Reads neither renew a copy nor count as a visit.
const catalogRead = require('../db/catalogReadQueries');
const cache = require('../db/preparedSummaryQueries');
const metrics = require('./catalogReadMetrics');
const { ENGINE_VERSION, autoSums } = require('./charts/chartEngine');
const { withSnapshot } = require('../db/snapshotRead');
const queryService = require('./queryService');
const { snapshotInfo } = require('./snapshotIdentity');
const { analyzeCandidate } = require('./insightsService');
const { fromPrepared } = require('./rowSamples');
const { preparedTable, SUMMARY_VERSION } = require('./dataSummary');
const { withinBudget } = require('../utils/timeBudget');
const { track } = require('../utils/runtimeWork');

// A snapshot's reading never changes: a copy is read again when its snapshot is
// replaced, or when its last reading missed a part (the engine was busy or ran
// out of time), then after RETRY_MS, four times longer after each miss, at most
// a day, so a table too large to chart is not scanned again every half hour.
const RETRY_MS = 30 * 60 * 1000;
const RETRY_MAX_MS = 24 * 60 * 60 * 1000;
const WARM_INTERVAL_MS = 30 * 60 * 1000;
// The API starts its homepage counts and cards first.
const WARM_DELAY_MS = 60 * 1000;
// A pause between two copies leaves the engine's three scan slots to visitors.
const PACE_MS = 5000;
const FIRST_ROWS = 10;
const FIRST_ROWS_MS = 5000;
const LANGS = ['en', 'fr'];

const store = new Map();
// Bump the local version for changes specific to this reader. Both language
// projections are one entry. A deployment with samples disabled cannot
// load or serve an entry that contains a preview.
const settingsKey = () => JSON.stringify([1, SUMMARY_VERSION, ENGINE_VERSION, autoSums(), process.env.ROW_SAMPLES_RENDER !== 'false']);

function instant(value) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** The ready reading of this copy, or null when there is none for its current snapshot. */
function peek(row) {
    const entry = row?.pinned && row.ingest_status === 'ready' && store.get(String(row.id));
    return matches(entry, row, settingsKey()) ? entry.table : null;
}

function matches(entry, row, settings) {
    return entry && entry.settings === settings && entry.revision && entry.revision === row.summary_revision &&
        entry.identity && entry.identity === instant(row.ingested_at);
}

// Waits, but no longer than the signal lets it.
function pause(ms, signal) {
    return new Promise(resolve => {
        if (signal?.aborted) return resolve();
        const done = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', done); resolve(); }, ms);
        timer.unref?.();
        signal?.addEventListener('abort', done, { once: true });
    });
}

const defaultDeps = {
    listPinnedCopies: () => catalogRead.listPinnedCopies(),
    restore: cache.restore,
    save: cache.save,
    analyze: (resourceId, lang, signal) => analyzeCandidate({ resource_id: resourceId }, lang, { signal }),
    withSnapshot: (resourceId, callback) => withSnapshot(resourceId, callback),
    getResourceById: id => catalogRead.getResourceById(id, undefined, { pinned: true }),
    queryRows: (row, snapshotId) => queryService.queryResource(row.id, { limit: FIRST_ROWS, offset: 0, snapshot: snapshotId },
        { initial: row, touch: false, log: false }),
    pause,
    now: () => Date.now(),
    warn: message => console.warn(message)
};

// One copy's reading: the engine's analysis in each language (a table the
// engine cannot read in time is described without it), then, under the
// snapshot's lock, its identity and first rows. Null when stopped.
async function summarizeCopy(resourceId, deps, signal) {
    const reads = {};
    for (const lang of LANGS) {
        if (signal?.aborted) return null;
        try {
            reads[lang] = await deps.analyze(resourceId, lang, signal);
        } catch {
            reads[lang] = null;
        }
    }
    if (signal?.aborted) return null;
    return deps.withSnapshot(resourceId, async () => {
        const row = await deps.getResourceById(resourceId);
        const snapshot = snapshotInfo(row);
        if (!snapshot || !row.pinned || !row.summary_revision) return null;
        const identity = instant(row.ingested_at);
        const revision = row.summary_revision;
        // Each reading counts only for the snapshot it read: the table may have been replaced in between.
        const current = Object.fromEntries(LANGS.map(lang => [lang,
            reads[lang]?.revision === revision && reads[lang].preparedAt === identity ? reads[lang].analysis : null]));
        let sample = null;
        // ROW_SAMPLES_RENDER=false hides every sample, these first rows too.
        const withSamples = process.env.ROW_SAMPLES_RENDER !== 'false';
        if (withSamples) {
            try {
                const result = await withinBudget(deps.queryRows(row, snapshot.id), FIRST_ROWS_MS);
                if (result) sample = fromPrepared({ fields: result.fields, records: result.records }, result.total);
            } catch {
                // The first rows are optional.
            }
        }
        const table = preparedTable({ columns: row.ingested_columns, rowCount: row.ingested_row_count, preparedAt: row.ingested_at,
            sample, analyses: current });
        const complete = LANGS.every(lang => current[lang]) && (!withSamples || sample !== null || table?.rows === 0);
        return table ? { identity, revision, table, complete } : null;
    });
}

const retryAfter = attempts => Math.min(RETRY_MS * 4 ** Math.max(0, attempts - 1), RETRY_MAX_MS);

// First match the process cache and then hydrate just the misses. Page
// readers still check the current pin, snapshot and settings on every peek.
async function restoreReadings(wanted, settings, deps) {
    for (const [id, entry] of store) {
        if (!wanted.has(id) || !matches(entry, wanted.get(id), settings)) store.delete(id);
        else metrics.count('memoryHit');
    }
    const ids = [...wanted.keys()];
    const missing = ids.filter(id => !store.has(id));
    const rows = await metrics.time('restore', () => deps.restore(ids, missing, settings));
    for (const { resource_id: id, revision, summary: table } of rows) {
        const copy = wanted.get(id);
        if (!copy || !revision || revision !== copy.summary_revision || table?.origin !== 'prepared' ||
            table.read_at !== instant(copy.ingested_at) || !table.columns?.length ||
            (process.env.ROW_SAMPLES_RENDER === 'false' && table.preview)) continue;
        store.set(id, { revision, identity: table.read_at, settings, table, complete: true, saved: true });
        metrics.count('restored');
    }
}

async function refreshOne(id, entry, settings, deps, signal) {
    const result = await metrics.time('summarize', () => summarizeCopy(id, deps, signal));
    if (signal?.aborted) return null;
    if (!result) {
        store.delete(id);
        return null;
    }
    const attempts = result.complete ? 0 : (entry?.revision === result.revision ? entry.attempts : 0) + 1;
    if (!result.complete) metrics.count('partial');
    const next = { ...result, settings, attempts, at: deps.now() };
    store.set(id, next);
    return next;
}

// One pass. A missing migration, grant or database outage disables
// persistence only for this pass. A transient write failure retries next
// pass without rescanning the table.
async function refreshPreparedSummaries({ deps: overrides = {}, signal, scanDelayMs = 0 } = {}) {
    const deps = { ...defaultDeps, ...overrides };
    const settings = settingsKey();
    const copies = (await deps.listPinnedCopies()).slice(0, cache.MAX_ENTRIES);
    const wanted = new Map(copies.map(copy => [String(copy.resource_id), copy]));
    let available = true;
    let warned = false;
    const cacheFailed = (error) => {
        // A pin removed during a write, a slot collision or an oversized
        // chart affects only this entry. Keep persisting the other copies.
        if (!['23503', '23505', '23514'].includes(error?.code)) available = false;
        metrics.count('cacheError');
        if (!warned) deps.warn('[prepared-summaries] persistence unavailable');
        warned = true;
    };
    if (!signal?.aborted) {
        try {
            await restoreReadings(wanted, settings, deps);
        } catch (error) {
            cacheFailed(error);
        }
    }
    let read = 0;
    let failed = 0;
    for (const id of wanted.keys()) {
        if (signal?.aborted) break;
        let entry = store.get(id);
        if (entry?.complete && (entry.saved || !available)) continue;
        if (entry && !entry.complete && deps.now() - entry.at < retryAfter(entry.attempts)) continue;
        if (scanDelayMs) {
            await deps.pause(scanDelayMs, signal);
            scanDelayMs = 0;
            if (signal?.aborted) break;
        }
        if (!entry?.complete) {
            try {
                entry = await refreshOne(id, entry, settings, deps, signal);
                if (signal?.aborted) break;
                read += 1;
            } catch {
                failed += 1;
            }
        }
        // Save only complete readings, after releasing the reader lock.
        if (entry?.complete && available && !signal?.aborted) {
            try {
                entry.saved = await metrics.time('save', () => deps.save(id, entry.revision, settings, entry.table));
                if (!entry.saved) store.delete(id);
            } catch (error) {
                cacheFailed(error);
            }
        }
        await deps.pause(PACE_MS, signal);
    }
    if (failed) deps.warn('[prepared-summaries] ' + failed + ' of ' + (read + failed) + ' copies could not be read');
    return { read, failed, held: store.size };
}

/**
 * Starts the background reading; returns a function that stops it. Stopping
 * ends a pause at once and a pass at its next step, so shutdown waits for one
 * engine read at most.
 */
function startPreparedSummaryWarming({ delayMs = WARM_DELAY_MS, intervalMs = WARM_INTERVAL_MS, deps } = {}) {
    const controller = new AbortController();
    let running = null;
    const run = (scanDelayMs = 0) => {
        if (running || controller.signal.aborted) return;
        running = track(refreshPreparedSummaries({ deps, signal: controller.signal, scanDelayMs }))
            .catch(() => console.warn('[prepared-summaries] warming failed'))
            .finally(() => {
                running = null;
                console.info('[catalog-reads] ' + JSON.stringify(metrics.flush()));
            });
    };
    run(delayMs);
    const interval = setInterval(run, intervalMs);
    interval.unref?.();
    return () => {
        controller.abort();
        clearInterval(interval);
    };
}

const clear = () => store.clear();

module.exports = { peek, refreshPreparedSummaries, startPreparedSummaryWarming, summarizeCopy, clear, pause, RETRY_MS, PACE_MS };
