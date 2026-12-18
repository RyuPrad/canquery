# Contributing to CanQuery

Thanks for your interest! CanQuery is an independent open-source project that puts
one consistent query API and website over Canada's open data portals. Contributions -
bug reports, fixes, features, docs - are welcome.

## Getting set up

See **[Run it locally](README.md#run-it-locally)** in the README for the full
walkthrough. The short version (Node 22, PostgreSQL 16 with PostGIS):

```bash
# server
cd server && cp .env.example .env   # fill in CANQUERY_DATABASE_URL
npm ci && npm run migrate
node scripts/catalog-sync.js --limit 200   # small, polite real harvest
npm run dev                                 # API on :3100

# client (separate terminal)
cd client && npm ci && npm run dev     # Vite on :5173, proxies /api → :3100
```

## Before you open a PR

Run the source checks from the repository root:

```bash
npm --prefix server run verify
```

- The server test suite **mocks the database**, so it runs without Postgres.
- `verify` identifies its source-only scope: guide/operational guards, lint,
  scoped client types/formatting, unit/component tests and the frontend build.
  It does not claim database, native analytics, browser or production acceptance.
- Use PostgreSQL 16/PostGIS 3.5 and set `CANQUERY_DATABASE_URL`,
  `SPATIAL_TEST_DATABASE_URL` and `COMMERCIAL_TEST_DATABASE_URL` to the same
  **disposable** database. Then `npm --prefix server run verify:integration`
  applies migrations and runs the database suites. Missing or mismatched gates
  fail the verifier. Fixtures must never target production.
  `verify:release` combines source and database checks. CI also runs a dedicated
  native chart job. Browser and native analytics acceptance remain separate.
- The hosted canquery.com service adds its own code through the extension hooks
  in `server/extensions/index.js` and `client/src/extensions.js`. Changes here
  must work without it: CI's community job lints, tests, builds and starts the
  core on its own. Keep hosted-only behaviour behind those hooks.
- Boundary modules use JSDoc with `client/tsconfig.boundaries.json`; run
  `npm --prefix client run typecheck`. Extend this explicit scope as contracts
  stabilize. `format:check` and `format:boundaries` apply only to the listed
  resource/client boundary files. Keep mechanical formatting separate from
  behavior changes, and preserve the existing style elsewhere.
- Add or update tests for any behavior you change. Conventions to follow:
  - Server: `catchAsync` + `AppError`; thin controllers, logic in services, SQL in
    `db/*Queries.js`; **parameterized SQL only** (values as `$N`, identifiers
    validated against a known list - never string-interpolate user input).
  - Client: keep user-facing strings in `client/src/i18n.jsx` (EN + FR).

### Optional native charts

The default application and community tests run without Rust. To work on
native chart acceleration, use Linux x86-64, Rust 1.100.1 and the three matching
disposable database URLs above. The database needs a `store` schema and a
loopback connection. From the repository root, build and test the helper.

```bash
cargo fmt --manifest-path server/native/charts/Cargo.toml --check
bash scripts/build-charts.sh
cargo test --release --locked --manifest-path server/native/charts/Cargo.toml
CHART_NATIVE_ENABLED=true CHART_NATIVE_TEST_REQUIRED=true \
  node --test server/integration/nativeCharts.test.cjs
```

The build prints the executable's SHA-256. Commit the Rust sources and
`Cargo.lock`. Keep the generated executable and Cargo build directory out of
Git. The native CI job requires the helper to run against PostgreSQL even
when the application default is off. See the [native chart guide](server/native/charts/README.md)
for routing rules, parity tests and fallback behaviour.

## Pull requests

- Branch off `main`, keep PRs focused, and describe what changed and why.
- Make sure lint, tests, and the client build pass locally.
- By contributing you agree your contributions are licensed under the project's
  [MIT License](LICENSE).

CI pins Node 22.22.1, Rust 1.100.1 and official action commits. Once the
server, client, native chart and database jobs pass, the release job packages
the exact checked commit, tested frontend, tested chart helper and bundled
backup uploader as `canquery-<commit>`. Its tarball contains a
`release-manifest.json` with source identity, runtime, migrations and per-file
SHA-256 hashes. Ignored configuration and dependency trees stay outside the archive.
Install locked production server dependencies in isolated release staging.
Promote the tested frontend and executable without rebuilding them, and verify the
manifest before promotion. The release artifact has 30-day transport retention.
Operational release and backup retention are separate. A passing artifact does not authorize
deployment or establish compatibility with a newer database/configuration.

## SEO research reviews

Run this review whenever a new Google Trends export is available. The result is
a research shortlist; content changes remain a separate implementation task.

1. Read the export and record its region, period, query labels, relative interest
   and growth. Mark missing seed terms, categories and other settings as unknown.
   Trends interest is relative, not monthly search volume; proposed related
   keywords remain hypotheses until research supports them.
2. Read finalized Search Console results for the exact verified property. Use
   explicit, complete 28-day periods. Report homepage impressions separately
   from site totals, and Canadian results separately from worldwide results.
   Keep page totals, reported queries and query-page metrics separate: privacy
   omissions mean reported queries do not reconstruct page or property totals.
3. Match useful search tasks to admitted datasets and official publisher
   evidence. Verify coverage, canonical links and actual download, table, map or
   API capabilities. Consider the general public, data seekers and developers;
   qualify preparation and download limits rather than promising universal access.
4. Return at most five ranked opportunities and identify the three strongest
   next actions. Include the audience, English/French target queries, supporting
   evidence, destination page, proposed improvement, effort and uncertainty.
   Prioritize relevant intent, verified data support, existing visibility and
   lasting usefulness; use Trends interest and growth as supporting evidence.

For a homepage change, capture a separate private baseline before release and
measure homepage-only impressions as the primary outcome. Use the existing
search-intent classifier for reported brand, semantic and diagnostic queries;
report their populations separately. Compare complete 28-day windows starting
on the first full Search Console calendar day after deployment, and annotate
other releases and seasonality. Keep existing frozen cohorts unchanged. Store
exports, Search Console snapshots and release evidence outside the public
repository; do not commit private query data, account identifiers or credentials.

## Reporting bugs / requesting features

Use the GitHub issue templates. For anything security-related, please follow
[SECURITY.md](SECURITY.md) instead of opening a public issue.

## A note on the data

CanQuery indexes multiple government source portals. Every adapter must preserve
the publisher, upstream landing page, and verified licence; never apply one
publisher's default licence to another publisher. Problems with an **underlying
dataset** belong with its source organization - CanQuery only makes supported
resources easier to discover, map, and query.
