# Runtime database privileges

Migration 036 adds three narrowly scoped `SECURITY DEFINER` lock helpers. It
changes no row contents or login credentials. It must precede the compatible API
and ingest code. The helpers have a fixed trusted search path, qualified table
references, no caller SQL, and no PUBLIC execution privilege. Keep their owner as
the deployment identity. Never grant that identity to a runtime role.

`runtime-roles.sql` is an explicit administrator operation for PostgreSQL 16, not
an application migration or startup action. Apply only to the verified application
database, after current recovery backups and a reviewed privilege/ownership
inventory. Freeze preparation admission and stop the existing workers/API before
cutover. Do not start another worker. The script refuses unexpected store table
names/owners, runtime memberships, database identity or helper ownership.

```sh
psql --no-psqlrc --set=ON_ERROR_STOP=1 \
  --set=app_database=REVIEWED_DATABASE --set=deploy_role=REVIEWED_DEPLOY_OWNER \
  --file=deploy/database/runtime-roles.sql REVIEWED_DATABASE
```

An installed hosted extension ships the grants for its own schemas in
`server/enterprise/database/runtime-roles.sql`. Apply it immediately after this
script, in the same reviewed window, with the same `app_database` value. This
script leaves those schemas' grants unchanged.

Use a PostgreSQL administrative connection, with secrets supplied privately. The
script creates three LOGIN roles without passwords and one NOLOGIN owner. Set
separate private SCRAM credentials or matching local peer mappings during the
reviewed service cutover; install each connection string only into that runtime's
private environment. Do not put passwords into this SQL, shell arguments, logs,
Git, or migration history. Verify dedicated role names have no uses/grants in
other databases before applying this cluster-level change.

| Identity | Responsibility |
| --- | --- |
| Deployment owner | Migrations, catalogue/source schedules, backup administration and inspected repairs. Owns catalogue, auth/commercial objects and lock helpers. |
| `canquery_api` | Catalogue/map/snapshot reads, queue admission, activity/popularity and necessary authentication/account/meter/billing writes. Of the Search Console data it reads only `search_console_page_dates` (migration 046: the date and page of each page Google showed), for the noindex sitemap. It reads `resource_row_samples` (migration 048), the first rows a resource page shows crawlers, which the deployment owner's `sample-resource-rows` job writes. It reads the LMIA history (migration 050: `lmia_files`, `lmia_positive_rows` and the `lmia_employers` view) for the `/lmia` pages, which the deployment owner's `build-lmia-history` job writes and refreshes. It reads the OAS benefit amounts (migration 054: `oas_files`, `oas_rows` and the `oas_periods` view), which the deployment owner's `load-oas-amounts` job writes. No schema DDL, catalogue writes or snapshot modification. |
| `canquery_ingest` | Queue/attempt state, snapshot construction/publication/retirement and bounded original-debit settlement. No authentication, key, SMTP or Stripe rows. |
| `canquery_map` | Map queue and map metadata/features, with temporary geometry staging. No financial/auth rows or store snapshots. |
| `canquery_store_owner` | NOLOGIN owner of generated snapshots and owned sequences. Only ingest/deployment inherit it. Does not own catalogue or commercial objects. |

Set `CANQUERY_STORE_OWNER_ROLE=canquery_store_owner` for the ingest worker and any
explicit administrative process which builds a snapshot. The loader transfers
ownership immediately after creating the table, within its transaction. The
script transfers existing generated tables and their owned sequences, preserving
API SELECT grants. Default SELECT privileges are configured for each actual
creator (deployment, ingest and store owner); inherited role defaults alone do
not cover objects created as another role. Re-run reviewed grants after adding a
new persistent table or changing a runtime's responsibility. New auth/commercial
objects receive no automatic blanket runtime grants.

The public schema remains usable for PostGIS functions/types, but is not writable
by runtime roles or PUBLIC. PostgreSQL system catalogue visibility and ordinary
built-in functions are not a secret-storage boundary. The ingest role retains
substantial DDL authority within `store`; the API necessarily retains account,
billing and auth DML. These are scoped service privileges, not a row-level
multi-tenant isolation system.

Before reopening service, run the disposable role integration suite and actual
role canaries for account access, anonymous/keyed catalogue reads, a bounded
preparation/refund, local read/export, map claim/publication and retirement. Denial
checks must establish that runtime identities cannot change catalogue/pins,
assume the deployment role, modify API-read-only snapshots, or read other service
secrets. `integration/runtimeRoles.test.cjs` (and the extension's own role suite)
provisions and exercises these grants only when all three disposable database
gates match; never point it at a useful preview or production database.

A recovery bundle must include role definitions, memberships, object/default
ACLs and independently recoverable private runtime configuration. Restore roles
before database objects. Do not roll back by granting deployment ownership to a
runtime identity or replacing current financial data. Compatible code can use the
helpers and split roles; keep migration 036 during a forward correction.

## Map scheduling and prepared summaries

Apply migrations 057 and 058 as the deployment owner, in order, before
the new worker, API or observer reads these objects. On an existing split-role
host with the standard logins, the incremental grants are the following.
Use the verified application database as the object owner with
`ON_ERROR_STOP=1`. A fresh installation still needs the full role script.

```sql
BEGIN;
SET LOCAL lock_timeout = '3s';
GRANT SELECT ON public.map_job_schedule TO canquery_api, canquery_map;
GRANT SELECT, INSERT, UPDATE ON public.map_source_cooldowns TO canquery_map;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.prepared_summary_cache TO canquery_api;
COMMIT;
```

The observer reads the schedule through the deployment identity. Ingest
does not need these objects. Keep write access to the pin list and catalogue
with the deployment identity. The API may update derived summaries only,
and the map worker cannot read those summaries or the prepared tables.

The cache holds at most 500 entries, each up to 65,536 bytes of JSON text
before database storage overhead. Removing a pin or prepared pointer removes
its cache entry. Replacing a pointer or correcting columns changes the
revision. A successful read checks the revision, timestamp, summary and
engine versions, automatic sum setting and sample policy. Increment the
corresponding version when changing the calculation. Cache failures leave
the normal in-memory reader available. The reader does not renew a table,
record a visit or trigger preparation.
