# Verified immutable releases

Build with Node 22.22.1, matching CI. Routine production releases consume the
`canquery-<commit>` CI artifact after all required jobs pass for that exact
commit. The artifact includes reviewed source, the tested frontend and chart
helper, locked dependency manifests, migration inventory and a standalone backup uploader.
Native analytics and task-specific database/browser/operational acceptance
remain separate gates. No command below runs migrations or restarts services.

Use a deployment account to own source checkouts and isolated staging. Runtime
API/ingest/map identities must be different accounts. Root owns final releases,
all three service links and separately installed operations code. Runtime directories,
credentials, databases and backups remain outside releases. Preserve historical
checkout/service names on existing hosts until their scoped migration is ready.

## Prepare and review

Record the current commit, service/unit configuration, database migration state,
frontend hashes and approved compatibility boundary. Obtain and validate fresh
database/configuration backups and remote recovery evidence. Resolve physical
headroom before staging; budget for dependencies, both frontend generations and
temporary work without lowering the configured safety floors.

Download the exact successful CI tarball and checksum. Copy its full SHA-256
from the trusted CI receipt; do not derive the expected value from an untrusted
archive on the target. Fetch the reviewed commit into a clean deployment-owned
checkout. `release.py` verifies the trusted archive hash, every member's path,
mode, size and digest, and all tracked bytes against that checkout's Git object.
Generated files are restricted to the built frontend, standalone uploader and
one chart executable in releases that contain the Rust crate. Source symlinks,
traversal, duplicate entries and private `.env` files are rejected.

The native CI job builds `server/native/bin/canquery-charts` on Ubuntu 24.04
x86-64 with Rust 1.100.1 and the checked-in Cargo lockfile. It tests that
executable against disposable PostgreSQL. Packaging requires
`--charts-sha256` from that job, checks the downloaded bytes and records
mode 0755. The stage and seal checks cover the executable. Preserve it with
its own release when rolling back. Older releases without the crate omit it.
No Rust installation or recompilation is needed on the host.

The following placeholders represent deployment-specific paths and hashes.

```bash
RELEASE_SHA=<complete-reviewed-commit>
RELEASE_CHECKSUM=<trusted-CI-tarball-sha256>
RELEASE_ARCHIVE=/private/artifacts/canquery-$RELEASE_SHA.tar.gz
RELEASE_CHECKOUT=/home/canquery-deploy/source
RELEASE_STAGE=/opt/canquery/staging/$RELEASE_SHA
RELEASE_FINAL=/opt/canquery/releases/$RELEASE_SHA
RELEASE_PREVIOUS=/opt/canquery/releases/<previous-commit>
```

Root creates `/opt/canquery/staging` for the deployment account and
`/opt/canquery/releases` as root-owned mode 0755. Keep both on the same
filesystem so final relocation is atomic. The runtime accounts must not belong
to the deployment group. The deployment account must not own the final-release
parent or any of the service links.

For the first conversion of an existing host, preserve its active checkout and
private environment. Create a baseline artifact from its exact clean deployed
commit and the already verified deployed `client/dist`, using the new packer's
`--source-root` option. Stage that baseline privately as an asset reference;
do not activate the old code or rebuild its frontend. This gives the first new
release a hash inventory for retained assets. Subsequent releases reference
the previous sealed release. An existing real directory at `current` is never
overwritten by the activation tool.

## Stage as the deployment user

Run the helper from the reviewed checkout. Every operation previews by default;
`--apply` is an explicit mutation. The stage directory must not already exist.

```bash
python3 deploy/release.py stage --archive "$RELEASE_ARCHIVE" \
  --sha256 "$RELEASE_CHECKSUM" --commit "$RELEASE_SHA" \
  --checkout "$RELEASE_CHECKOUT" --destination "$RELEASE_STAGE" \
  --previous-release "$RELEASE_PREVIOUS"
python3 deploy/release.py stage --archive "$RELEASE_ARCHIVE" \
  --sha256 "$RELEASE_CHECKSUM" --commit "$RELEASE_SHA" \
  --checkout "$RELEASE_CHECKOUT" --destination "$RELEASE_STAGE" \
  --previous-release "$RELEASE_PREVIOUS" --apply
npm ci --prefix "$RELEASE_STAGE/server" --omit=dev
# Only when the release ships the hosted extension:
npm ci --prefix "$RELEASE_STAGE/server/enterprise" --omit=dev
```

