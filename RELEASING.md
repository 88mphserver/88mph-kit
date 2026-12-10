# Releasing `@88mphserver/app-contract` & `@88mphserver/kit` to npm

This runbook is the canonical checklist for cutting a new public release of the
`@88mphserver/*` packages from `88mphserver/88mph-kit`.

> **Important:** npm package versions are **immutable**. Even a README or
> metadata fix requires a new patch version (e.g., `0.2.0` → `0.2.1`).

---

## 1. Pre-Release Checklist

Before tagging, verify every version-bearing file is in lockstep:

| File | What to update |
| --- | --- |
| `package.json` | `"version": "X.Y.Z"` |
| `packages/app-contract/package.json` | `"version": "X.Y.Z"` |
| `packages/kit/package.json` | `"version": "X.Y.Z"` |
| `packages/app-contract/src/version.ts` | `VALIDATOR_VERSION = "X.Y.Z"` (only bump `MANIFEST_SCHEMA_VERSION` on contract schema changes) |
| `packages/kit/src/version.ts` | `KIT_VERSION = "X.Y.Z"` |
| `README.md` | Package version table |
| `packages/app-contract/README.md` | CLI JSON example (`validatorVersion`, `manifestVersion`), contract field table, and example `hosting.json` |
| `packages/app-contract/GETTING-STARTED.md` | Version header and sample output |
| `packages/kit/README.md` | Contract/package version references |

## 2. Local Verification (Mandatory)

```bash
pnpm install --frozen-lockfile
pnpm test

# Inspect exact files & READMEs that will land on npmjs.com
(cd packages/app-contract && npm pack --dry-run)
(cd packages/kit && npm pack --dry-run)
```

Verify:
- All tests pass (`app-contract` + `kit`).
- No private URLs, tokens, customer names, or stale version numbers appear in `README.md` or packed files.
- `packages/app-contract/package.json` and `packages/kit/package.json` both have `"publishConfig": { "access": "public" }`.

## 3. Publish via GitHub Actions Trusted Publishing (OIDC)

Publishing is fully automated by `.github/workflows/publish.yml` using npm
**Trusted Publishing (OIDC)** with provenance (no long-lived `NPM_TOKEN`
secrets).

1. Commit and push to `main`:
   ```bash
   git add -A
   git commit -m "chore(release): vX.Y.Z"
   git push origin main
   ```
2. Create and push the matching semver tag:
   ```bash
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```
3. Watch the workflow run:
   ```bash
   gh run watch --repo 88mphserver/88mph-kit
   ```
   The workflow publishes `@88mphserver/app-contract` first and then
   `@88mphserver/kit` (rewriting `workspace:*` cleanly via `pnpm publish --provenance`).

## 4. Post-Publish Verification

> **Note:** Immediately after publishing with provenance, npmjs.com may briefly
> display a `0.0.0-stage` placeholder for 1–2 minutes while async provenance
> verification completes. Wait ~60–120 seconds and verify with `npm view`:

```bash
npm view @88mphserver/app-contract version
npm view @88mphserver/kit version
```

Confirm both return `X.Y.Z` and spot-check the rendered README pages:
- https://www.npmjs.com/package/@88mphserver/app-contract
- https://www.npmjs.com/package/@88mphserver/kit
