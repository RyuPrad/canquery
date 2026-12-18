// Private protocol with one persistent child. One request at a time means
// a disconnect or deadline can stop the entire calculation, including Polars.
const { spawn } = require('node:child_process');
const path = require('node:path');

const executable = path.resolve(__dirname, '../../native/bin/canquery-charts');
const MAX_REQUEST = 1024 * 1024;
const MAX_REPLY = 4 * 1024 * 1024;

// A byte count and UTF-8 JSON. No credentials in arguments, the child's
// environment, logs or error messages. No file descriptors beyond the pipes.
function frame(value) {
    const json = JSON.stringify(value);
    const n = Buffer.byteLength(json);
    if (n > MAX_REQUEST) return null;
    const packet = Buffer.allocUnsafe(n + 4);
    packet.writeUInt32BE(n);
    packet.write(json, 4);
    return packet;
}

function startWorker(credentials) {
    const hello = frame(credentials);
    if (!hello) throw new Error('Chart configuration too large');
    const child = spawn(executable, [], {
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { MALLOC_ARENA_MAX: '2', POLARS_MAX_THREADS: '3', RAYON_NUM_THREADS: '3' }
    });
    let pending;
    let stopped = false;
    // CLI callers can exit between scans. A request or a shutdown keeps
    // the pipes alive until the reply or the child's close event.
    function reference(on) {
        for (const handle of [child, child.stdin, child.stdout]) {
            if (on) handle.ref();
            else handle.unref();
        }
    }
    const closed = new Promise(resolve => child.once('close', () => {
        stopped = true;
        pending?.finish({ error: 'failed' });
        resolve();
    }));

    function stop() {
        if (!stopped) {
            stopped = true;
            reference(true);
            child.kill('SIGKILL');
        }
        return closed;
    }

    child.on('error', stop);
    child.stdin.on('error', stop);
    child.stdout.on('error', stop);
    child.stdout.on('data', chunk => {
        if (!pending || stopped) return void stop();
        const work = pending;
        work.size += chunk.length;
        if (work.size > MAX_REPLY + 4) return void stop();
        work.chunks.push(chunk);
        if (work.size < 4) return;
        if (!work.expected) {
            const first = work.chunks.length === 1 ? chunk : Buffer.concat(work.chunks);
            work.expected = first.readUInt32BE() + 4;
        }
        if (work.expected > MAX_REPLY + 4 || work.size > work.expected) return void stop();
        if (work.size < work.expected) return;
        try {
            const response = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(work.chunks).subarray(4)));
            if (response.version !== 1) return void stop();
            work.finish(response);
        } catch {
            void stop();
        }
    });
    child.stdin.write(hello, () => hello.fill(0));

    function run(packet, timeoutMs, signal) {
        return new Promise(resolve => {
            if (stopped || pending) return resolve({ error: 'failed' });
            reference(true);
            const cancel = () => {
                pending?.finish({ error: 'cancelled' });
                void stop();
            };
            const timer = setTimeout(() => {
                pending?.finish({ error: 'timeout' });
                void stop();
            }, timeoutMs);
            const finish = response => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', cancel);
                pending = null;
                if (!stopped) reference(false);
                resolve(response);
            };
            pending = { chunks: [], size: 0, expected: null, finish };
            signal?.addEventListener('abort', cancel, { once: true });
            if (signal?.aborted) return cancel();
            child.stdin.write(packet);
        });
    }

    return { run, stop, get stopped() { return stopped; } };
}

module.exports = { frame, startWorker };
