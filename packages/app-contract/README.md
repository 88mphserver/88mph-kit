# @88mphserver/app-contract

THE single authority for the 88mph normal-app hosting contract: the
**hosting-manifest schema** plus the **L1 validator** — pure, offline,
deterministic. Apps self-validate with it, the 88mph platform consumes it as a
dependency (never file-copied), and customers draft manifests against it.

Base44-style apps are reproduced by the platform; **normal apps are hosted by
contract**: the app declares its shape in `hosting.json`, the platform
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

**`generate`** writes a starter manifest that already passes L1, with every
app-specific value marked `TODO` (commands, queue names, secret name). It
refuses to overwrite an existing file unless `--force` is passed, and prints
next steps. The TODOs passing L1 is intentional: L1 checks shape, never truth
("platform-validated" begins at L3) — the TODOs exist so nothing accidentally
ships as a real declaration.

| Exit code | Meaning |
| --- | --- |
| 0 | success (manifest valid, template written, or version printed) |
| 1 | manifest is invalid (schema errors, contract violations, unparseable JSON) |
| 2 | usage or IO error (bad arguments, missing/unreadable file, existing file without `--force`) |

The validator performs **zero network calls, zero builds, zero installs**. Same
manifest + same validator version = byte-identical report, including
`outputHash` (SHA-256 over the canonical report). `inputSha256` is taken over
the *canonical JSON* of the parsed manifest, so formatting and key order do not
change the verdict or the hashes.

`--format json` emits exactly the API report:

```json
{
  "validatorVersion": "0.1.0",
  "manifestVersion": "0.1.0",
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
import schemaUrl from "@88mphserver/app-contract/schema"; // the document path
```

`$schema` in a manifest is an **identifier only** — the validator is offline
and never fetches it.

## The contract, v0.1.0

A `hosting.json` at the repo root declares:

| Field | Required | Notes |
| --- | --- | --- |
| `manifestVersion` | ✔ | `"0.1.0"` |
| `kind` | ✔ | `"node-http"` or `"python-http"`; new shapes are version bumps |
| `runtime` | ✔ | `{ language: "node"\|"python", version }` |
| `build` | ✔ | `{ install, build? }` — commands are **never defaulted** |
| `services` | ✔ | ≥1 service; kinds below |
| `database` | ✔ | `engine: "postgres-16"` + `installation[]` |
| `identity` | – | `{ provider: "retained-by-application", protocol: "oidc"\|"bearer" }` |
| `assets` | – | `static.storage` and `content.storage` are SEPARATE declarations |
| `env` | – | `required[]` names + `secrets[]` name-only declarations |
| `$schema` | – | identifier URI; never fetched |

Service kinds:

- **http** — `{ name, kind: "http", start, port, health: { liveness, readiness? }, shutdown: { signal, timeout } }`. Long-lived server; explicit start command, port, probes, graceful-shutdown contract.
- **worker** — `{ name, kind: "worker", start, consumes: [{ queue, delivery }] }`. Long-running consumer; every queue named, delivery contract declared (`at-least-once`).
- **scheduled** — `{ name, kind: "scheduled", command, interval }`. Platform-invoked per tick; interval is an ISO 8601 duration (`PT5M`, `P1D`).

`database.installation` is an **ordered sequence of staged steps**
(`{ step, command }`) — array order is execution order. Stage role provisioning
first; the platform never assumes a flat single-user migration run.

### The laws

1. **Strict unknown-field rejection.** Unknown fields are rejected and named
   in the error. Extensions are deliberate `manifestVersion` bumps, never
   silent tolerance.
2. **Name-only secrets.** `env.secrets` entries are
   `{ name, consumer: [service names], required, description? }` — shape only.
   A manifest carrying a secret **value** (any value-like field) fails
   validation with `secret_value_in_manifest`. The manifest must be as safe to
   commit as a README; values are collected at onboarding into the customer's
   own secret store.
3. **No defaulted secrets, no defaulted commands.** Optional fields are
   absent-or-explicit; the platform never invents a command or a secret.
4. **Identity is retained by the application.** The app keeps its own IdP
   (e.g. Cognito). A platform identity adapter is an evaluated alternative,
   never a default swap.
5. **Tenancy supplements, never replaces.** Platform-level tenancy supplements
   app-enforced RLS/roles; it never replaces them. Role/policy enforcement is
   preserved through platform connection arrangements and verified in L3
   replay.

### Validation tiers

| Tier | What | Status |
| --- | --- | --- |
| **L1** | schema validation (this package): pure, offline, deterministic | **shipped** |
| **L2** | static checks: lockfile consistency, start commands exist in build output, cross-refs (secret consumers name declared services; queues declared), Lambda-shim lint | 0.2.x |
| **L3** | executing proofs: clean-container build, no-secrets predictable-failure boot, installation replay on throwaway Postgres 16, probe verification | the onboarding lane |

**"platform-validated" begins at L3.** L1 = schema-valid only: a passing L1
report says the manifest is well-formed, not that the app runs.

### Versioning

- `0.1.x` — the schema shape may change (semver minor within 0.x).
- Published versions are **immutable** (registry unpublish is disabled).
  Never republish a version; publish once, correctly.
- Deprecations: semver; a deprecation ships as a minor with a warning and a
  removal target; removals are major (or 0.x breaks) after at least one
  warning cycle.
- `1.0.0` lands the day onboarding starts from this contract.

## Example (multi-service manifest)

```json
{
  "$schema": "https://88mphserver.dev/app-contract/schemas/hosting-manifest-0.1.0.json",
  "manifestVersion": "0.1.0",
  "kind": "node-http",
  "runtime": { "language": "node", "version": "22" },
  "build": { "install": "npm ci", "build": "npm run build" },
  "services": [
    {
      "name": "web",
      "kind": "http",
      "start": "node dist/server.js",
      "port": 3000,
      "health": { "liveness": "/healthz", "readiness": "/readyz" },
      "shutdown": { "signal": "SIGTERM", "timeout": "PT30S" }
    },
    {
      "name": "email-worker",
      "kind": "worker",
      "start": "node dist/worker.js",
      "consumes": [{ "queue": "email-notifications", "delivery": "at-least-once" }]
    },
    {
      "name": "nightly-rollup",
      "kind": "scheduled",
      "command": "node dist/rollup.js",
      "interval": "PT5M"
    }
  ],
  "database": {
    "engine": "postgres-16",
    "installation": [
      { "step": "provision restricted roles", "command": "psql -f db/roles.sql" },
      { "step": "apply migrations", "command": "npm run db:migrate" }
    ]
  },
  "identity": { "provider": "retained-by-application", "protocol": "oidc" },
  "assets": { "static": { "storage": "s3-compatible" }, "content": { "storage": "database" } },
  "env": {
    "required": ["APP_URL"],
    "secrets": [
      {
        "name": "DATABASE_URL",
        "consumer": ["web", "email-worker"],
        "required": true,
        "description": "Primary PostgreSQL connection string."
      },
      { "name": "OIDC_CLIENT_SECRET", "consumer": ["web"], "required": true }
    ]
  }
}
```

## Error codes

`missing_required_field`, `unknown_field`, `type_mismatch`, `enum_mismatch`,
`const_mismatch`, `pattern_mismatch`, `string_too_short`, `array_too_short`,
`number_out_of_range`, `oneof_no_match`, `oneof_multiple_match`,
`secret_value_in_manifest`, `duplicate_service_name`, `duplicate_secret_name`,
`duplicate_required_env_name`, `json_parse_error`.
