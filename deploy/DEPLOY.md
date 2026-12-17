# canquery - deployment guide

A generic single-server deployment. canquery is two parts - an Express API
(`server/`) and a built React SPA (`client/`) - plus a small set of background
jobs. In production the API process serves the built SPA itself, so the only
public-facing piece you need in front of it is a TLS-terminating reverse proxy.

Placeholders to substitute: `<your-domain>` (the public hostname), `<password>`
(a generated DB password), `<contact-email>` (a polite contact for the upstream
User-Agent).

The target host needs Node 22 (CI pins 22.22.1), Python 3, systemd,
PostgreSQL 16 with PostGIS 3.5 and nftables.

## 1. Deployment ownership and verified releases

Use the [immutable release procedure](immutable-releases.md) for new production
installations and routine upgrades. CI publishes the exact reviewed source and
tested frontend with a full hash manifest. Stage dependencies as a deployment
user, then seal and promote root-owned releases. API, ingest and map runtime
identities must be separate from deployment ownership and each other.

Keep the existing checkout, ignored configuration, old assets and backup evidence
when converting an established host. Do not merge into or compile inside the
active runtime directory. The release helper previews by default, refuses source
or predecessor drift, and does not apply migrations or restart services. Use the
selected release's runbook for those coordinated operations. Historical
`opencanada` names may remain where installed; they are not fresh-install paths.

The remaining infrastructure examples describe the individual subsystems. Adapt
their paths to the independent immutable service links and external private
configuration. Never replay fresh database/user setup against an existing host.

## 2. Database

```bash
# as a postgres superuser:
psql -c "CREATE ROLE canquery LOGIN PASSWORD '<password>'"
psql -c "CREATE DATABASE canquery OWNER canquery"
psql -d canquery -c "CREATE EXTENSION postgis"
```

Create each service's private environment from `server/.env.example` outside
the release. Root-controlled systemd `EnvironmentFile` directives load it;
never copy a whole historical environment over a running service's settings:

```
NODE_ENV=production
PORT=3100
CANQUERY_DATABASE_URL=postgres://<service-login>:<password>@127.0.0.1:5432/canquery
CKAN_USER_AGENT=canquery/1.0 (<contact-email>)
CORS_ALLOWED_ORIGINS=https://<your-domain>
STORE_BUDGET_GB=15
STORE_IDLE_TTL_HOURS=24
# Required: an app-readable path on PostgreSQL's data filesystem.
# A readable mount anchor such as /var/lib is preferable when a Docker volume's
# data directory itself is 0700. Worker startup and ingests fail closed if this
# path cannot be checked or its emergency free-space floor would be crossed.
STORE_DATA_PATH=<readable-path-on-postgres-filesystem>
STORE_MIN_FREE_GB=2
TMP_MIN_FREE_MB=512
MAP_STORE_BUDGET_GB=20
MAP_MIN_FREE_GB=30
MAP_STORE_DATA_PATH=<readable-path-on-postgres-filesystem>
MAP_R2_BUDGET_GB=100
```

PMTiles uses two bucket-scoped S3 credentials. Put the read settings in
`/etc/canquery/runtime/canquery-api.env` and the write settings in
`/etc/canquery/runtime/canquery-map.env`. Avoid shell history.
Keep them root-owned mode `0600` for systemd to load.
The API and map worker must use separate Unix identities and cannot read each
other's credential files. Grant the API credential Object Read only and the
worker credential Object Read & Write only. Keep the R2 bucket private: no public development URL,
custom domain, or browser CORS policy is required.

Never commit private environment files. Apply required forward migrations only
at the release's reviewed database boundary, with its explicit private database
configuration and the deployment account:

```bash
sudo -u canquery-deploy /usr/bin/node --env-file=/etc/canquery/runtime/owner.env \
  "$RELEASE_FINAL/server/scripts/migrate.js"
```

The owner environment must be readable only by the deployment identity.
Check the target database and release before running the migrator. Apply
the [reviewed database grants](database/README.md) before starting consumers.

