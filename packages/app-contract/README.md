# @88mphserver/app-contract

THE single authority for the 88mph hosting contract (`v0.2.0`): the
**hosting-manifest schema** plus the **strict L1 + cross-field validator** —
pure, offline, deterministic, and zero runtime dependencies. Apps self-validate
with it, the 88mph platform consumes it as a dependency (never file-copied),
and customers or AI agents draft manifests against it.

Base44-style apps are reproduced by the platform; **normal apps are hosted by
contract**: the app declares its shape in `hosting.json`, and the platform
validates and proves it.

## Install

```bash
npm install @88mphserver/app-contract
```

## CLI

```bash
npx @88mphserver/app-contract validate [path] [--format text|json]
npx @88mphserver/app-contract generate [path] [--force]
npx @88mphserver/app-contract version
```

Default path is `./hosting.json` for both `validate` and `generate`.

**`generate`** writes a clean, valid `v0.2.0` starter manifest that passes L1
as written (no `TODO:` sentinels). It refuses to overwrite an existing file
unless `--force` is passed. For automatic static discovery from an existing
repository or `.zip` archive, use [`@88mphserver/kit`](https://www.npmjs.com/package/@88mphserver/kit)
(`npx @88mphserver/kit discover . --write`).

| Exit code | Meaning |
| --- | --- |
| 0 | success (manifest valid, template written, or version printed) |
| 1 | manifest is invalid (schema errors, cross-field contract violations, unparseable JSON) |
| 2 | usage or IO error (bad arguments, missing/unreadable file, existing file without `--force`) |

The validator performs **zero network calls, zero builds, zero installs**. Same
manifest + same validator version = byte-identical report, including
`outputHash` (SHA-256 over the canonical report). `inputSha256` is taken over
the *canonical JSON* of the parsed manifest, so formatting and key order do not
change the verdict or the hashes.

`--format json` emits exactly the API report:

```json
{
  "validatorVersion": "0.2.1",
  "manifestVersion": "0.2.0",
  "valid": true,
  "errorCount": 0,
  "errors": [],
  "inputSha256": "…",
  "outputHash": "…"
}
```

## API

```ts
import { validateManifestInput } from "@88mphserver/app-contract";

const report = validateManifestInput(parsedManifest);
if (!report.valid) {
  for (const error of report.errors) {
    console.log(`${error.path}: ${error.code} — ${error.message}`);
  }
}
```

The machine-readable JSON Schema (draft-07) ships with the package:

```ts
import schema from "@88mphserver/app-contract/schema" with { type: "json" };
```

`$schema` in a manifest is an **identifier only** — the validator is offline
and never fetches it.

## The contract, v0.2.0

A `hosting.json` at the repo root declares:

| Field | Required | Notes |
| --- | --- | --- |
| `manifestVersion` | ✔ | `"0.2.0"` |
| `build` | ✔ | `{ strategy: "commands", runtime: { language, version }, install, build? }` or `{ strategy: "dockerfile", dockerfile, context? }` |
| `services` | ✔ | ≥1 service (`http`, `worker`, or `scheduled`) |
| `database` | – | `{ engine, version, targets: [{ name, envVar, consumers, migrations[] }] }` |
| `identity` | – | `{ mode: "app-managed"\|"retained-by-application"\|"platform", mechanisms[] }` |
| `env` | – | `{ vars: [{ name, kind: "config"\|"secret", phases[], consumers[], required, description? }] }` |
| `storage` | – | Object/static/content storage declarations |
| `telemetry` | – | Logging, metrics, and tracing declarations |
| `verification` | – | L3 smoke/probe verification expectations |
| `deployment` | – | Optional container grouping, sizing, scaling, and DB placement |
| `metadata` | – | Optional `{ appName?, provenance? }` |
| `$schema` | – | Identifier URI only; never fetched |

Service kinds (`services[]`):

- **http** — `{ name, kind: "http", start, port, health: { liveness, readiness? }, shutdown: { signal, timeout } }`. Long-lived server; explicit start command, port, probes, graceful-shutdown contract.
- **worker** — `{ name, kind: "worker", start, consumes: [{ queue, delivery }] }`. Long-running consumer; every queue named, delivery contract declared (`at-least-once`).
- **scheduled** — `{ name, kind: "scheduled", command, interval }`. Platform-invoked per tick; interval is an ISO 8601 duration (`PT5M`, `P1D`).

### The laws

1. **Strict unknown-field rejection.** Unknown fields are rejected and named
   in the error. Extensions are deliberate `manifestVersion` bumps, never
   silent tolerance.
2. **Name-only secrets.** `env.vars` entries with `kind: "secret"` declare
   metadata only. A manifest carrying a secret **value** (any value-like field)
   fails validation with `secret_value_in_manifest`. The manifest must be safe
   to commit; values are collected at onboarding into the customer's own secret
   store.
3. **Cross-field integrity.** Secret/config `consumers` and database target
   `consumers` must reference declared services; database `envVar`s must be
   declared in `env.vars`.
4. **No defaulted secrets, no defaulted commands.** Optional fields are
   absent-or-explicit; the platform never invents a command or a secret.
5. **Tenancy supplements, never replaces.** Platform-level tenancy supplements
   app-enforced RLS/roles; it never replaces them.

### Validation tiers

| Tier | What | Status |
| --- | --- | --- |
| **L1** | Schema + cross-field validation (this package): pure, offline, deterministic | **shipped (`v0.2.0` contract)** |
| **L2** | Static repo inspection & auto-discovery ([`@88mphserver/kit`](https://www.npmjs.com/package/@88mphserver/kit)) | **shipped (`0.2.x`)** |
| **L3** | Executing proofs: clean-container build, no-secrets predictable-failure boot, migration replay, probe verification | the onboarding lane |

**"Platform-validated" begins at L3.** L1 = contract-valid only: a passing L1
report proves the manifest is well-formed and internally consistent, not that
the app boots.

### Versioning

- `0.2.x` — `hosting-manifest` contract `0.2.0`; patch bumps (`0.2.1`, etc.)
  ship validator/doc fixes without changing the `0.2.0` schema contract.
- Published versions are **immutable** (registry unpublish is disabled).
  Never republish a version; publish once, correctly.
- `1.0.0` lands when GA onboarding locks the contract schema.

## Example (`hosting.json`, v0.2.0)

```json
{
  "$schema": "https://88mphserver.dev/app-contract/schemas/hosting-manifest-0.2.0.json",
  "manifestVersion": "0.2.0",
  "build": {
    "strategy": "commands",
    "runtime": {
      "language": "node",
      "version": "22"
    },
    "install": "npm ci",
    "build": "npm run build"
  },
  "services": [
    {
      "name": "web",
      "kind": "http",
      "start": "npm run start",
      "port": 3000,
      "health": {
        "liveness": "/healthz",
        "readiness": "/readyz"
      },
      "shutdown": {
        "signal": "SIGTERM",
        "timeout": "PT30S"
      }
    }
  ],
  "database": {
    "engine": "postgres",
    "version": "16",
    "targets": [
      {
        "name": "main",
        "envVar": "DATABASE_URL",
        "consumers": ["web"],
        "migrations": [
          {
            "step": "apply database migrations",
            "command": "npm run db:migrate"
          }
        ]
      }
    ]
  },
  "identity": {
    "mode": "app-managed",
    "mechanisms": ["session-cookie"]
  },
  "env": {
    "vars": [
      {
        "name": "APP_URL",
        "kind": "config",
        "phases": ["runtime"],
        "consumers": ["web"],
        "required": true,
        "description": "Public base URL for the application."
      },
      {
        "name": "DATABASE_URL",
        "kind": "secret",
        "phases": ["install", "runtime"],
        "consumers": ["web"],
        "required": true,
        "description": "PostgreSQL connection string for the primary database."
      },
      {
        "name": "SESSION_SECRET",
        "kind": "secret",
        "phases": ["runtime"],
        "consumers": ["web"],
        "required": true,
        "description": "Secret key for signing application sessions."
      }
    ]
  }
}
```

## License

MIT — 88 North Technologies LLC (dba 88mphServer)
