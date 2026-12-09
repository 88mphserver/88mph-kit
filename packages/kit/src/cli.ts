#!/usr/bin/env node
/**
 * 88mph-kit CLI — unified entrypoint for humans and AI agents.
 *
 * Commands:
 *   88mph-kit discover [path] [--write] [--out <file>] [--force] [--json]
 *   88mph-kit validate [path] [--json | --format text|json]
 *   88mph-kit version
 *
 * Exit codes:
 *   0  success (valid manifest or discovery succeeded)
 *   1  validation failed (invalid manifest or unparseable JSON)
 *   2  usage or IO error
 */

import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  MANIFEST_SCHEMA_VERSION,
  VALIDATOR_VERSION,
  reportForUnparseableJson,
  validateManifestInput,
  type ValidationReport,
} from "@88mphserver/app-contract";
import { discoverProject, type DiscoveryResult } from "./discover.js";
import { KIT_VERSION } from "./version.js";

const USAGE = `Usage:
  88mph-kit discover [path] [--write] [--out <file>] [--force] [--json]
      Inspect a directory, git repo, or .zip archive and emit a valid v${MANIFEST_SCHEMA_VERSION} hosting.json
      plus a structured Discovery Report of detected items and needsConfirmation questions.

  88mph-kit validate [path] [--json | --format text|json]
      Validate a hosting.json against hosting-manifest v${MANIFEST_SCHEMA_VERSION} (default: hosting.json).

  88mph-kit version
      Print 88mph-kit, validator, and schema versions.

Exit codes: 0 success, 1 invalid manifest, 2 usage/IO error.`;

interface CliArgs {
  command: "discover" | "validate" | "version";
  targetPath?: string;
  write: boolean;
  outPath?: string;
  force: boolean;
  format: "text" | "json";
}

function failUsage(message: string): never {
  process.stderr.write(`error: ${message}\n${USAGE}\n`);
  process.exit(2);
}

function parseArgs(argv: string[]): CliArgs {
  const positional: string[] = [];
  let write = false;
  let outPath: string | undefined;
  let force = false;
  let format: "text" | "json" = "text";

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) failUsage("missing argument token");
    if (token === "--help" || token === "-h") {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    }
    if (token === "--write") {
      write = true;
      continue;
    }
    if (token === "--force") {
      force = true;
      continue;
    }
    if (token === "--json") {
      format = "json";
      continue;
    }
    if (token === "--format") {
      const val = argv[i + 1];
      if (val !== "text" && val !== "json") {
        failUsage(`--format must be "text" or "json"`);
      }
      format = val;
      i += 1;
      continue;
    }
    if (token === "--out") {
      const val = argv[i + 1];
      if (!val) failUsage("--out requires a file path");
      outPath = val;
      i += 1;
      continue;
    }
    if (token.startsWith("--")) {
      failUsage(`unknown option "${token}"`);
    }
    positional.push(token);
  }

  const [cmd, targetPath] = positional;
  if (cmd !== "discover" && cmd !== "validate" && cmd !== "version") {
    failUsage(`unknown command ${JSON.stringify(cmd ?? "(none)")}; expected "discover", "validate", or "version"`);
  }
  if (positional.length > 2) {
    failUsage(`unexpected extra argument ${JSON.stringify(positional[2])}`);
  }
  return {
    command: cmd,
    ...(targetPath ? { targetPath } : {}),
    write,
    ...(outPath ? { outPath } : {}),
    force,
    format,
  };
}

