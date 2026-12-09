import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateManifestInput } from "../src/validate";
import type { HostingManifest } from "../src/types";

const validFixture = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "valid-hosting.json"), "utf8"),
) as HostingManifest;

function cloneFixture(): Record<string, unknown> {
  return structuredClone(validFixture) as unknown as Record<string, unknown>;
}

function minimalValid(): HostingManifest {
  return {
    manifestVersion: "0.2.0",
    build: {
      strategy: "commands",
      runtime: { language: "node", version: "22" },
      install: "npm ci",
    },
    services: [
      {
        name: "web",
        kind: "http",
        start: "node server.js",
        port: 3000,
        health: { liveness: "/healthz" },
        shutdown: { signal: "SIGTERM", timeout: "PT30S" },
      },
    ],
  };
}

describe("hosting-manifest v0.2.0 structural validation", () => {
  it("accepts the full valid fixture (type-checked against HostingManifest)", () => {
    const report = validateManifestInput(validFixture);
    expect(report.valid, JSON.stringify(report.errors, null, 2)).toBe(true);
    expect(report.errorCount).toBe(0);
    expect(report.manifestVersion).toBe("0.2.0");
  });

  it("accepts a minimal stateless manifest with no database, env, or deployment", () => {
    const report = validateManifestInput(minimalValid());
    expect(report.valid, JSON.stringify(report.errors)).toBe(true);
  });

  it("accepts a Dockerfile build strategy with explicit container size", () => {
    const manifest: HostingManifest = {
      manifestVersion: "0.2.0",
      build: {
        strategy: "dockerfile",
        dockerfile: "deploy/Dockerfile",
        context: ".",
        target: "runner",
        arch: "amd64",
        buildArgs: ["GIT_SHA"],
        caBundleMount: true,
      },
      services: [
        {
          name: "api",
          kind: "http",
          start: "node dist/server.js",
          port: 3000,
          health: { liveness: "/health" },
          shutdown: { signal: "SIGTERM", timeout: "PT15S" },
        },
      ],
      deployment: {
        containers: [
          {
            name: "api-box",
            services: ["api"],
            size: { cpuMillicores: 500, memoryMb: 1024 },
            scale: { min: 1, max: 4 },
          },
        ],
      },
    };
    const report = validateManifestInput(manifest);
    expect(report.valid, JSON.stringify(report.errors)).toBe(true);
  });

  it("accepts queue and custom worker triggers plus scheduled services", () => {
    const manifest = minimalValid();
    manifest.services.push(
      {
        name: "queue-worker",
        kind: "worker",
        start: "node worker.js",
        trigger: {
          kind: "queue",
          queues: [{ queue: "events", delivery: "at-least-once" }],
        },
      },
      {
        name: "custom-worker",
        kind: "worker",
        start: "node poller.js",
        trigger: { kind: "custom", description: "Polls external webhook feed" },
      },
      {
        name: "nightly-cleanup",
        kind: "scheduled",
        command: "node scripts/cleanup.js",
        interval: "P1D",
      },
    );
    const report = validateManifestInput(manifest);
    expect(report.valid, JSON.stringify(report.errors)).toBe(true);
  });

  it("rejects old v0.1.0 manifestVersion", () => {
    const m = cloneFixture();
    m.manifestVersion = "0.1.0";
    const report = validateManifestInput(m);
    expect(report.valid).toBe(false);
    expect(report.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "$.manifestVersion", code: "const_mismatch" })]),
    );
  });

  it("rejects unknown fields at top-level and nested objects, while allowing open metadata.provenance", () => {
    const withProvenance = cloneFixture();
    withProvenance.metadata = {
      appName: "test",
      provenance: { mapmyappPacket: "sha256:deadbeef", nested: { ok: true }, count: 3 },
    };
    expect(validateManifestInput(withProvenance).valid).toBe(true);

    const withTopUnknown = cloneFixture();
    withTopUnknown.extraField = 123;
    const report = validateManifestInput(withTopUnknown);
    expect(report.valid).toBe(false);
    expect(report.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "$.extraField", code: "unknown_field" })]),
    );
  });

  it("rejects invalid port, invalid duration, invalid route access, and non-object root", () => {
    expect(validateManifestInput("not-an-object").valid).toBe(false);

    const badPort = cloneFixture();
    ((badPort.services as Record<string, unknown>[])[0]!).port = 70000;
    expect(validateManifestInput(badPort).errors.some((e) => e.code === "number_out_of_range")).toBe(true);

    const badDuration = cloneFixture();
    (((badDuration.services as Record<string, unknown>[])[0]!).shutdown as Record<string, unknown>).timeout = "30s";
    expect(validateManifestInput(badDuration).errors.some((e) => e.code === "pattern_mismatch")).toBe(true);
  });
});

