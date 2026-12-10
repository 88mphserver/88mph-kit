# @88mphserver/app-contract — Getting Started

Documents package **v0.2.1** (hosting-manifest contract **v0.2.0**). The
validator is pure, offline, dependency-free, and deterministic.

## What this is

88mph hosts independently-architected apps **by contract**: your app declares
its shape in a `hosting.json` manifest at the repo root; the platform
validates it. This package is THE single authority for that contract — the
schema plus the validator — consumed identically by apps, customers, and the
88mph platform.

**Authoring a manifest has zero runtime effect on your app.** Nothing
installs, nothing deploys, nothing changes in your infrastructure.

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
# 1. Option A — auto-discover from your repo or .zip using @88mphserver/kit
npx @88mphserver/kit discover . --write

# 1. Option B — scaffold a clean starter manifest (valid v0.2.0 as written)
npx @88mphserver/app-contract generate   # writes ./hosting.json; --force to overwrite

# 2. Customize commands, services, database targets, and env vars

# 3. Validate
npx @88mphserver/app-contract validate   # or: validate path/to/hosting.json
```

Expected output when valid:

```text
hosting-manifest L1 validation (app-contract 0.2.1)
  manifest:        hosting.json
  manifestVersion: 0.2.0
  input sha256:    <64 hex chars>
  output hash:     <64 hex chars>
PASS — manifest is schema-valid against hosting-manifest v0.2.0 (L1; platform-validated begins at L3)
```

Exit codes: `0` valid · `1` invalid · `2` usage/IO error. `--format json` emits
the machine-readable receipt report:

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

## Boundaries

Nothing in this package deploys anything, spends anything, or grants access.
Authoring and validating a manifest commits you to nothing — it just makes
your onboarding a deterministic validation instead of a manual project.
