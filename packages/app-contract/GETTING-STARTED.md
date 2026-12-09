# @88mphserver/app-contract — Getting Started (for app authors and their agents)

Documents package **v0.1.1** (hosting-manifest contract **v0.1.0**). The
validator is pure, offline, dependency-free, and deterministic.

## What this is

88mph hosts independently-architected apps **by contract**: your app declares
its shape in a `hosting.json` manifest at the repo root; the platform
validates it. This package is THE single authority for that contract — the
schema plus the validator — consumed identically by apps, customers, and the
88mph platform.

**Authoring a manifest has zero runtime effect on your app.** Nothing
installs, nothing deploys, nothing changes in your infrastructure. You can
write and validate one today, before any engagement, at zero risk. That is
the point: when hosting starts, your onboarding is a validation instead of a
project.

## Install

```bash
npm install @88mphserver/app-contract
```

One-off usage without installing:

```bash
npx @88mphserver/app-contract validate
```

## The five-minute path

```bash
# 1. Scaffold a starter manifest (already passes L1; every value is TODO-marked)
npx app-contract generate           # writes ./hosting.json; --force to overwrite

# 2. Edit it: replace every TODO with real values (grep TODO),
#    delete optional sections that don't apply

# 3. Validate
npx app-contract validate           # or: validate path/to/hosting.json
```

Expected output when valid:

```
hosting-manifest L1 validation (app-contract 0.1.1)
  manifest:        hosting.json
  manifestVersion: 0.1.0
  input sha256:    <64 hex chars>
  output hash:     <64 hex chars>
PASS — manifest is schema-valid against hosting-manifest v0.1.0 (L1; platform-validated begins at L3)
```

Exit codes: `0` valid · `1` invalid (each error names its exact path, a typed
code, and a fix-oriented message) · `2` usage/IO error. `--format json` emits
the machine-readable report — that JSON is what you share back (below).

## The manifest, field by field

Required: `manifestVersion` (`"0.1.0"`), `kind` (`node-http` | `python-http`),
`runtime` (`{language, version}`), `build` (`{install, build?}`), `services`
(≥1), `database`.

Optional: `identity`, `assets`, `env`, `$schema` (identifier URI only — never
fetched).

**Service kinds** (`services[]`, discriminated by `kind`):

| Kind | Fields | Meaning |
| --- | --- | --- |
| `http` | `name, start, port, health{liveness, readiness?}, shutdown{signal, timeout}` | Long-lived server. `start` is never defaulted. Health probes are service-local paths. `shutdown.timeout` is an ISO 8601 duration (e.g. `PT30S`). |
| `worker` | `name, start, consumes[{queue, delivery}]` | Long-running consumer. Every queue named exactly as bound; `delivery` declares the contract you are built for (`at-least-once`). |
| `scheduled` | `name, command, interval` | Invoked by the platform once per interval; starts, runs, exits. `interval` is ISO 8601 (`PT1M`, `P1D`). |

**Database**: `engine: "postgres-16"` and `installation[]` — an **ordered**
sequence of `{step, command}` stages; array order is execution order. Stage
role provisioning first if you have it; the platform never assumes a flat
single-user migration run.

**Identity**: `provider: "retained-by-application"` (the only v0.1.0 value —
your IdP stays yours; a platform adapter is an evaluated alternative, never a
default swap), `protocol: "oidc" | "bearer"`.

**Assets**: `static.storage` (served objects) and `content.storage` (e.g.
database-backed downloadable data) are SEPARATE declarations — your
app-owned PG-backed content is never over-claimed as object storage.

**Env**: `required[]` (non-secret config names) and `secrets[]` — name-only
declarations `{name, consumer: [service names], required, description?}`.

## The laws (enforced, not aspirational)

1. **Strict unknown-field rejection.** Anything the schema doesn't know is
   rejected and named in the error. Extensions are deliberate
   `manifestVersion` bumps, never silent tolerance.
2. **Name-only secrets.** A manifest carrying a secret VALUE — any value-like
   field — fails validation with `secret_value_in_manifest`. The manifest must
   be as safe to commit as a README. Values are collected at onboarding into
   your own secret store; the audit trail is name-only receipts.