Do not load production environment/secrets while installing dependencies. Only
the server's locked production dependencies are installed, plus the hosted
extension's own lockfile when the release includes it; sealing verifies each
installed tree against its lockfile. The tested frontend is never recompiled. Old hashed assets are copied only after their hashes match
the prior release inventory. A same-name/different-content collision fails.
Unversioned files, including the old HTML index, are never carried forward.
The new stage writes `client/dist/index.html` last. Retained assets are recorded
in `stage-receipt.json`; no automatic pruning of old assets/releases is added.
Failed stages remain isolated for diagnosis and require separate scoped cleanup.

## Seal, promote and verify

Root independently re-verifies the original trusted artifact and checkout.
Git inspection drops to the checkout owner, so repository helpers never acquire
root privileges and no global `safe.directory` exception is needed. It then checks the installed stage for source drift, unexpected files and escaping
dependency symlinks. Sealing sets files to 0444 (0555 for executables), directories
to 0555 and ownership to root before relocating the stage to the root-owned
final-release parent. Runtime identities cannot edit source or dependencies.

```bash
sudo python3 deploy/release.py seal --release "$RELEASE_STAGE" \
  --archive "$RELEASE_ARCHIVE" --sha256 "$RELEASE_CHECKSUM" \
  --commit "$RELEASE_SHA" --checkout "$RELEASE_CHECKOUT" \
  --destination "$RELEASE_FINAL" --apply
sudo python3 deploy/release.py activate --release "$RELEASE_FINAL" \
  --current /opt/canquery/current --expected-current "$RELEASE_PREVIOUS"
```

### Optional chart acceleration

The API uses the existing chart implementation by default. Before enabling
the helper, check the sealed binary under the API identity with
`"$RELEASE_FINAL/server/native/bin/canquery-charts" --version` on the target
host. Expect `canquery-charts 1`. Confirm local PostgreSQL access and budget for
one additional read-only connection and a helper with a 384 MiB address-space
limit per API process. Verify chart parity, latency and memory with concurrent
visitors and background refreshes in a representative test environment.

For an approved activation, set `CHART_NATIVE_ENABLED=true` only in the API
environment and restart the API. Check native usage, fallbacks, timeouts and
memory alongside readiness. To disable it, remove the flag or set it to
`false` and restart the API. This switch requires no migration or worker
restart. Use the service version checks below before and after the change.
Both engines share the same chart keys and prepared summaries. An API
restart clears in-memory entries but can restore matching persisted summaries.
If a fix changes chart results, update the engine or summary version in the
reviewed source so affected entries are recomputed. See the
[native chart guide](../server/native/charts/README.md) for limits and counters.

## Independent service versions

Each root-owned link points **directly** to an absolute directory named
`/opt/canquery/releases/<full-commit>`. The service enters its link's `server`
directory. Only the API and scheduled owner jobs follow `current`.

| Process | Link under `/opt/canquery` | Template | Startup argument |
| --- | --- | --- | --- |
| API | `current` | `canquery-api.service` | `api` |
| Ingest | `ingest-current` | `canquery-worker.service` | `ingest` |
| Map | `map-current` | `canquery-map-worker.service` | `map` |

### First installation or conversion

1. On an existing host record each unit's `MainPID`, effective command and
   `WorkingDirectory`, then read `/proc/<pid>/cwd` and the release manifest
   and stage receipt one directory above it. Check the commit, receipt hash
   and clean sealed release against the deployment evidence. Check the PID
   again. Stop on an unexplained discrepancy. An old environment label can
   lag an automatic restart. Use the verified **running directory** for each
   worker's first pin. Preserve the current API link and all rollback targets.
   On a fresh host use the approved sealed release for each service.
