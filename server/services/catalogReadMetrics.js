// Private, process-local aggregates, emitted once per summary warming pass.
// Fixed names and buckets only. No search terms, paths, IDs, parameters or
// exception messages enter these counters.
const { performance } = require('node:perf_hooks');
const discovery = require('./catalogReadCache');

const upperMs = [25, 100, 250, 500, 1000, 2000, 5000];
const timers = ['rows', 'combined', 'counts', 'rowSQL', 'facetSQL', 'restore', 'summarize', 'save'];
const events = ['facetHit', 'facetStale', 'facetJoined', 'facetBusy', 'facetTimeout', 'facetError',
    'countsUnavailable', 'restored', 'memoryHit', 'partial', 'cacheError'];
const empty = () => ({
    timings: Object.fromEntries(timers.map(name => [name, {
        count: 0, failed: 0, totalMs: 0, maxMs: 0, buckets: Array(upperMs.length + 1).fill(0)
    }])),
    counters: Object.fromEntries(events.map(name => [name, 0]))
});
let interval = empty();
let started = performance.now();
let previous = { hits: 0, in_flight_hits: 0, misses: 0 };

function count(event) {
    if (Object.hasOwn(interval.counters, event)) interval.counters[event]++;
}

async function time(name, run) {
    const start = performance.now();
    let failed = false;
    try {
        return await run();
    } catch (error) {
        failed = true;
        throw error;
    } finally {
        if (Object.hasOwn(interval.timings, name)) {
            const item = interval.timings[name];
            const ms = performance.now() - start;
            item.count++;
            if (failed) item.failed++;
            item.totalMs += Math.round(ms);
            item.maxMs = Math.max(item.maxMs, Math.round(ms));
            const bucket = upperMs.findIndex(bound => ms <= bound);
            item.buckets[bucket < 0 ? upperMs.length : bucket]++;
        }
    }
}

// The last bucket counts durations over the last bound. The discovery cache
// also serves HTML and other catalogue lists, so keep its totals separate.
function flush() {
    const now = performance.now();
    const current = discovery.stats();
    const discoveryCache = {
        hits: current.hits - previous.hits,
        joined: current.in_flight_hits - previous.in_flight_hits,
        misses: current.misses - previous.misses
    };
    const report = { windowMs: Math.round(now - started), upperMs, ...interval, discoveryCache };
    previous = current;
    interval = empty();
    started = now;
    return report;
}

module.exports = { count, time, flush };
