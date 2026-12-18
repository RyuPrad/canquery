// Optional acceleration of the two cold reads shared by automatic chart
// consumers. Selection, cache keys, numeric aggregates and views stay in JS/SQL.
const { AsyncResource } = require('node:async_hooks');
const { snapshotReader } = require('../../db/snapshotRead');
const { cleanLabel, nameEvidence } = require('./tokens');
const { frame, startWorker } = require('./chartWorker');

const RETRY_MS = 60_000;
const LIMIT = 1_000_000;
const enabled = () => process.env.CHART_NATIVE_ENABLED === 'true';
const counter = { profile: 0, counts: 0, profileMs: 0, countsMs: 0, bytes: 0, peakKiB: 0,
    busy: 0, unavailable: 0, failures: 0, limits: 0, cancelled: 0, timeouts: 0, fallback: 0 };
const stats = () => ({ ...counter });
// Do not retain the first visitor's request and snapshot through long-lived
// child handles or the metrics timer.
const service = new AsyncResource('chart-native');

let active = false;
let worker;
let identity;
let retryAt = 0;
let reporting;
let closing = false;

function report() {
    console.info('[chart-native]', JSON.stringify(stats()));
}

async function close() {
    closing = true;
    await worker?.stop();
    if (reporting) {
        clearInterval(reporting);
        reporting = null;
        report();
    }
}

// Derive the exact endpoint from the acquired pg client. A TLS connection,
// Unix socket or remote deployment always stays with its configured driver.
function localConnection(client) {
    const { host, port, user, password, database, ssl } = client;
    // A custom timezone, date style, role or encoding could change the
    // interpretation of a ::text projection on a second connection.
    const params = client.connectionParameters;
    const allowed = /^-c (?:client_connection_check_interval=\d+|default_transaction_read_only=on|statement_timeout=\d+)$/;
    if (params?.options && !params.options.split(/ (?=-c )/).every(setting => allowed.test(setting))) return null;
    if (params?.client_encoding && !/^utf-?8$/i.test(params.client_encoding)) return null;
    const peer = client.connection?.stream?.remoteAddress;
    if (ssl || !['localhost', '127.0.0.1', '::1'].includes(host) || !['127.0.0.1', '::1'].includes(peer)
        || !Number.isInteger(port) || typeof user !== 'string' || typeof database !== 'string'
        || (password != null && typeof password !== 'string')) return null;
    return { host: peer, port, user, database, password: password ?? '' };
}

function countPlan(input, rowCount) {
    if (!Number.isSafeInteger(rowCount) || rowCount < 1 || rowCount > LIMIT
        || input.measures.length || input.where || input.scope || !input.sets.length || input.sets.length > 8) return false;
    let expensive = false;
    const columns = new Set();
    for (const { key, rank } of input.sets) {
        if (!['category', 'date', 'day_first'].includes(key.kind) ||
            !rank.every(r => r.by === 'n' || r.by === 'key')) return false;
        // The COPY projection shares a column for identical key types.
        // A category and a date on that column need different wire values.
        columns.add(key.kind + ':' + key.column.id);
        if (key.kind === 'category' ? rowCount >= 10_000 : key.column.type === 'TEXT') expensive = true;
    }
    for (const total of input.totals) columns.add('category:' + total.column.id);
    const width = columns.size + (input.excluded?.length ? 1 : 0);
    return expensive && columns.size <= 120 && rowCount * width <= 16_000_000;
}

function checkedProfile(profile, input) {
    if (profile?.v !== 1 || profile.sample?.table_rows !== input.plan.rows || profile.sample.complete !== input.plan.complete ||
        profile.sample.text_cut !== input.plan.textCut || !count(profile.sample.rows) ||
        profile.sample.rows > Math.ceil(input.plan.target * 1.25) ||
        !Array.isArray(profile.rows?.excluded) || !Array.isArray(profile.pairs) ||
        !['wide', 'derived_totals', 'composite_time', 'scale_mixed', 'repeated', 'partitions'].every(k => Array.isArray(profile.groups?.[k])) ||
        !Array.isArray(profile.columns) || profile.columns.length !== input.columns.length) return false;
    for (const key of ['units', 'total_labels', 'aggregate_labels', 'sections']) {
        const values = profile.rows[key];
        if (!values || typeof values !== 'object' || Array.isArray(values)) return false;
        profile.rows[key] = Object.assign(Object.create(null), values);
    }
    // JS examples use code units. Rust stops on whole Unicode scalars,
    // which may include the second half of a pair cut by the JS limit.
    for (const [i, column] of profile.columns.entries()) {
        if (column.id !== input.columns[i].id || column.type !== input.columns[i].type ||
            typeof column.label !== 'string' || !column.patterns || !Array.isArray(column.top) ||
            typeof column.labels !== 'object') return false; // null on empty or high-cardinality columns
        for (const cell of column.top) if (cell.v.length > 80) cell.v = cell.v.slice(0, 80);
        column.other.examples = column.other.examples.map(v => v.slice(0, 40));
        column.other.recurring = Object.assign(Object.create(null), column.other.recurring);
    }
    return true;
}

