// The part of a pinned prepared copy's summary (services/dataSummary.js) that
// takes a scan to know: what the chart engine reads each column as, the
// table's shape and one chart from the whole table, with the copy's first
// rows. A page never computes it: the API reads every pinned copy in the
// background, one at a time, soon after it starts and again before a day has
// passed, and a page shows what is ready (peek). The reads neither renew a
// copy nor count as a visit, like the homepage's chart cards.
const catalogRead = require('../db/catalogReadQueries');
const { withSnapshot } = require('../db/snapshotRead');
const queryService = require('./queryService');
const { snapshotInfo } = require('./snapshotIdentity');
const { analyzeCandidate } = require('./insightsService');
const { fromPrepared } = require('./rowSamples');
const { preparedTable } = require('./dataSummary');
const { withinBudget } = require('../utils/timeBudget');
const { track } = require('../utils/runtimeWork');

// A reading is redone before the engine's own caches (a day) let it go.
const REFRESH_MS = 20 * 60 * 60 * 1000;
const WARM_INTERVAL_MS = 30 * 60 * 1000;
// The API starts its homepage counts and cards first.
const WARM_DELAY_MS = 60 * 1000;
// A pause between two copies leaves the engine's scan slots to visitors.
const PACE_MS = 1000;
const FIRST_ROWS = 10;
const FIRST_ROWS_MS = 5000;
const MAX_ENTRIES = 500;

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

const defaultDeps = {
    listPinnedCopies: () => catalogRead.listPinnedCopies(),
    analyze: (resourceId, lang) => analyzeCandidate({ resource_id: resourceId }, lang),
    withSnapshot: (resourceId, callback) => withSnapshot(resourceId, callback),
    getResourceById: id => catalogRead.getResourceById(id),
    queryRows: (row, snapshotId) => queryService.queryResource(row.id, { limit: FIRST_ROWS, offset: 0, snapshot: snapshotId },
        { initial: row, touch: false, log: false }),
    pause: ms => new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.(); }),
    now: () => Date.now(),
    warn: message => console.warn(message)
};

// One copy's reading: the engine's analysis in both languages (a table the
// engine cannot read in time is described without it), then, under the
// snapshot's lock, its identity and first rows.
async function summarizeCopy(resourceId, deps) {
    const analyses = {};
    let preparedAt = null;
    for (const lang of ['en', 'fr']) {
        try {
            const read = await deps.analyze(resourceId, lang);
            analyses[lang] = read ? read.analysis : null;
            if (read && read.preparedAt) preparedAt = read.preparedAt;
        } catch {
            analyses[lang] = null;
        }
    }
    return deps.withSnapshot(resourceId, async () => {
        const row = await deps.getResourceById(resourceId);
        const snapshot = snapshotInfo(row);
        if (!row || !snapshot) return null;
        const identity = instant(row.ingested_at);
        // An analysis of an older snapshot says nothing of this one.
        const current = preparedAt === null || preparedAt === identity ? analyses : {};
        let sample = null;
        try {
            const result = await withinBudget(deps.queryRows(row, snapshot.id), FIRST_ROWS_MS);
            if (result) sample = fromPrepared({ fields: result.fields, records: result.records }, result.total);
        } catch {
            // The first rows are optional.
        }
        const table = preparedTable({ columns: row.ingested_columns, rowCount: row.ingested_row_count, preparedAt: row.ingested_at,
            sample, analyses: current });
        return table ? { identity, table } : null;
    });
}

/**
 * One pass over the pinned copies: reads those whose reading is missing, older
 * than REFRESH_MS or of an earlier snapshot, and forgets copies no longer
 * pinned. `stopped` ends the pass between two copies.
 */
async function refreshPreparedSummaries({ deps: overrides = {}, stopped = () => false } = {}) {
    const deps = { ...defaultDeps, ...overrides };
    const copies = await deps.listPinnedCopies();
    const wanted = new Set(copies.map(copy => String(copy.resource_id)));
    for (const id of [...store.keys()]) if (!wanted.has(id)) store.delete(id);
    let read = 0;
    let failed = 0;
    for (const copy of copies.slice(0, MAX_ENTRIES)) {
        if (stopped()) break;
        const id = String(copy.resource_id);
        const entry = store.get(id);
        if (entry && entry.identity === instant(copy.ingested_at) && deps.now() - entry.at < REFRESH_MS) continue;
        try {
            const result = await summarizeCopy(id, deps);
            if (result) store.set(id, { ...result, at: deps.now() });
            else store.delete(id);
            read += 1;
        } catch {
            failed += 1;
        }
        await deps.pause(PACE_MS);
    }
    if (failed) deps.warn('[prepared-summaries] ' + failed + ' of ' + (read + failed) + ' copies could not be read');
    return { read, failed, held: store.size };
}

/** Starts the background reading; returns a function that stops it. */
function startPreparedSummaryWarming({ delayMs = WARM_DELAY_MS, intervalMs = WARM_INTERVAL_MS, deps } = {}) {
    let stopped = false;
    let running = null;
    let interval = null;
    const run = () => {
        if (running || stopped) return;
        running = track(refreshPreparedSummaries({ deps, stopped: () => stopped }))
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
        stopped = true;
        clearTimeout(start);
        if (interval) clearInterval(interval);
    };
}

const clear = () => store.clear();

module.exports = { peek, refreshPreparedSummaries, startPreparedSummaryWarming, summarizeCopy, clear, REFRESH_MS, PACE_MS };
