jest.mock('node:child_process', () => ({ spawn: jest.fn() }));
jest.mock('../db/snapshotRead', () => ({ snapshotReader: jest.fn() }));

const { EventEmitter, getEventListeners } = require('node:events');
const previous = process.env.CHART_NATIVE_ENABLED;
const category = { id: 'District', type: 'TEXT' };
const set = { key: { kind: 'category', column: category }, rank: [{ by: 'n', limit: 10 }] };
const batch = { tableName: 'r_ab', totals: [], excluded: [], measures: [], sets: [set] };
const grand = { n: 10_000, nx: 0, key: null, raw: null, label: null, measures: [], spellings: 1, groups: 1 };
const counts = { grand, sets: [[{ ...grand, key: 'east', raw: 'East', label: 'East' }]] };
const answer = { version: 1, data: counts, bytes: 500, peakKiB: 7040 };
const options = { timeoutMs: 1000, rowCount: grand.n };
let spawn, reader, client, native, frame, read, log;

function pipe() {
    return Object.assign(new EventEmitter(), { ref: jest.fn(), unref: jest.fn() });
}

function processDouble() {
    const child = pipe();
    child.stdin = pipe();
    child.stdout = pipe();
    child.messages = [];
    child.stdin.write = (buffer, done) => {
        const copy = Buffer.from(buffer);
        expect(copy.readUInt32BE()).toBe(copy.length - 4);
        child.messages.push(JSON.parse(copy.toString('utf8', 4)));
        done?.();
        return true;
    };
    child.kill = jest.fn(() => Promise.resolve().then(() => child.emit('close')));
    child.send = value => child.stdout.emit('data', frame(value));
    return child;
}

beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    process.env.CHART_NATIVE_ENABLED = 'true';
    log = jest.spyOn(console, 'info').mockImplementation(() => {});
    spawn = require('node:child_process').spawn.mockImplementation(processDouble);
    reader = require('../db/snapshotRead').snapshotReader;
    client = { host: 'localhost', port: 5432, user: 'owner', password: 'fixture-only', database: 'fixture',
        connection: { stream: { remoteAddress: '127.0.0.1' } } };
    reader.mockReturnValue({ db: client, key: 'canquery-snapshot:resource' });
    frame = require('../services/charts/chartWorker').frame;
    native = require('../services/charts/native');
    read = jest.fn(async () => 'from SQL');
});

afterEach(async () => {
    await native.close();
    log.mockRestore();
    jest.useRealTimers();
    if (previous === undefined) delete process.env.CHART_NATIVE_ENABLED;
    else process.env.CHART_NATIVE_ENABLED = previous;
});

test('opt-in is exact, checks the live local lease and keeps session-specific options on the original driver', async () => {
    for (const value of ['', 'false', '1', 'TRUE']) {
        process.env.CHART_NATIVE_ENABLED = value;
        await expect(native.counts(batch, options, read)).resolves.toBe('from SQL');
    }
    expect(reader).not.toHaveBeenCalled();
    process.env.CHART_NATIVE_ENABLED = 'true';
    for (const overrides of [null, { host: 'remote' }, { ssl: true }, { password() {} },
        { connection: { stream: { remoteAddress: '192.0.2.1' } } },
        { connectionParameters: { options: '-c timezone=America/Toronto' } },
        { connectionParameters: { client_encoding: 'LATIN1' } }]) {
        reader.mockReturnValueOnce(overrides && { db: { ...client, ...overrides }, key: 'canquery-snapshot:resource' });
        await expect(native.counts(batch, options, read)).resolves.toBe('from SQL');
    }
    expect(spawn).not.toHaveBeenCalled();
});

test('ineligible plans and oversize projections stay on the original engine', async () => {
    for (const change of [{ scope: {} }, { where: {} }, { measures: [{ column: category }] },
        { sets: [] }, { sets: [{ ...set, key: { kind: 'composite' } }] },
        { sets: [{ ...set, rank: [{ by: 'sum', limit: 5 }] }] }]) {
        await native.counts({ ...batch, ...change }, options, read);
    }
    for (const rowCount of [null, 0, 9999, 1_000_001]) await native.counts(batch, { ...options, rowCount }, read);
    const totals = Array.from({ length: 16 }, (_, i) => ({ column: { id: 'Extra' + i, type: 'TEXT' }, labels: ['Total'] }));
    await native.counts({ ...batch, totals }, { ...options, rowCount: 1_000_000 }, read);
    await native.counts({ ...batch, totals: totals.slice(1), excluded: [1] }, { ...options, rowCount: 1_000_000 }, read);
    await native.profile({ columns: Array(121).fill(category), plan: { rows: 1 } }, options, read);
    expect(read).toHaveBeenCalledTimes(13);
    expect(reader).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
});

