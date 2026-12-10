# 88mph-kit

Public pnpm-workspace monorepo for **88mphServer** hosting contract and CLI utilities.

## Packages

| Package | Version | Purpose |
| --- | --- | --- |
| [`@88mphserver/app-contract`](./packages/app-contract) | 0.2.1 | Hosting-manifest v0.2.0 schema + strict L1 & cross-field validator (pure, offline, deterministic, zero runtime deps) |
| [`@88mphserver/kit`](./packages/kit) | 0.2.1 | Unified CLI (`88mph-kit discover`, `88mph-kit validate`) for static repo/zip auto-discovery and contract validation |

## Quick Start

```bash
# Discover a hosting.json contract from an existing repo
npx @88mphserver/kit discover .

# Validate hosting.json offline (zero network calls)
npx @88mphserver/app-contract validate ./hosting.json
```

## Development

```bash
pnpm install
pnpm build   # builds every package (tsc)
pnpm test    # builds, then runs every package's vitest suite
```

## License

MIT © 2026 88 North Technologies LLC (dba 88mphServer)
