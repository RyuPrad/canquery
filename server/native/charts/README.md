# Automatic chart helper

The helper is optional. The default is `CHART_NATIVE_ENABLED=false`. Build it
with the [contributor instructions](../../../CONTRIBUTING.md#optional-native-charts).
For local use, set `CHART_NATIVE_ENABLED=true` on the API process and restart
it. A release uses the [verified executable](../../../deploy/immutable-releases.md#optional-chart-acceleration)
shipped with that release. The API starts it lazily.

## Which work moves

The resource Chart tab, Insights cards, homepage previews and prepared
summaries all call `analyzeSnapshot`. Consumers of those same automatic
analyses get the same behaviour. Completed analyses, table models and
matching persisted summaries keep their existing cache identities. A cache
hit needs no helper call.

| Cold work | Implementation when enabled |
| --- | --- |
| Automatic, unfiltered table profile | Rust reads the same bounded sample from the immutable table and returns column and row evidence. |
| Eligible batch with no measures | Rust reads the projected columns with binary COPY and groups raw spelling codes with Polars. PostgreSQL supplies locale-sensitive label folding. |
| Sums, averages, other measures or mixed batches | PostgreSQL computes every group in the batch. |
| Search, filters, pinned filters, scoped rescans, custom charts and unsupported keys | Existing JavaScript and SQL paths. |
| Model building, selection, validation, display and animation | Existing engine and client. |

A count batch must use only category, ISO or day-first date keys ranked
by count or key. It must contain a category on at least 10,000 rows or
a date stored as text. The entire batch must qualify. This keeps numeric
reductions in PostgreSQL with their original floating-point behaviour.

## Process and limits

The API starts one child at `server/native/bin/canquery-charts` with a
fixed environment and no listening socket. Its two pipes carry length-prefixed
UTF-8 JSON. Only the initial frame contains the database credentials. A
request contains a snapshot lock key and a typed plan. The helper validates
identifiers and generates its own SQL. A 1 MiB request limit and 4 MiB reply
limit bound the protocol.

The helper uses one additional connection to the same local PostgreSQL 16
database, under the same login and a read-only transaction. It accepts an
existing plain TCP loopback reader on a UTF-8 database using libc with a C,
POSIX, C.UTF-8 or en_US.UTF-8 character classification. Remote, encrypted,
socket and custom session configurations stay on the configured driver.
The API keeps the original reader lease. Each helper transaction also takes
a shared advisory lock for that resource. Table publication and retirement
keep their existing ownership rules.

Only one native operation runs at a time, with up to three Polars threads.
There is no helper queue. A busy helper leaves the caller on the normal
engine within the existing chart scan slots. The sample still targets up to
20,000 rows and 240,000 cells with the same scatter allowance. A full count
scan allows up to one million rows, 16 million projected cells, 200,000
distinct source values across columns and a 16 MiB dictionary. Each operation
allows up to 64 MiB of incoming database traffic. The Linux child has a
384 MiB address-space limit.

## Failure handling and verification

A refused plan or size limit falls back within the remaining statement
budget. A crash, missing executable or malformed response also opens a
60-second cooldown. A deadline uses the existing chart timeout response.
Cancellation terminates the active child and discards the connection.
A second request sharing the analysis can retry on its own lease. Shutdown
stops the child before the API closes its pool.

The API emits cumulative `[chart-native]` counters every five minutes after
the first attempt and on shutdown. `profile` and `counts` record completed
operations. `profileMs`, `countsMs`, `bytes` and `peakKiB` describe their
cost and the highest reported child resident memory. `fallback` counts
requests handed to the existing engine. Its reasons include `busy`,
`unavailable`, `limits` and `failures`. `cancelled` and `timeouts` end
the affected operation. Ineligible batches bypass the helper entirely.

Keep the profile rules in sync with `server/services/charts/` and the
sample, grouping and ranking rules with `server/db/chartQueries.js`.
The native integration tests compare profiles and selected charts from
both engines and require actual helper execution. Add a fixture for every
observed discrepancy. Run the chart tests with a disposable database and
check the client with animation enabled. A performance improvement must
preserve the chart values, labels, ordering, notes and exclusions.