2. Back up existing units, drop-ins and launcher before changing them. Install
   the reviewed helper from the sealed release as root in a root-controlled
   directory. It needs Python 3 and `/usr/bin/node`. It checks the link, the
   working directory, ownership and modes, manifest, receipt and entrypoint,
   sets `CANQUERY_RELEASE` to the full commit and replaces itself with Node.
   Remove obsolete label overrides during the reviewed conversion. Keep each
   root-private `EnvironmentFile` and the separate runtime identities.

   ```bash
   sudo install -d -o root -g root -m 0755 /usr/local/lib/canquery
   sudo install -o root -g root -m 0755 "$RELEASE_FINAL/deploy/runtime-release.py" \
     /usr/local/lib/canquery/runtime-release.py
   ```

3. For each **absent** link run the activation preview below, using that
   service's verified release and `--expected-current none`. Repeat with
   `--apply` after review. An existing worker link must pass the ordinary
   predecessor check. Do not chain a worker link through `current`.
4. Adapt the three templates under their installed names. Preserve hardening,
   grants, resource limits, firewall ordering, shutdown grace and local paths.
   Check effective drop-ins, run `systemd-analyze verify` on the units and
   `systemctl daemon-reload`. Coordinate drains, any admission barrier and
   migrations as in [deployment](DEPLOY.md). Start or restart each converted
   service once. Do not start a second worker. Run the three-service check
   below before proceeding with a separate release. Include the helper, units
   and each pinned manifest in [recovery coverage](backup-recovery.md).

### Every promotion and rollback

Run this check as root **before changing any link and again after the affected
services are ready**. Supply the three full commits from the approved before
or after record, including those of unchanged services. Select the installed
unit prefix (`canquery` or historical `opencanada`). The check fails on a
pending daemon reload, launcher override, one-shot worker, different working
directory, manifest or process label, or a service change during inspection.
It emits only commits and PIDs. Do not log environment files or process environments.

```bash
sudo /usr/bin/python3 -I /usr/local/lib/canquery/runtime-release.py verify \
  --unit-prefix "$UNIT_PREFIX" --api "$API_SHA" --ingest "$INGEST_SHA" --map "$MAP_SHA"
```

For each changed service, set `LINK` to its absolute link path from the table,
`TARGET` to its verified sealed release and `PREVIOUS` to its own absolute
predecessor. Keep one operator in charge of the entire transition.

```bash
sudo python3 -I "$RELEASE_FINAL/deploy/release.py" activate --release "$TARGET" \
  --current "$LINK" --expected-current "$PREVIOUS"
```

Repeat with `--apply` only at the authorized transition. The helper checks the
predecessor again under a directory lock, then atomically replaces that link.
Only changed processes restart. Verify the approved set, readiness, queue
health, file ownership, frontend assets, CSP and representative workflows.
If the check fails, pause further promotions. For an approved compatible
rollback, reverse the target and predecessor **per changed link**, repeating
both checks. If a partial transition leaves a stopped service, first reconcile
every link and surviving PID against the transition record. Confirm the
complete set after recovery. Never roll a worker back to an incompatible
queue implementation. Keep forward migrations, ledgers, schedules, backup
references and the release directories of all live and rollback processes.

## Operations releases

Install the verified `operations/backup-upload.cjs` in a separate root-owned,
read-only `/opt/canquery-operations/releases/<commit>` with the matching tracked
backup runner and host backup script. Use only that bundled uploader for root
backup jobs: it contains the locked AWS dependencies and must not resolve
application-owned `node_modules`. Root operations configuration and credentials
stay outside both application and operations releases. Updating the operations
service/cron target is an independent explicit promotion with its own smoke
check; switching the API release does not silently switch root jobs.

A code recovery repeats the same verified artifact procedure against a reviewed
compatible commit, retaining current migrations, configuration, billing and
preparation history. A prior release is not automatically compatible with newer
data. This tooling does not restore databases, drop snapshots, clear failures,
change capacity floors or cancel subscriptions.