For 057 and 058, pause scheduled source syncs and allow in-flight syncs and
the old map worker to finish before stopping that worker. Migration 057 seeds
the portal cooldowns from pending retries once. Apply both migrations and
their grants, start the new map worker and check queue ages against
`public.map_job_schedule`. Deploy the [observer](component-monitoring.md)
separately after its read-only query succeeds. Restart the API on the new
release and verify the three versions before resuming schedules. No ingest
restart is needed for these schema additions on an already pinned host.
Keep both migrations on rollback. An older map worker can fail other maps
on the same portal, so keep it stopped until a compatible build is ready.

## 3. Firewalls

The API listens on `:3100`. Keep it private - reachable only from loopback (and,
if your reverse proxy runs in Docker, that bridge network). Bind it to localhost
and/or add an nftables/ufw rule so `:3100` is not exposed publicly; only the
reverse proxy should reach it.

Catalogue resources are untrusted outbound input. The worker validates every
download URL and redirect, resolves every hostname, rejects non-public
addresses, and pins the validated address for the connection. Install the
nftables template as a required second layer so a future application regression
still cannot open new connections to private, loopback, link-local, metadata,
or special-purpose networks:

```bash
install -d -m 0755 /etc/canquery
cp deploy/canquery-egress.nft /etc/canquery/canquery-egress.nft
cp deploy/canquery-egress-firewall.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now canquery-egress-firewall
nft list table inet canquery_egress
```

The template matches `canquery-api`, `canquery-ingest` and `canquery-map`, permits established reverse-proxy
traffic, loopback DNS/PostgreSQL on ports 53 and 5432/5433, then rejects new
private-network destinations. If the deployment uses a different Unix user,
change both the systemd `User`/`Group` and nftables `meta skuid` value. If
PostgreSQL or the resolver lives at another private address, add only that exact
address and service port before the reject rules. Do not broadly allow the whole
Docker or RFC1918 subnet. The API and worker units require the firewall unit, and
firewall reloads replace the rules atomically.

## 4. systemd units