3. **No defaulted secrets, no defaulted commands.** Optional fields are
   absent-or-explicit. Nothing is invented on your behalf.
4. **Tenancy supplements, never replaces.** Platform-level tenancy never
   replaces app-enforced RLS/roles; role/policy enforcement is preserved
   through platform connection arrangements (verified in L3 replay).

## Validation tiers (exact status, no over-claiming)

| Tier | What | Status |
| --- | --- | --- |
| **L1** (this package) | Schema validation. Pure, offline, deterministic: manifest + validator version = verdict. | Available now (v0.1.1) |
| **L2** | Static checks: lockfile consistency, start commands exist in build output, cross-refs (secret consumers name declared services; queues declared), Lambda-shim lint. | Planned, 0.2.x |
| **L3** | Executing proofs: clean-container build, no-secrets predictable-failure boot, installation replay on throwaway Postgres 16, probe verification. | The onboarding lane |

**"Platform-validated" begins at L3.** A passing L1 report means your manifest
is well-formed — nothing more, nothing less.

## Sharing results back (the receipt protocol)

Share the **JSON report**, not your code:

```bash
npx app-contract validate --format json
```

```json
{
  "validatorVersion": "0.1.1",
  "manifestVersion": "0.1.0",
  "valid": true,
  "errorCount": 0,
  "errors": [],
  "inputSha256": "…",
  "outputHash": "…"
}
```

`inputSha256`/`outputHash` are taken over the **canonical JSON** of the
manifest (key order and whitespace don't matter) and are bound to the
validator version — so a report is a verifiable, reproducible fingerprint.
88mph re-validates at onboarding and a mismatch immediately surfaces what
changed. If validation fails, the report's `errors[]` (typed `code` + exact
`path` + message) is the shared debugging surface.

## Notes for MapMyApp specifically

Your 2026-10-09 answers map onto the contract directly:

| Your answer | Manifest home |
| --- | --- |
| Fastify `/health` + DB-aware `/ready`, long-running entry with shutdown | one `http` service: `health.liveness:"/health"`, `health.readiness:"/ready"`, `shutdown:{signal:"SIGTERM", timeout:…}`, `start` = your long-running entry |
| Custom TS migration runner; ordered SQL; staged role provisioning | `database.installation[]` ordered steps — roles stage first, then migrations; each `{step, command}` |
| RLS + restricted DB roles via migrations | stays yours in migrations; platform supplements per law 4 (L3-verified) |
| Main SQS queue + DLQ; at-least-once with app-side coordination | `worker` service, `consumes:[{queue:"…", delivery:"at-least-once"}]` |
| Scheduled publisher (~1/min) + reconciler (~5/min) | two `scheduled` services: `interval:"PT1M"` and `"PT5M"`, `command` each |
| Cognito retained as baseline | `identity:{provider:"retained-by-application", protocol:"oidc"}` |
| S3/CloudFront static + PG-backed downloadable content as DISTINCT | `assets.static:{storage:"s3-compatible"}` + `assets.content:{storage:"database"}` |
| Current Lambda/APIGW deployment shape | declare the container-shaped truth (your long-running server composition); the Lambda-shim question is exactly what L2's lint and L3's proofs probe |

## Versioning promises

- Published versions are **immutable** (registry unpublish is disabled). Pin
  exact versions (`@0.1.1`).
- 0.x: the schema shape may change; 1.0.0 lands when onboarding starts from
  this contract. Deprecations ship as a minor with a warning and a removal
  target; removals follow after at least one warning cycle.
- Machine-readable schema (JSON Schema draft-07, `additionalProperties:false`
  everywhere) ships inside the package: `schema/hosting-manifest.v0.1.0.json`,
  also importable as `@88mphserver/app-contract/schema`.

## Boundaries

Nothing in this package deploys anything, spends anything, or grants access.
Authoring and validating a manifest commits you to nothing — it just makes
your eventual onboarding a validation instead of a project.
