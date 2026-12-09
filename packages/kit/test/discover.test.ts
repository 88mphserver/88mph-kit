import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverProject, KIT_VERSION } from "../src/index";

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "88mph-kit-discover-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("@88mphserver/kit version", () => {
  it("KIT_VERSION matches package.json version", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as { version: string };
    expect(KIT_VERSION).toBe(pkg.version);
  });
});

describe("discoverProject", () => {
  it("discovers a Next.js + Prisma Postgres + worker + webhook app and produces a valid v0.2.0 manifest", () => {
    withTempDir((dir) => {
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "@acme/my-next-app",
          engines: { node: ">=22.0.0" },
          scripts: {
            build: "next build",
            start: "next start",
            worker: "tsx scripts/worker.ts",
          },
          dependencies: {
            next: "15.5.0",
            "@aws-sdk/client-s3": "^3.0.0",
            "@opentelemetry/api": "^1.9.0",
          },
        }),
      );
      writeFileSync(join(dir, "package-lock.json"), "{}");
      mkdirSync(join(dir, "prisma"), { recursive: true });
      writeFileSync(
        join(dir, "prisma", "schema.prisma"),
        `generator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = "postgresql"\n  url = env("POSTGRES_URL")\n  extensions = [pgvector, pg_trgm]\n}\n`,
      );
      writeFileSync(join(dir, "prisma", "seed.ts"), "// seed\n");
      mkdirSync(join(dir, "app", "api", "health"), { recursive: true });
      writeFileSync(join(dir, "app", "api", "health", "route.ts"), "export function GET() {}\n");
      mkdirSync(join(dir, "app", "api", "stripe-webhook"), { recursive: true });
      writeFileSync(
        join(dir, "app", "api", "stripe-webhook", "route.ts"),
        `const secret = process.env.STRIPE_WEBHOOK_SECRET;\nconst pub = process.env.NEXT_PUBLIC_SITE_NAME;\n// stripe-signature\n`,
      );
      writeFileSync(join(dir, ".env.example"), "APP_URL=https://example.com\nOPENAI_API_KEY=\n");
      // Secret value in .env MUST NEVER be read or leaked!
      writeFileSync(join(dir, ".env"), "OPENAI_API_KEY=sk-live-SUPER-SECRET-DO-NOT-LEAK\n");

      const result = discoverProject(dir, { provenance: { source: "mapmyapp", packet: "pkt-1" } });
      expect(result.validation.valid, JSON.stringify(result.validation.errors, null, 2)).toBe(true);
      expect(result.sourceKind).toBe("directory");
      expect(result.manifest.manifestVersion).toBe("0.2.0");
      expect(result.manifest.build).toMatchObject({
        strategy: "commands",
        runtime: { language: "node", version: "22" },
        install: "npm ci",
        build: "npm run build",
      });
      expect(result.manifest.services.map((s) => s.name)).toEqual(["web", "worker"]);
      const web = result.manifest.services[0]!;
      expect(web.kind).toBe("http");
      if (web.kind === "http") {
        expect(web.health.liveness).toBe("/api/health");
        expect(web.routes).toEqual([
          { path: "/api/stripe-webhook", access: "authenticated", methods: ["POST"] },
        ]);
      }
      expect(result.manifest.database).toMatchObject({
        engine: "postgres",
        extensions: ["pg_trgm", "pgvector"],
      });
      expect(result.manifest.database?.targets[0]?.envVar).toBe("POSTGRES_URL");
      expect(result.manifest.env?.vars.find((v) => v.name === "POSTGRES_URL")).toMatchObject({
        kind: "secret",
        phases: ["install", "runtime"],
        required: true,
      });
      expect(result.manifest.database?.targets[0]?.seed).toEqual({ command: "npx prisma db seed" });
      expect(result.manifest.storage?.objectStorage).toBeDefined();
      expect(result.manifest.telemetry?.otel?.enabled).toBe(true);
      expect(result.manifest.metadata?.provenance).toEqual({ source: "mapmyapp", packet: "pkt-1" });

      // Ensure .env secret value never appears anywhere in serialized output
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain("SUPER-SECRET-DO-NOT-LEAK");

      // Ensure browser-public var is public, server secrets are secret + not in build
      const vars = result.manifest.env?.vars ?? [];
      expect(vars.find((v) => v.name === "NEXT_PUBLIC_SITE_NAME")?.kind).toBe("public");
      const stripeVar = vars.find((v) => v.name === "STRIPE_WEBHOOK_SECRET");
      expect(stripeVar?.kind).toBe("secret");
      expect(stripeVar?.phases).not.toContain("build");

      // Confirm needsConfirmation surfaces packing + DB placement + webhooks
      const qIds = result.needsConfirmation.map((q) => q.id);
      expect(qIds).toEqual(expect.arrayContaining(["container-packing", "database-placement", "webhook-routes"]));
    });
  });

  it("discovers a TanStack Start + SQLite app and enforces valid manifest", () => {
    withTempDir((dir) => {
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "small-site",
          scripts: { build: "vite build", start: "node .output/server/index.mjs" },
          dependencies: { "@tanstack/react-start": "^1.0.0", "better-sqlite3": "^11.0.0" },
        }),
      );
      writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "config.ts"), "export const x = import.meta.env.VITE_API_URL;\n");

      const result = discoverProject(dir);
      expect(result.validation.valid, JSON.stringify(result.validation.errors)).toBe(true);
      expect(result.manifest.database?.engine).toBe("sqlite");
      expect(result.manifest.build).toMatchObject({ install: "pnpm install --frozen-lockfile" });
      const dbQ = result.needsConfirmation.find((q) => q.id === "database-placement");
      expect(dbQ?.suggestedOptions).toEqual(["embedded", "external"]);
    });
  });

  it("discovers a Dockerfile-only project (parsing CMD/EXPOSE), Python DB driver, Go version, and worker env consumers", () => {
    withTempDir((dir) => {
      writeFileSync(
        join(dir, "Dockerfile"),
        'FROM node:22-alpine AS builder\nEXPOSE 9000\nENTRYPOINT ["node"]\nFROM alpine:3.20\nEXPOSE 8080\nCMD ["sh", "-c", "node dist/app.js --port 8080"]\n',
      );
      const r1 = discoverProject(dir);
      expect(r1.validation.valid, JSON.stringify(r1.validation.errors)).toBe(true);
      expect(r1.manifest.build).toMatchObject({ strategy: "dockerfile", dockerfile: "Dockerfile" });
      const web1 = r1.manifest.services[0]!;
      if (web1.kind === "http") {
        expect(web1.start).toBe("sh -c 'node dist/app.js --port 8080'");
        expect(web1.port).toBe(8080);
      }
    });

    withTempDir((dir) => {
      writeFileSync(join(dir, "requirements.txt"), "fastapi\nuvicorn\npsycopg2-binary\n");
      writeFileSync(join(dir, "main.py"), 'import os\nkey = os.environ["PAYMENT_API_KEY"]\n');
      const r2 = discoverProject(dir);
      expect(r2.validation.valid, JSON.stringify(r2.validation.errors)).toBe(true);
      expect(r2.manifest.build).toMatchObject({ strategy: "commands", runtime: { language: "python" } });
      expect(r2.manifest.database?.engine).toBe("postgres");
      expect(r2.manifest.database?.version).toBeUndefined();
      expect(r2.manifest.env?.vars.find((v) => v.name === "PAYMENT_API_KEY")?.kind).toBe("secret");
    });

    withTempDir((dir) => {
      writeFileSync(join(dir, "go.mod"), "module example.com/app\n\ngo 1.24.1\n");
      mkdirSync(join(dir, "cmd", "server"), { recursive: true });
      writeFileSync(join(dir, "cmd", "server", "main.go"), "package main\nfunc main() {}\n");
      const r3 = discoverProject(dir);
      expect(r3.validation.valid, JSON.stringify(r3.validation.errors)).toBe(true);
      expect(r3.manifest.build).toMatchObject({
        strategy: "commands",
        runtime: { language: "go", version: "1.24.1" },
        build: "mkdir -p ./bin && go build -o ./bin/server ./cmd/server",
      });
    });

    withTempDir((dir) => {
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "worker-app", scripts: { start: "node web.js", worker: "node workers/job.js" } }),
      );
      mkdirSync(join(dir, "workers"), { recursive: true });
      writeFileSync(
        join(dir, "workers", "job.js"),
        'const t = process.env.WORKER_API_TOKEN;\nconst { BILLING_SECRET: billingKey, customFlag = "1" } = process.env;\n',
      );
      const r4 = discoverProject(dir);
      expect(r4.validation.valid, JSON.stringify(r4.validation.errors)).toBe(true);
      const workerVar = r4.manifest.env?.vars.find((v) => v.name === "WORKER_API_TOKEN");
      expect(workerVar?.consumers).toContain("worker");
      expect(r4.manifest.env?.vars.find((v) => v.name === "BILLING_SECRET")?.kind).toBe("secret");
      expect(r4.manifest.env?.vars.some((v) => v.name === "customFlag")).toBe(true);
    });
  });

  it("handles Vite without preview script and flags unverified HTTP ports for confirmation", () => {
    withTempDir((dir) => {
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "vite-no-preview", scripts: { build: "vite build" }, dependencies: { vite: "^6.0.0" } }),
      );
      const r = discoverProject(dir);
      expect(r.validation.valid, JSON.stringify(r.validation.errors)).toBe(true);
      const web = r.manifest.services[0]!;
      if (web.kind === "http") {
        expect(web.start).toBe("npx vite preview --host 0.0.0.0 --port 3000");
      }
      expect(r.needsConfirmation.some((q) => q.id === "vite-start-command")).toBe(true);
    });

    withTempDir((dir) => {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "express-app", scripts: { start: "node server.js" } }));
      const r = discoverProject(dir);
      expect(r.validation.valid).toBe(true);
      expect(r.needsConfirmation.some((q) => q.id === "http-port")).toBe(true);
    });
  });

  it("handles unsupported Prisma providers without fabricating Postgres", () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "mysql-app", scripts: { start: "node app.js" } }));
      mkdirSync(join(dir, "prisma"), { recursive: true });
      writeFileSync(join(dir, "prisma", "schema.prisma"), 'datasource db { provider = "mysql" }\n');
      const r = discoverProject(dir);
      expect(r.validation.valid, JSON.stringify(r.validation.errors)).toBe(true);
      expect(r.manifest.database).toBeUndefined();
      expect(r.needsConfirmation.some((q) => q.id === "unsupported-prisma-provider")).toBe(true);
    });
  });

  it("discovers from a .zip archive without git", () => {
    withTempDir((dir) => {
      const appDir = join(dir, "my-zip-app");
      mkdirSync(appDir, { recursive: true });
      writeFileSync(
        join(appDir, "package.json"),
        JSON.stringify({ name: "my-zip-app", scripts: { start: "node index.js" } }),
      );
      const zipPath = join(dir, "my-zip-app.zip");
      const zipRes = spawnSync("zip", ["-rq", zipPath, "my-zip-app"], { cwd: dir, encoding: "utf8" });
      if (zipRes.status !== 0) {
        throw new Error(`zip failed: ${zipRes.stderr}`);
      }

      const result = discoverProject(zipPath);
      expect(result.sourceKind).toBe("zip");
      expect(result.validation.valid, JSON.stringify(result.validation.errors)).toBe(true);
      expect(result.manifest.metadata?.appName).toBe("my-zip-app");
    });
  });
});