const count = value => Number.isSafeInteger(value) && value >= 0 && value <= LIMIT;
const group = row => count(row.n) && count(row.nx) && count(row.groups) && count(row.spellings)
    && Array.isArray(row.measures) && !row.measures.length;
function checkedCounts(data, input) {
    return group(data.grand) && data.grand.key === null && data.grand.n + data.grand.nx <= LIMIT &&
        Array.isArray(data.sets) && data.sets.length === input.sets.length &&
        data.sets.every((set, i) => Array.isArray(set) && set.length <= input.sets[i].rank.reduce((sum, rank) => sum + rank.limit, 0) &&
            set.every(row => group(row) && row.n <= data.grand.n && row.nx <= data.grand.nx &&
            typeof row.key === 'string' && typeof row.raw === 'string' && typeof row.label === 'string'));
}

function timeout() {
    counter.timeouts += 1;
    // scan() maps both database and helper deadlines to CHARTS_TIMEOUT.
    throw Object.assign(new Error('Chart deadline reached'), { code: '57014' });
}

// No native queue. A visitor must never wait for a helper busy with a
// different request. The chart engine already shares identical work.
async function execute(op, input, { signal, timeoutMs }, read, validate, project) {
    signal?.throwIfAborted();
    if (closing) throw new Error('Chart worker shutting down');
    const reader = snapshotReader();
    const credentials = reader && localConnection(reader.db);
    if (!credentials || active || Date.now() < retryAt) {
        if (active) counter.busy++;
        else counter.unavailable++;
        counter.fallback++;
        return read(timeoutMs);
    }
    const started = performance.now();
    const remaining = () => Math.floor(timeoutMs - (performance.now() - started));
    active = true;
    let response;
    try {
        const endpoint = JSON.stringify([credentials.host, credentials.port, credentials.database, credentials.user]);
        const packet = frame({ op, snapshotKey: reader.key, timeoutMs, plan: input });
        if (!packet) response = { error: 'limit' };
        else {
            if (!reporting) reporting = service.runInAsyncScope(() => setInterval(report, 5 * 60_000).unref());
            if (worker && (worker.stopped || endpoint !== identity)) {
                await worker.stop();
                worker = null;
            }
            if (!worker && !closing && !signal?.aborted) {
                worker = service.runInAsyncScope(startWorker, null, credentials);
                identity = endpoint;
            }
            const budget = remaining();
            response = budget > 0 ? await worker?.run(packet, budget, signal) : { error: 'timeout' };
        }
        if (response && !response.error && !closing && !signal?.aborted && remaining() > 0 &&
            Number.isSafeInteger(response.bytes) && response.bytes >= 0 && response.bytes <= 64 * 1024 * 1024 &&
            validate(response.data, input)) {
            // Build the model within the fallback boundary too. A malformed
            // profile must never enter the shared model cache.
            const data = project ? project(response.data) : response.data;
            counter[op]++;
            counter[op + 'Ms'] += Math.round(performance.now() - started);
            counter.bytes += response.bytes;
            if (Number.isSafeInteger(response.peakKiB)) counter.peakKiB = Math.max(counter.peakKiB, response.peakKiB);
            return data;
        }
    } catch {
        // The helper is optional. Never expose raw child/driver errors.
        response = { error: 'failed' };
    } finally {
        active = false;
    }

    if (worker) void worker.stop();
    if (signal?.aborted) {
        counter.cancelled++;
        signal.throwIfAborted();
    }
    if (closing) throw new Error('Chart worker shutting down');
    const budget = remaining();
    if (response?.error === 'timeout' || budget <= 0) timeout();
    if (response?.error === 'limit' || response?.error === 'unsupported') counter.limits++;
    else {
        retryAt = Date.now() + RETRY_MS;
        counter.failures++;
    }
    counter.fallback++;
    return read(budget);
}

function profile({ tableName, columns, plan }, options, read, modelOf) {
    if (!enabled() || !columns.length || columns.length > 120 || plan.rows > LIMIT) return read(options.timeoutMs);
    const names = columns.map(c => nameEvidence(cleanLabel(c.original_label || c.id)));
    return execute('profile', { table: tableName, columns, plan, names }, options, read, checkedProfile, modelOf);
}

function counts(input, options, read) {
    if (!enabled() || !countPlan(input, options.rowCount)) return read(options.timeoutMs);
    return execute('counts', input, options, read, checkedCounts);
}

module.exports = { profile, counts, stats, close };
