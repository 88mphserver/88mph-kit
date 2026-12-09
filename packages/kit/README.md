# @88mphserver/kit

CLI and static repository auto-discovery for **88mph hosting contracts (`v0.2.0`)**.

Built for both developers and AI agents (e.g., after building an app from `mapmyapp` packets): inspect a folder, git repo, or `.zip` archive, generate a clean valid `hosting.json` (no `TODO:` sentinels), and review only the items that need confirmation before onboarding to 88mph.

## Commands

```bash
# Inspect a repo, directory, or .zip archive and print a Discovery Report
88mph-kit discover .

# Write hosting.json and emit machine-readable JSON (ideal for agents)
88mph-kit discover . --write --json

# Validate an existing hosting.json against hosting-manifest v0.2.0
88mph-kit validate hosting.json --json

# Print versions
88mph-kit version
```

## Security Guarantees

- **Zero code execution** during discovery (pure static file inspection).
- **Never reads `.env` or `.env.local`** — only `.env.example` / `.env.template` variable names and static `process.env.*` / `import.meta.env.*` references.
- Every generated `hosting.json` is validated against `@88mphserver/app-contract@0.2.0` before output.

## Exit Codes

- `0` — success (`discover` produced a valid manifest, or `validate` passed)
- `1` — invalid manifest or unparseable JSON
- `2` — usage or IO error (including refusing to overwrite an existing file without `--force`)