Follow [independent service versions](immutable-releases.md#independent-service-versions)
before installing the templates in `deploy/`. The units require the reviewed
root-owned launcher at `/usr/local/lib/canquery/runtime-release.py`, separate
private environments and direct links `current`, `ingest-current` and
`map-current` under `/opt/canquery`. These commands assume a new installation
with the template names and all prerequisites already in place.

```bash
cp deploy/canquery-api.service deploy/canquery-worker.service deploy/canquery-map-worker.service /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/canquery-{api,worker,map-worker}.service
systemctl daemon-reload
systemctl enable --now canquery-api canquery-worker canquery-map-worker
curl -fsS http://127.0.0.1:3100/readyz
/usr/bin/python3 -I /usr/local/lib/canquery/runtime-release.py verify \
  --api "$API_SHA" --ingest "$INGEST_SHA" --map "$MAP_SHA"
```

`canquery-api` serves the API + SPA; `canquery-worker` drains the ingest queue;
`canquery-map-worker` builds bounded local PostGIS indexes and private-R2
PMTiles archives one at a time.
The worker unit applies a cgroup memory ceiling and gives an active ingest a
bounded grace period on SIGTERM. Excel conversion has a second, lower V8 heap
limit and timeout inside its child process.

For upgrades, run `npm run migrate` before restarting the worker. The worker
lease/heartbeat code requires migration `005_ingest_job_leases.sql`.

Confirm the configured filesystem anchor is readable by the app user before
starting the worker:

```bash
sudo -u canquery-ingest stat -f <readable-path-on-postgres-filesystem>
```

Calgary PMTiles additionally require Tippecanoe 2.79.0, pinned to immutable
commit `68ab8dcc229f95b8b25877697d5e8d66783af503`. Build it in a matching
AlmaLinux 10 environment, verify `tippecanoe --version`, then install the
read-only bundle under `/opt/canquery-tippecanoe/releases/2.79.0-68ab8dcc` and
point `/opt/canquery-tippecanoe/current` at that release. Do not install an
unversioned package at deploy time.

## 5. First harvest and place index

Dev-sized runs use `--limit`. The first full catalogue harvest can take
hours. Run it under the deployment identity with its private environment.
The pinned map worker drains the queue on its own.

```bash
cd /opt/canquery/current/server
owner=(sudo -u canquery-deploy /usr/bin/node --env-file=/etc/canquery/runtime/owner.env)
"${owner[@]}" scripts/catalog-sync.js --limit=500
"${owner[@]}" scripts/catalog-sync.js

# Import the versioned Statistics Canada SGC hierarchy, then validate and sync
# every enabled municipal/source adapter.
"${owner[@]}" scripts/sync-places.js
"${owner[@]}" scripts/sync-municipal-sources.js
# Inspect failed map jobs for one source; add --apply only after its upstream
# endpoint has been verified from the production host.
"${owner[@]}" scripts/retry-map-source.js --source="$SOURCE_ID"
```

Use `"${owner[@]}" scripts/sync-source.js --source="$SOURCE_ID" --dry-run` before enabling a new
source. Adapters retain publisher-specific licences and only publish resources
they can identify safely. Spatial ArcGIS leaf layers use bounded upstream
viewports; configured CKAN GeoJSON DataStore resources are queued for a bounded
local PostGIS index. Catalogued direct GeoJSON resources use the same queue and
are streamed, CRS-validated, and reprojected to WGS84 without loading a whole
file into memory. Opendatasoft sources reconstruct and validate their separate
CSV and GeoJSON export URLs from the configured catalogue identity; queued URLs
are never treated as arbitrary download targets. Socrata sources reconstruct
catalogue, CSV and paginated GeoJSON endpoints from their configured portal and
record id. Geometry tables within the row cap become immutable PMTiles in the
private object bucket; all other admitted CSVs remain discoverable and honestly
fall back to loadable or download-only according to row/column caps.
Shared CKAN portals may be configured with an exact organization filter and a
separate dataset base URL. Discovery pins the advertised count and fails closed
on count drift, duplicate or missing package ids, truncated pages, or records
outside the configured organization. Keep publisher and record-level licence
rules explicit for each municipal organization.

Each publishing municipal sync holds a session advisory lock for its own
source through discovery and publication. A second run for the same source
reports `skipped: busy` without starting a receipt. Dry runs skip the lock
and make no catalogue changes. A successful run completes its receipt in
the publication transaction. After connection loss only its unfinished
receipt can be retried. Check unfinished receipts against active sessions
after a process crash. Health uses the latest completed run.

When ArcGIS returns ambiguous service or layer metadata, check the portal
and the source-scoped dry run. Failed reads preserve known identities and
count towards the existing failure limit. A well-formed service listing
that proves a layer is gone still uses the normal guarded sweep.

## 6. Cron jobs

Scheduled jobs follow the API release on their next invocation. A job that
is already running stays in the directory it entered. Check both installed
wrappers, their allowlists and the active schedule when switching from a
checkout. Keep the installed schedules and any local identity or path
overrides. Coordinate a change of sync code with the drain in section 2.

For a new installation, keep the two wrappers root-owned, with mode `0750`.
Create a private, root-owned log directory and arrange log rotation. Use
deployment-owner-only mode `0600` files for the ordinary settings and the
separate map write credential. The latter is loaded only for map pruning.
Review the optional jobs in the cron template before enabling any of them.

```bash
install -d -m 0700 -o root -g root /var/log/canquery-jobs
cat > /usr/local/sbin/canquery-run-job.sh <<'EOF'
#!/bin/sh
set -eu
umask 077
[ "$#" -eq 1 ] || exit 64
case "$1" in
  catalog-sync|incremental-sync|sync-municipal-sources|evict-store|seed-top100) ;;
  indexnow-submit|sample-resource-rows|build-lmia-history|load-oas-amounts) ;;
  sync-search-console|build-search-growth-report) ;;
  *) exit 64 ;;
esac
cd -P /opt/canquery/current/server
exec >> "/var/log/canquery-jobs/$1.log" 2>&1
# The private report uses mode 0640 for its authorized reader group.
if [ "$1" = build-search-growth-report ]; then umask 027; fi
exec /usr/sbin/runuser -u canquery-deploy -- /usr/bin/node \
  --env-file=/etc/canquery/runtime/owner.env "scripts/$1.js"
EOF
chmod 0750 /usr/local/sbin/canquery-run-job.sh
cat > /usr/local/sbin/canquery-run-map-job.sh <<'EOF'
#!/bin/sh
set -eu
umask 077
[ "$#" -eq 1 ] && [ "$1" = prune-map-objects ] || exit 64
cd -P /opt/canquery/current/server
exec /usr/sbin/runuser -u canquery-deploy -- /usr/bin/node \
  --env-file=/etc/canquery/runtime/owner.env \
  --env-file=/etc/canquery/runtime/owner-map.env scripts/prune-map-objects.js \
  >> /var/log/canquery-jobs/prune-map-objects.log 2>&1
EOF
chmod 0750 /usr/local/sbin/canquery-run-map-job.sh
install -m 0644 -o root -g root "$RELEASE_FINAL/deploy/canquery.cron.d" /etc/cron.d/canquery
```

Schedule (see `deploy/canquery.cron.d`): `catalog-sync` daily, `incremental-sync`
every 30 min, municipal sources daily, `evict-store` every 15 minutes, and the Top 100 seed
daily. Unreferenced PMTiles objects are pruned daily after a 24-hour recovery
grace period. The versioned SGC place import runs during deployment (and again when its
configured vintage changes). The ingest worker is the systemd service from step
4, not cron. The map worker is also a systemd service; `maps:drain` is useful for
an initial source launch or controlled rebuild.

`sample-resource-rows` is optional and commented out too. Each run reads the
first rows of up to `ROW_SAMPLE_BATCH` (50) live DataStore tables that have no
sample yet, are due for a recheck or changed version: the resource pages Google
showed most often first, then the rest of the catalogue in id order. With
`ROW_SAMPLE_FILES=true` it also reads CSV files that are not prepared; their
pages are noindex (see `deploy/indexing-discovery.md`, which also covers
`INDEX_POLICY_ENGINES` for keeping them in engines other than Google), so this
is off by default. A DataStore table costs one 10-row `datastore_search` call and a CSV
one ranged request for its first `ROW_SAMPLE_HEAD_BYTES` (64 KiB). Reads are paced
per host (`ROW_SAMPLE_HOST_GAP_MS`, `ROW_SAMPLE_HOST_MAX`), a host that answers
429 is left alone for as long as it asks, and failures back off for up to 30
days. Resource pages then carry the first rows in their HTML for crawlers that
do not run JavaScript; `ROW_SAMPLES_RENDER=false` in the API environment hides
them. Run `node scripts/sample-resource-rows.js --dry-run` to see the next
batch before enabling the schedule.

`build-lmia-history` is optional and commented out as well. It reads every
English file of the federal positive LMIA employers list (dataset
`90fed587-1364-4f33-a9ee-208181dc0b97`; CSV from 2014, Excel from 2020) through
the same download guard and Excel converters as preparation, and loads one row
per employer line into `lmia_positive_rows` (migration 050), then refreshes the
`lmia_employers` view the `/lmia` pages search. A file whose catalogue version is
unchanged is skipped, so a daily run downloads nothing until the publisher adds or
corrects a file; the first run downloads all 40 files (about 30 MB) one at a time
and takes a few minutes. A file that fails keeps its last good rows, and the run
records the failure in `lmia_files` and `sync_runs` (kind `lmia-history`); that
version is not downloaded again until the publisher changes the file. A run also
rebuilds the view when an earlier refresh did not finish. Run
`node scripts/build-lmia-history.js --dry-run` first: it downloads and reads the
changed files and writes nothing. `--force` reloads every file and
`--file=RESOURCE_ID` handles one (and retries a version that failed). The database needs the `pg_trgm` extension
(PostgreSQL contrib), which migration 050 creates.

`load-oas-amounts` is optional and commented out too. It reads the five CSV
tables of the federal dataset "Old Age Security (OAS) - Table of Benefit Amounts
by marital status and income level" (`dfa4daf1-669e-4514-82cd-982f27707ed0`:
the Guaranteed Income Supplement and the Allowances by yearly income) through
the same download guard as preparation and loads each one into `oas_rows`
(migration 054) under the quarter the file names. The publisher replaces the
files in place every quarter, so every quarter loaded stays in the tables, and
the `oas_periods` view lists a quarter once its five tables are in: a quarter
replaced only in part is never shown. A file whose catalogue version is the one
loaded is skipped, so the hourly run downloads nothing between the quarterly
updates (five files of about 50 KB when there is one). A file is loaded only
when it is exactly the table expected, the copy the catalogue describes and
labelled with a quarter that can be right:

- the download has the size and the MD5 the catalogue records for the file (the
  publisher's portal records both at upload); a short copy or an old one from a
  cache is a failed download;
- an unknown layout, a blank or non-numeric cell, a second quarter in one file,
  income bands that do not follow one another from 0, an amount that rises with
  income, a pension lower from age 75 than before, amounts that are all 0, a
  table that stops before its benefit has run out or amounts out of scale with
  the incomes (a decimal point lost) refuse the file;
- the quarter a file names is the one its upload falls in or the one after it,
  and is not older than the quarter the dataset's other files hold now: once
  the publisher has moved on, an earlier quarter is never rewritten.

A refused file leaves the loaded quarter as it is. The refusal is remembered in
`sync_progress` (`oas-amounts`): a failed download (the publisher unreachable, a
missing file, a copy that is not the catalogue's) is tried again on the next
run, any other refusal six hours after its last attempt, and a new version of
the file at once.

The run exits 1, and writes a failed row to `sync_runs` (kind `oas-amounts`),
while anything is wrong, not only when a file fails in that run: a file waiting
for its next attempt, a later quarter that has stayed incomplete for a day (or
whose five tables do not agree on the income year), a quarter still shown a week
after it ended, fewer than five CSV files in the catalogue, or a table the site
does not know. A failure that stands unchanged is written once a day; the run's
JSON output always lists it under `problems`. `/api/v1/ops` does not report this
job, so read its output or `sync_runs` around each quarter's start.

Migration 054 creates the tables without granting them: apply
`deploy/database/runtime-roles.sql` again after it (see `deploy/database/README.md`),
or the API's role cannot read them. Run
`node scripts/load-oas-amounts.js --dry-run` first: it downloads and reads the
changed files, writes nothing, and names the quarter a real run would show.
`--force` reloads every file and `--file=RESOURCE_ID` handles one; both try a
refused version again at once.

The two Search Console entries are intentionally commented out in the generic
cron template. Before enabling them, create a Google Desktop OAuth client owned
by the site operator, enable the Search Console API, and set the OAuth app to a
durable publishing status. External apps left in Testing receive seven-day
refresh tokens, which are not suitable for unattended cron jobs. Run the
authorization flow on an operator workstation so its loopback callback can open
in the same browser session, then copy only the resulting mode-0600 credential
file to the server path configured by `GSC_OAUTH_PATH`:

```bash
# On the operator workstation:
cd server
node scripts/authorize-search-console.js \
  --client-secret /private/path/desktop-oauth-client.json \
  --output /private/path/canquery-gsc-oauth.json

# Securely copy that output to GSC_OAUTH_PATH on the server, then run there:
cd /opt/canquery/current/server
owner=(sudo -u canquery-deploy /usr/bin/node --env-file=/etc/canquery/runtime/owner.env)
"${owner[@]}" scripts/sync-search-console.js --days=90
"${owner[@]}" scripts/build-search-growth-report.js
```

To compare a release against a frozen period, pass `--start YYYY-MM-DD`,
`--end YYYY-MM-DD`, `--compare-start YYYY-MM-DD`, and `--compare-end YYYY-MM-DD`
after `scripts/build-search-growth-report.js`. Both periods must have the same length (1–90
days), cannot overlap, and cannot extend beyond imported finalized data.
Every report breakdown uses the selected current period. Imported-day counts
make gaps visible; missing dates are not confirmed zero traffic.

Use `--output /private/path/report.html` for a separate report and
`--json /private/path/baseline.json` for a mode-600 baseline that refuses to
overwrite an existing file. `--releases /private/path/releases.json` (or
`GSC_RELEASES_PATH`) accepts an array of `{ "date": "YYYY-MM-DD", "label":
"Release description" }` annotations. Record actual release dates; the report
labels releases after its selected period. Keep these files private. Report
generation reads one consistent database snapshot and does not import or
modify Search Console data.

The client requests only `webmasters.readonly`. The first sync imports 90
finalized Pacific-time days, including aggregate query-to-page attribution;
later runs replace a seven-day overlap atomically. Serve the file configured by
`GSC_REPORT_PATH` only through an authenticated, noindex operator route. Once the
initial import and protected report are verified, uncomment the 06:15 UTC sync
and 06:30 UTC report entries.

After an SEO-facing release, verify the response before asking Google to
recrawl it. A canonical dataset, resource, place, and organization page must
return HTTP 200 with a non-empty `data-cq-seo-snapshot`, one `<h1>`, one
canonical link, and valid JSON-LD in the initial HTML. An alias should return
301 to the canonical slug, an unknown route should return a noindex 404, and a
catalogue lookup outage should return a noindex 503 with `Retry-After`.
Confirm that `/sitemap.xml` includes the dataset, resource, place, and
organization sitemap families. The installed read-only OAuth grant supports
API URL inspection. Sitemap submission and requesting indexing require the
owner-authenticated Search Console UI; retain the existing OAuth scope.
Rebuild the private report after
seven finalized days for crawl/indexing checks and compare the next complete
28-day semantic-query cohort with the pre-release baseline; diagnostic UUID and
`site:` traffic is retained in storage but excluded from the actionable table.

Incremental sync advances its persisted checkpoint only after a complete
overlap-window traversal. Reaching its safety page cap records an incomplete run
and does not advance that checkpoint. A successful unlimited full sync also sweeps
upstream-deleted datasets, with a configurable maximum-delete-fraction guard.

## 7. Database backups

`deploy/canquery-backup.sh` provides a host backup script for the application and
analytics databases. Install it as a root-owned executable and invoke it under
the host's existing backup lock. It requires Bash, Python 3, PostgreSQL client
tools and a local `postgres` account with peer access.

The caller can set `CANQUERY_BACKUP_APP_DATABASE` (default `canquery`),
`CANQUERY_BACKUP_ANALYTICS_DATABASE` (default `canquery_analytics`),
`CANQUERY_BACKUP_DIR` (default `/var/backups/canquery`),
`CANQUERY_BACKUP_KEEP_DAYS` (default `7`) and
`CANQUERY_BACKUP_MIN_FREE_GB` (default `2`, in GiB). Set the filesystem floor
for the complete host workload, including worker headroom, rather than just
the dump itself. The script checks free space before and during each dump.

Each database is attempted independently. A dump is published only after a
successful exit, a nonempty file and a readable `pg_restore --list` manifest.
Failures remove that attempt's partial file and produce a nonzero script exit.
Retention runs even after a failed attempt, but always preserves the newest
two manifest-readable backups per database regardless of age. Other files and
release evidence directories are outside scheduled retention. Manifest checks
do not replace isolated restore drills or verified encrypted off-host copies.

Large numbers of prepared tables and sequences can exceed PostgreSQL's shared
lock capacity during a full dump. Size `max_locks_per_transaction` for the
actual relation count and concurrent workload; changing it requires a database
restart. A failed dump must not be treated as a recovery point.

The local map feature cache and PMTiles archives are reproducible. To keep logical dumps compact,
exclude only its data while retaining its schema, queue, and map metadata:

```bash
pg_dump --format=custom --exclude-table-data=map_store.features canquery > canquery.dump
```

A restore destination needs the PostGIS package installed before migrations or
restore. At startup the map worker queues any metadata row whose feature data is
absent and any PMTiles row whose object is confirmed missing. R2 archives need
not be copied into the PostgreSQL dump; a restored catalogue can reuse intact
objects or rebuild missing ones from the configured Socrata source. This does
not replace an encrypted, tested off-server backup for the
catalogue and user-loaded tables.

## 8. Frontend build + reverse proxy

The API serves the CI-verified `client/dist` included in its sealed release.
Promote that artifact using [immutable releases](immutable-releases.md); routine
production deployment does not compile the frontend or run the full suite on
the shared host. Retain previous hashed assets and publish the new index last
before the atomic release switch. Restart only the services affected by the
reviewed change after their compatibility and migration gates pass.

Then point your reverse proxy at the API. A Caddy example is in
`deploy/caddy-snippet.txt`; the equivalent in nginx is a simple `proxy_pass` to
`127.0.0.1:3100`. Terminate TLS at the proxy (e.g. Let's Encrypt).

## 9. Smoke test

```bash
curl -s https://<your-domain>/healthz
curl -s 'https://<your-domain>/api/v1/stats'
curl -s 'https://<your-domain>/api/v1/datasets?q=housing&limit=3'
curl -s 'https://<your-domain>/api/v1/places?featured=true'
curl -s 'https://<your-domain>/api/v1/places?q=Oshawa'
curl -s 'https://<your-domain>/api/v1/places?q=Toronto'
curl -s 'https://<your-domain>/api/v1/places?q=Ottawa'
curl -s 'https://<your-domain>/api/v1/places?q=Montr%C3%A9al'
curl -s 'https://<your-domain>/api/v1/places?q=Vancouver'
curl -s 'https://<your-domain>/api/v1/places?q=Calgary'
curl -s 'https://<your-domain>/api/v1/places?q=Halifax'
curl -s 'https://<your-domain>/api/v1/places?q=Hamilton'
curl -s 'https://<your-domain>/api/v1/places?q=Surrey'
curl -s 'https://<your-domain>/api/v1/places?q=Mississauga'
curl -s 'https://<your-domain>/api/v1/places?q=Brampton'
curl -s 'https://<your-domain>/api/v1/sources?place=clarington-on'
curl -s 'https://<your-domain>/api/v1/sources?place=caledon-on'
curl -s 'https://<your-domain>/api/v1/sources?place=ottawa-on'
curl -s 'https://<your-domain>/api/v1/sources?place=vancouver-bc'
curl -s 'https://<your-domain>/api/v1/sources?place=halifax-ns'
curl -s 'https://<your-domain>/api/v1/sources?place=hamilton-on'
curl -s 'https://<your-domain>/api/v1/sources?place=surrey-bc'
# UI: search by place, open a mapped dataset, pan/zoom the live Map tab, then load its table snapshot
```

## 10. Rollback

```bash
systemctl stop canquery-api canquery-worker canquery-map-worker
nft delete table inet canquery_egress
# remove the reverse-proxy block + reload the proxy; remove /etc/cron.d/canquery
```

The database can stay; it lives in its own role/db and is safe to leave in place.

### Idle table expiry

`STORE_IDLE_TTL_HOURS` is an integer from 0 through 876000, default 24; 0 disables inactivity expiry while keeping budget enforcement. It is read by each scheduled `evict-store` invocation. The schedule uses the existing deployment-owner wrapper and skips a busy store lock. Expiry affects only unpinned ready table snapshots; active readers and pending/running refresh jobs are protected. Metadata and Map visits do not renew table retention. Successful local row/aggregate/profile/export reads renew it, including cached responses. A visible Table/Chart view calls bodyless `POST /api/v1/resources/:id/activity` immediately and every five minutes. This returns 204 for a renewed ready snapshot, 409 without one, or 404 for an unknown resource; it is no-store, rate limited and creates no job or popularity event.

For rollout, verify backups and the exact release, deploy the API/client with expiry explicitly set to 0, then run `STORE_IDLE_TTL_HOURS=24 node scripts/evict-store.js --dry-run` as the application user. This preview performs no cleanup or run-history writes. After reviewing the candidate/pin/active counts and bytes, set 24 and install the 15-minute schedule. Observe at least two scheduled runs; zero candidates is a valid result. A returning visitor uses normal preparation or the original download when a copy has expired. To disable expiry, set 0; no API restart or schema rollback is required. Preserve budget/floor settings and the existing disk-recovery protections. Restore the previous schedule before rolling back the release. Cache removals are not undone by a code rollback.