function emitValidationText(report: ValidationReport, manifestPath: string): void {
  const lines: string[] = [
    `88mph-kit validate (kit ${KIT_VERSION}, app-contract ${report.validatorVersion})`,
    `  manifest:        ${manifestPath}`,
    `  manifestVersion: ${report.manifestVersion ?? "(not declared)"}`,
    `  input sha256:    ${report.inputSha256 ?? "(n/a)"}`,
    `  output hash:     ${report.outputHash}`,
  ];
  if (report.valid) {
    lines.push(`PASS — manifest is valid against hosting-manifest v${MANIFEST_SCHEMA_VERSION}`);
  } else {
    lines.push(`FAIL — ${report.errorCount} error(s)`);
    for (const err of report.errors) {
      lines.push(`  ${err.path}: ${err.code} — ${err.message}`);
    }
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

function emitDiscoveryText(result: DiscoveryResult, writtenPath: string | null): void {
  const lines: string[] = [
    `88mph-kit discover (kit ${result.kitVersion}, schema v${result.schemaVersion})`,
    `  source kind:     ${result.sourceKind}`,
    `  validation:      ${result.validation.valid ? "PASS" : `FAIL (${result.validation.errorCount} error(s))`}`,
    `  services:        ${result.manifest.services.map((s) => `${s.name}(${s.kind})`).join(", ")}`,
    `  database:        ${result.manifest.database ? `${result.manifest.database.engine} (${result.manifest.database.targets.length} target)` : "none"}`,
    `  env vars:        ${result.manifest.env?.vars.length ?? 0}`,
  ];
  if (writtenPath) {
    lines.push(`  wrote:           ${writtenPath}`);
  }
  if (result.needsConfirmation.length > 0) {
    lines.push(`  needs confirmation (${result.needsConfirmation.length}):`);
    for (const q of result.needsConfirmation) {
      lines.push(`    - [${q.id}] ${q.field}: ${q.reason}`);
    }
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  if (args.command === "version") {
    process.stdout.write(
      `88mph-kit ${KIT_VERSION} (app-contract ${VALIDATOR_VERSION}, hosting-manifest schema ${MANIFEST_SCHEMA_VERSION})\n`,
    );
    return;
  }

  if (args.command === "validate") {
    const manifestPath = args.targetPath ?? "hosting.json";
    let raw: string;
    try {
      raw = readFileSync(manifestPath, "utf8");
    } catch (error) {
      process.stderr.write(`error: cannot read ${manifestPath}: ${(error as Error).message}\n`);
      process.exit(2);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      const report = reportForUnparseableJson((error as Error).message);
      if (args.format === "json") {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        emitValidationText(report, manifestPath);
      }
      process.exit(1);
    }
    const report = validateManifestInput(parsed);
    if (args.format === "json") {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      emitValidationText(report, manifestPath);
    }
    process.exit(report.valid ? 0 : 1);
  }

  // discover
  const sourcePath = args.targetPath ?? ".";
  let result: DiscoveryResult;
  try {
    result = discoverProject(sourcePath);
  } catch (error) {
    process.stderr.write(`error: ${(error as Error).message}\n`);
    process.exit(2);
  }

  let writtenPath: string | null = null;
  if (args.write || args.outPath) {
    const defaultOut = result.sourceKind === "directory" ? join(resolve(sourcePath), "hosting.json") : "hosting.json";
    const destination = args.outPath ?? defaultOut;
    const payload = `${JSON.stringify(result.manifest, null, 2)}\n`;
    if (!args.force) {
      // Atomic exclusive create (flag "wx") prevents concurrent no-overwrite races
      try {
        writeFileSync(destination, payload, { encoding: "utf8", flag: "wx" });
        writtenPath = destination;
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        if (err.code === "EEXIST") {
          process.stderr.write(`error: ${destination} already exists; pass --force to overwrite it\n`);
        } else {
          process.stderr.write(`error: cannot write ${destination}: ${err.message}\n`);
        }
        process.exit(2);
      }
    } else {
      // Atomic temp-file + rename prevents truncating or corrupting an existing manifest
      const tmpDest = join(dirname(resolve(destination)), `.hosting.json.tmp-${process.pid}-${Date.now()}`);
      try {
        writeFileSync(tmpDest, payload, { encoding: "utf8", flag: "wx" });
        renameSync(tmpDest, destination);
        writtenPath = destination;
      } catch (error) {
        try {
          unlinkSync(tmpDest);
        } catch {
          // ignore cleanup failure
        }
        process.stderr.write(`error: cannot write ${destination}: ${(error as Error).message}\n`);
        process.exit(2);
      }
    }
  }

  if (args.format === "json") {
    process.stdout.write(`${JSON.stringify({ ...result, writtenPath }, null, 2)}\n`);
  } else {
    emitDiscoveryText(result, writtenPath);
  }
  process.exit(result.validation.valid ? 0 : 1);
}

main();