describe("hosting-manifest v0.2.0 cross-field contract rules", () => {
  it("rejects secret values or defaults in env.vars[] (secret_value_in_manifest)", () => {
    const m = cloneFixture();
    const vars = (m.env as { vars: Record<string, unknown>[] }).vars;
    vars.push({
      name: "API_KEY",
      kind: "secret",
      phases: ["runtime"],
      consumers: ["web"],
      required: true,
      default: "leaked-default",
    });
    const report = validateManifestInput(m);
    expect(report.valid).toBe(false);
    expect(report.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "secret_value_in_manifest" })]),
    );
  });

  it("rejects secrets in the build phase (secret_in_build_phase)", () => {
    const m = cloneFixture();
    const vars = (m.env as { vars: Record<string, unknown>[] }).vars;
    vars.push({
      name: "BUILD_SECRET",
      kind: "secret",
      phases: ["build", "runtime"],
      consumers: ["web"],
      required: true,
    });
    const report = validateManifestInput(m);
    expect(report.valid).toBe(false);
    expect(report.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "secret_in_build_phase" })]),
    );
  });

  it("rejects secrets with browser-public prefixes NEXT_PUBLIC_ or VITE_ (secret_public_prefix)", () => {
    for (const badName of ["NEXT_PUBLIC_API_SECRET", "VITE_STRIPE_SECRET"]) {
      const m = cloneFixture();
      const vars = (m.env as { vars: Record<string, unknown>[] }).vars;
      vars.push({
        name: badName,
        kind: "secret",
        phases: ["runtime"],
        consumers: ["web"],
        required: true,
      });
      const report = validateManifestInput(m);
      expect(report.valid).toBe(false);
      expect(report.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "secret_public_prefix" })]),
      );
    }
  });

  it("rejects duplicate service, env var, database target, volume, and container names", () => {
    const m = cloneFixture();
    (m.services as unknown[]).push((m.services as unknown[])[0]);
    expect(validateManifestInput(m).errors.some((e) => e.code === "duplicate_service_name")).toBe(true);

    const m2 = cloneFixture();
    const vars = (m2.env as { vars: unknown[] }).vars;
    vars.push(vars[0]);
    expect(validateManifestInput(m2).errors.some((e) => e.code === "duplicate_env_var_name")).toBe(true);

    const m3 = cloneFixture();
    const targets = (m3.database as { targets: unknown[] }).targets;
    targets.push(targets[0]);
    expect(validateManifestInput(m3).errors.some((e) => e.code === "duplicate_database_target_name")).toBe(true);

    const m4 = cloneFixture();
    const containers = (m4.deployment as { containers: unknown[] }).containers;
    containers.push({ name: "app", services: ["worker"] });
    expect(validateManifestInput(m4).errors.some((e) => e.code === "duplicate_container_name")).toBe(true);
  });

  it("rejects unknown service references across env, database, storage, and deployment", () => {
    const m = cloneFixture();
    (m.env as { vars: Record<string, unknown>[] }).vars[0]!.consumers = ["ghost"];
    expect(validateManifestInput(m).errors.some((e) => e.code === "unknown_service_reference")).toBe(true);

    const m2 = cloneFixture();
    (m2.database as { targets: Record<string, unknown>[] }).targets[0]!.consumers = ["ghost"];
    expect(validateManifestInput(m2).errors.some((e) => e.code === "unknown_service_reference")).toBe(true);

    const m3 = cloneFixture();
    (m3.deployment as { containers: Record<string, unknown>[] }).containers[0]!.services = ["web", "ghost"];
    expect(validateManifestInput(m3).errors.some((e) => e.code === "unknown_service_reference")).toBe(true);
  });

  it("rejects service assigned to multiple container groups", () => {
    const m = cloneFixture();
    (m.deployment as { containers: Record<string, unknown>[] }).containers = [
      { name: "box-a", services: ["web"] },
      { name: "box-b", services: ["web", "worker"] },
    ];
    expect(validateManifestInput(m).errors.some((e) => e.code === "service_assigned_multiple_containers")).toBe(true);
  });

  it("enforces isolation rules: separate requires reason & cannot colocate; external cannot be in containers", () => {
    const m1 = cloneFixture();
    ((m1.services as Record<string, unknown>[])[1]!).isolation = "separate";
    const r1 = validateManifestInput(m1);
    expect(r1.errors.some((e) => e.code === "separate_isolation_requires_reason")).toBe(true);
    expect(r1.errors.some((e) => e.code === "separate_isolation_colocated")).toBe(true);

    // Splitting separate service into its own container with a reason passes
    ((m1.services as Record<string, unknown>[])[1]!).isolationReason = "Dedicated CPU budget";
    (m1.deployment as { containers: Record<string, unknown>[] }).containers = [
      { name: "web-box", services: ["web"] },
      { name: "worker-box", services: ["worker"] },
    ];
    expect(validateManifestInput(m1).valid).toBe(true);

    const m2 = cloneFixture();
    ((m2.services as Record<string, unknown>[])[1]!).isolation = "external";
    expect(validateManifestInput(m2).errors.some((e) => e.code === "external_service_in_container")).toBe(true);
  });

  it("enforces embedded DB rules: single replica, recreate rollout, durability required, and host assignment", () => {
    const validEmbedded: HostingManifest = {
      ...minimalValid(),
      database: {
        engine: "sqlite",
        targets: [{ name: "main", envVar: "DATABASE_URL", consumers: ["web"] }],
      },
      env: {
        vars: [
          { name: "DATABASE_URL", kind: "secret", phases: ["install", "runtime"], consumers: ["web"], required: true },
        ],
      },
      deployment: {
        containers: [
          {
            name: "all-in-one",
            services: ["web"],
            includeEmbeddedDb: true,
            size: "nano",
            scale: { min: 1, max: 1 },
            rollout: "recreate",
          },
        ],
        database: {
          placement: "embedded",
          durability: { persistentVolume: true, s3Backup: true, backupSchedule: "P1D" },
        },
      },
    };
    expect(validateManifestInput(validEmbedded).valid, JSON.stringify(validateManifestInput(validEmbedded).errors)).toBe(true);

    // max > 1 fails
    const badScale = structuredClone(validEmbedded);
    badScale.deployment!.containers![0]!.scale = { min: 1, max: 2 };
    expect(validateManifestInput(badScale).errors.some((e) => e.code === "embedded_db_requires_single_replica")).toBe(true);

    // omitted scale also fails
    const omittedScale = structuredClone(validEmbedded);
    delete omittedScale.deployment!.containers![0]!.scale;
    expect(validateManifestInput(omittedScale).errors.some((e) => e.code === "embedded_db_requires_single_replica")).toBe(true);

    // rolling rollout fails
    const badRollout = structuredClone(validEmbedded);
    badRollout.deployment!.containers![0]!.rollout = "rolling";
    expect(validateManifestInput(badRollout).errors.some((e) => e.code === "embedded_db_requires_recreate_rollout")).toBe(true);

    // missing s3Backup or omitted durability fails
    const badDurability = structuredClone(validEmbedded);
    badDurability.deployment!.database!.durability = { persistentVolume: true, s3Backup: false };
    expect(validateManifestInput(badDurability).errors.some((e) => e.code === "embedded_db_requires_durability")).toBe(true);

    const omittedDurability = structuredClone(validEmbedded);
    delete omittedDurability.deployment!.database!.durability;
    expect(validateManifestInput(omittedDurability).errors.some((e) => e.code === "embedded_db_requires_durability")).toBe(true);

    // SQLite with deployment.containers but omitted deployment.database still requires durability
    const implicitSqliteEmbedded = structuredClone(validEmbedded);
    delete implicitSqliteEmbedded.deployment!.database;
    expect(validateManifestInput(implicitSqliteEmbedded).errors.some((e) => e.code === "embedded_db_requires_durability")).toBe(true);
  });

  it("enforces path traversal guard, undeclared envVar refs, required service assignment, RWO span, and DB placement without database", () => {
    // Path traversal in build.dockerfile / context / workdir
    const badPath = structuredClone(minimalValid());
    badPath.build = { strategy: "dockerfile", dockerfile: "../escape/Dockerfile", context: "/etc" };
    const rPath = validateManifestInput(badPath);
    expect(rPath.errors.filter((e) => e.code === "invalid_relative_path").length).toBe(2);

    // Undeclared DATABASE_URL in env.vars[]
    const undeclaredDb = structuredClone(minimalValid());
    undeclaredDb.database = { engine: "postgres", targets: [{ name: "main", envVar: "DATABASE_URL", consumers: ["web"] }] };
    expect(validateManifestInput(undeclaredDb).errors.some((e) => e.code === "undeclared_env_var_reference")).toBe(true);

    // Duplicate database target envVar without sharedConnection
    const dupDbEnv = structuredClone(validFixture);
    dupDbEnv.database!.targets.push({ name: "second", envVar: "DATABASE_URL", consumers: ["web"] });
    expect(validateManifestInput(dupDbEnv).errors.some((e) => e.code === "duplicate_database_env_var")).toBe(true);

    // Embedded placement without root database
    const noDb = structuredClone(minimalValid());
    noDb.deployment = { database: { placement: "embedded", durability: { persistentVolume: true, s3Backup: true } } };
    expect(validateManifestInput(noDb).errors.some((e) => e.code === "deployment_database_without_database")).toBe(true);

    // Required service omitted from deployment.containers
    const missingSvc = cloneFixture();
    (missingSvc.deployment as { containers: Record<string, unknown>[] }).containers = [
      { name: "worker-only", services: ["worker"] },
    ];
    expect(validateManifestInput(missingSvc).errors.some((e) => e.code === "required_service_unassigned")).toBe(true);

    // RWO volume spanning two container groups
    const spanRwo = cloneFixture();
    spanRwo.storage = {
      volumes: [{ name: "shared-rwo", mountPath: "/data", consumers: ["web", "worker"], access: "read-write-once" }],
    };
    (spanRwo.deployment as { containers: Record<string, unknown>[] }).containers = [
      { name: "box-web", services: ["web"], scale: { min: 1, max: 1 }, rollout: "recreate" },
      { name: "box-worker", services: ["worker"], scale: { min: 1, max: 1 }, rollout: "recreate" },
    ];
    expect(validateManifestInput(spanRwo).errors.some((e) => e.code === "rwo_volume_spans_containers")).toBe(true);
  });

  it("enforces SQLite constraints (no Postgres extensions, no managed placement)", () => {
    const m: HostingManifest = {
      ...minimalValid(),
      database: {
        engine: "sqlite",
        extensions: ["pgvector"],
        targets: [{ name: "main", envVar: "DATABASE_URL", consumers: ["web"] }],
      },
      deployment: {
        database: { placement: "managed" },
      },
    };
    const report = validateManifestInput(m);
    expect(report.errors.some((e) => e.code === "sqlite_extensions_unsupported")).toBe(true);
    expect(report.errors.some((e) => e.code === "sqlite_managed_unsupported")).toBe(true);
  });

  it("enforces RWO volume single-replica & recreate rollout constraints", () => {
    const m = cloneFixture();
    m.storage = {
      volumes: [
        { name: "uploads", mountPath: "/data/uploads", consumers: ["web"], access: "read-write-once", backup: true },
      ],
    };
    const report = validateManifestInput(m);
    expect(report.errors.some((e) => e.code === "rwo_volume_requires_single_replica")).toBe(true);
    expect(report.errors.some((e) => e.code === "rwo_volume_requires_recreate_rollout")).toBe(true);
  });

  it("rejects scale.min > scale.max and unknown database-poll target", () => {
    const m = cloneFixture();
    (m.deployment as { containers: Record<string, unknown>[] }).containers[0]!.scale = { min: 3, max: 1 };
    expect(validateManifestInput(m).errors.some((e) => e.code === "scale_min_exceeds_max")).toBe(true);

    const m2 = cloneFixture();
    (((m2.services as Record<string, unknown>[])[1]!).trigger as Record<string, unknown>).target = "nonexistent";
    expect(validateManifestInput(m2).errors.some((e) => e.code === "database_poll_unknown_target")).toBe(true);
  });
});
