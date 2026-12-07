// The part of a pinned prepared copy's summary (services/dataSummary.js) that
// takes a scan to know: what the chart engine reads each column as, the
// table's shape and one chart from the whole table, with the copy's first
// rows. A page never computes it: the API reads every pinned copy in the
// background, one at a time, soon after it starts, and a page shows what is
// ready (peek). The reads neither renew a copy nor count as a visit, like the
// homepage's chart cards.
const catalogRead = require('../db/catalogReadQueries');
const { withSnapshot } = require('../db/snapshotRead');
const queryService = require('./queryService');
const { snapshotInfo } = require('./snapshotIdentity');
const { analyzeCandidate } = require('./insightsService');
const { fromPrepared } = require('./rowSamples');
const { preparedTable } = require('./dataSummary');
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
const MAX_ENTRIES = 500;
const LANGS = ['en', 'fr'];

const store = new Map();

function instant(value) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** The ready reading of this copy, or null when there is none for its current snapshot. */
function peek(row) {
    const entry = row && store.get(String(row.id));
    return entry && entry.identity && entry.identity === instant(row.ingested_at) ? entry.table : null;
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
    analyze: (resourceId, lang, signal) => analyzeCandidate({ resource_id: resourceId }, lang, { signal }),
    withSnapshot: (resourceId, callback) => withSnapshot(resourceId, callback),
    getResourceById: id => catalogRead.getResourceById(id),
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
        if (!row || !snapshot) return null;
        const identity = instant(row.ingested_at);
        // Each reading counts only for the snapshot it read: the table may have been replaced in between.
        const current = Object.fromEntries(LANGS.map(lang => [lang,
            reads[lang] && reads[lang].analysis && reads[lang].preparedAt === identity ? reads[lang].analysis : null]));
        let sample = null;
        // ROW_SAMPLES_RENDER=false hides every sample, these first rows too.
        if (process.env.ROW_SAMPLES_RENDER !== 'false') {
            try {
                const result = await withinBudget(deps.queryRows(row, snapshot.id), FIRST_ROWS_MS);
                if (result) sample = fromPrepared({ fields: result.fields, records: result.records }, result.total);
            } catch {
                // The first rows are optional.
            }
        }
        const table = preparedTable({ columns: row.ingested_columns, rowCount: row.ingested_row_count, preparedAt: row.ingested_at,
            sample, analyses: current });
        return table ? { identity, table, complete: LANGS.every(lang => current[lang]) } : null;
    });
}

const retryAfter = attempts => Math.min(RETRY_MS * 4 ** Math.max(0, attempts - 1), RETRY_MAX_MS);

/**
 * One pass over the pinned copies: reads those with no reading for their
 * current snapshot, and those whose last reading missed a part once its retry
 * is due; forgets copies no longer pinned. An aborted `signal` ends the pass
 * at the next step.
 */
async function refreshPreparedSummaries({ deps: overrides = {}, signal } = {}) {
    const deps = { ...defaultDeps, ...overrides };
    const copies = await deps.listPinnedCopies();
    const wanted = new Set(copies.map(copy => String(copy.resource_id)));
    for (const id of [...store.keys()]) if (!wanted.has(id)) store.delete(id);
    let read = 0;
    let failed = 0;
    for (const copy of copies.slice(0, MAX_ENTRIES)) {
        if (signal?.aborted) break;
        const id = String(copy.resource_id);
        const entry = store.get(id);
        if (entry && entry.identity === instant(copy.ingested_at) &&
            (entry.complete || deps.now() - entry.at < retryAfter(entry.attempts))) continue;
        try {
            const result = await summarizeCopy(id, deps, signal);
            if (signal?.aborted) break;
            if (result) {
                const attempts = result.complete ? 0 : (entry && entry.identity === result.identity ? entry.attempts : 0) + 1;
                store.set(id, { ...result, attempts, at: deps.now() });
            } else store.delete(id);
            read += 1;
        } catch {
            failed += 1;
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
    let interval = null;
    const run = () => {
        if (running || controller.signal.aborted) return;
        running = track(refreshPreparedSummaries({ deps, signal: controller.signal }))
            .catch(() => console.warn('[prepared-summaries] warming failed'))
            .finally(() => { running = null; });
    };
    const start = setTimeout(() => {
        run();
        interval = setInterval(run, intervalMs);
        interval.unref?.();
    }, delayMs);
    start.unref?.();
    return () => {
        controller.abort();
        clearTimeout(start);
        if (interval) clearInterval(interval);
    };
}

const clear = () => store.clear();

module.exports = { peek, refreshPreparedSummaries, startPreparedSummaryWarming, summarizeCopy, clear, pause, RETRY_MS, PACE_MS };