test('one helper handles fragmented frames, exposes no connection or chart values, and does not queue callers', async () => {
    const control = new AbortController();
    const first = native.counts(batch, { ...options, signal: control.signal }, read);
    const child = spawn.mock.results[0].value;
    expect(spawn.mock.calls[0][1]).toEqual([]);
    expect(spawn.mock.calls[0][2]).toEqual({ stdio: ['pipe', 'pipe', 'ignore'],
        env: { MALLOC_ARENA_MAX: '2', POLARS_MAX_THREADS: '3', RAYON_NUM_THREADS: '3' } });
    expect(child.messages[0]).toEqual({ host: '127.0.0.1', port: 5432, user: 'owner', password: 'fixture-only', database: 'fixture' });
    expect(child.messages[1]).toMatchObject({ op: 'counts', snapshotKey: 'canquery-snapshot:resource', plan: batch });
    await expect(native.counts(batch, options, read)).resolves.toBe('from SQL');
    const packet = frame(answer);
    for (const chunk of [packet.subarray(0, 1), packet.subarray(1, 7), packet.subarray(7)]) child.stdout.emit('data', chunk);
    await expect(first).resolves.toEqual(counts);
    expect(getEventListeners(control.signal, 'abort')).toHaveLength(0);
    expect(child.unref).toHaveBeenCalled();
    const next = native.counts(batch, options, read);
    child.send(answer);
    await expect(next).resolves.toEqual(counts);
    expect(child.messages).toHaveLength(3);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(native.stats()).toMatchObject({ counts: 2, bytes: 1000, peakKiB: 7040, busy: 1, fallback: 1 });
    jest.advanceTimersByTime(300_000);
    expect(log).toHaveBeenCalledWith('[chart-native]', JSON.stringify(native.stats()));
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/fixture|resource|East|District/);
});

test.each(['startup', 'disconnect', 'bad JSON', 'wrong version', 'invalid counts', 'oversized'])(
    '%s failure discards the process, uses only the remaining budget and retries after cooldown', async failure => {
        const first = native.counts(batch, options, read);
        const child = spawn.mock.results[0].value;
        jest.advanceTimersByTime(130);
        if (failure === 'startup') child.emit('error', new Error('ENOENT'));
        if (failure === 'disconnect') child.emit('close', 1);
        if (failure === 'bad JSON') child.stdout.emit('data', Buffer.from([0, 0, 0, 1, 123]));
        if (failure === 'wrong version') child.send({ ...answer, version: 2 });
        if (failure === 'invalid counts') child.send({ ...answer, data: { ...counts, sets: [[{ ...grand, n: -1 }]] } });
        if (failure === 'oversized') child.stdout.emit('data', Buffer.alloc(4, 255));
        await expect(first).resolves.toBe('from SQL');
        expect(read).toHaveBeenCalledWith(870);
        await expect(native.counts(batch, options, read)).resolves.toBe('from SQL');
        expect(spawn).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(60_000);
        const retry = native.counts(batch, options, read);
        await Promise.resolve();
        spawn.mock.results[1].value.send(answer);
        await expect(retry).resolves.toEqual(counts);
        expect(native.stats()).toMatchObject({ counts: 1, failures: 1, unavailable: 1, fallback: 2 });
    }
);

test('bounded inputs and unsupported results fall back without a failure cooldown', async () => {
    const large = 'x'.repeat(1024 * 1024);
    expect(frame(large)).toBeNull();
    await expect(native.counts({ ...batch, tableName: large }, options, read)).resolves.toBe('from SQL');
    const first = native.counts(batch, options, read);
    spawn.mock.results[0].value.send({ version: 1, error: 'unsupported' });
    await expect(first).resolves.toBe('from SQL');
    expect(native.stats()).toMatchObject({ limits: 2, failures: 0, fallback: 2 });
});

test('incomplete profiles never reach the model cache', async () => {
    const input = { tableName: 'r_ab', columns: [category], plan: { rows: 2, complete: true, textCut: 120, target: 20000 } };
    const build = jest.fn();
    const task = native.profile(input, options, read, build);
    spawn.mock.results[0].value.send({ ...answer, data: { v: 1, sample: { table_rows: 2, rows: 2, complete: true, text_cut: 120 },
        columns: [category], rows: { excluded: [] }, groups: { wide: [] }, pairs: [] } });
    await expect(task).resolves.toBe('from SQL');
    expect(build).not.toHaveBeenCalled();
});

test.each(['cancel', 'timer', 'database timeout', 'shutdown'])('%s releases the process without a second scan', async cause => {
    const controller = new AbortController();
    const task = native.counts(batch, { ...options, signal: controller.signal }, read);
    const child = spawn.mock.results[0].value;
    if (cause === 'cancel') controller.abort(new Error('stopped'));
    if (cause === 'timer') jest.advanceTimersByTime(1000);
    if (cause === 'database timeout') child.send({ version: 1, error: 'timeout' });
    if (cause === 'shutdown') await native.close();
    if (cause === 'cancel') await expect(task).rejects.toThrow('stopped');
    else if (cause === 'shutdown') await expect(task).rejects.toThrow('shutting down');
    else await expect(task).rejects.toMatchObject({ code: '57014' });
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    expect(read).not.toHaveBeenCalled();
    expect(native.stats().fallback).toBe(0);
});
