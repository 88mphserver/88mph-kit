/**
 * Starter v0.2.0 hosting-manifest template for `app-contract generate`.
 * Structurally complete and passes L1 as written.
 */

import type { HostingManifest } from "./types.js";

export const TEMPLATE_MANIFEST: HostingManifest = {
  $schema: "https://88mphserver.dev/app-contract/schemas/hosting-manifest-0.2.0.json",
  manifestVersion: "0.2.0",
  build: {
    strategy: "commands",
    runtime: {
      language: "node",
      version: "22",
    },
    install: "npm ci",
    build: "npm run build",
  },
  services: [
    {
      name: "web",
      kind: "http",
      start: "npm run start",
      port: 3000,
      health: {
        liveness: "/healthz",
        readiness: "/readyz",
      },
      shutdown: {
        signal: "SIGTERM",
        timeout: "PT30S",
      },
    },
  ],
  database: {
    engine: "postgres",
    version: "16",
    targets: [
      {
        name: "main",
        envVar: "DATABASE_URL",
        consumers: ["web"],
        migrations: [
          {
            step: "apply database migrations",
            command: "npm run db:migrate",
          },
        ],
      },
    ],
  },
  identity: {
    mode: "app-managed",
    mechanisms: ["session-cookie"],
  },
  env: {
    vars: [
      {
        name: "APP_URL",
        kind: "config",
        phases: ["runtime"],
        consumers: ["web"],
        required: true,
        description: "Public base URL for the application.",
      },
      {
        name: "DATABASE_URL",
        kind: "secret",
        phases: ["install", "runtime"],
        consumers: ["web"],
        required: true,
        description: "PostgreSQL connection string for the primary database.",
      },
      {
        name: "SESSION_SECRET",
        kind: "secret",
        phases: ["runtime"],
        consumers: ["web"],
        required: true,
        description: "Secret key for signing application sessions.",
      },
    ],
  },
};

export function templateText(): string {
  return `${JSON.stringify(TEMPLATE_MANIFEST, null, 2)}\n`;
}
