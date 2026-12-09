#!/usr/bin/env node
/**
 * app-contract CLI.
 *
 * Usage:
 *   app-contract validate [path] [--format text|json]
 *   app-contract generate [path] [--force]
 *   app-contract version
 *
 * Exit codes:
 *   0  success (manifest valid, template written, or version printed)
 *   1  manifest is invalid (schema errors, contract violations, or unparseable JSON)
 *   2  usage or IO error (bad arguments, missing/unreadable file, existing file without --force)
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { validateManifestInput, reportForUnparseableJson, type ValidationReport } from "./validate.js";
import { templateText } from "./template.js";
import { MANIFEST_SCHEMA_VERSION, VALIDATOR_VERSION } from "./version.js";

const USAGE = `Usage:
  app-contract validate [path] [--format text|json]   Validate a hosting manifest (default path: hosting.json)
  app-contract generate [path] [--force]              Write a TODO-marked starter manifest (default path: hosting.json)
  app-contract version                                Print validator and schema versions

Exit codes: 0 success, 1 invalid manifest, 2 usage/IO error.
The L1 validator is pure, offline, and deterministic: manifest + validator version = verdict.`;

interface ParsedArgs {
  command: string;
  manifestPath: string;
  format: "text" | "json";
  force: boolean;
}

function failUsage(message: string): never {
  process.stderr.write(`error: ${message}\n${USAGE}\n`);
  process.exit(2);
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  let format: "text" | "json" | undefined;
  let force = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      failUsage("internal error: missing argument token");
    }
    if (token === "--help" || token === "-h") {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    }
    if (token === "--format") {
      const value = argv[i + 1];
      if (value !== "text" && value !== "json") {
        failUsage(`--format must be "text" or "json"`);
      }
      format = value;
      i += 1;
      continue;
    }
    if (token === "--force") {
      force = true;
      continue;
    }
    if (token.startsWith("--")) {
      failUsage(`unknown option "${token}"`);
    }
    positional.push(token);
  }
  const [command, pathArgument] = positional;
  if (!command || (command !== "validate" && command !== "generate" && command !== "version")) {
    failUsage(`unknown command ${JSON.stringify(command ?? "(none)")}; expected "validate", "generate", or "version"`);
  }
  if (command === "version" && pathArgument) {
    failUsage(`"version" takes no path argument`);
  }
  if (positional.length > 2) {
    failUsage(`unexpected extra argument ${JSON.stringify(positional[2])}`);
  }
  return {
    command,
    manifestPath: pathArgument ?? "hosting.json",
    format: format ?? "text",
    force,
  };
}

function emitText(report: ValidationReport, manifestPath: string): void {
  const lines: string[] = [
    `hosting-manifest L1 validation (app-contract ${report.validatorVersion})`,
    `  manifest:        ${manifestPath}`,
    `  manifestVersion: ${report.manifestVersion ?? "(not declared)"}`,
    `  input sha256:    ${report.inputSha256 ?? "(n/a)"}`,
    `  output hash:     ${report.outputHash}`,
  ];
  if (report.valid) {
    lines.push(`PASS — manifest is schema-valid against hosting-manifest v${MANIFEST_SCHEMA_VERSION} (L1; platform-validated begins at L3)`);
  } else {
    lines.push(`FAIL — ${report.errorCount} error(s)`);
    for (const error of report.errors) {
      lines.push(`  ${error.path}: ${error.code} — ${error.message}`);
    }
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

function emitJson(report: ValidationReport): void {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

function runGenerate(manifestPath: string, force: boolean): never {
  if (existsSync(manifestPath) && !force) {
    process.stderr.write(
      `error: ${manifestPath} already exists; pass --force to overwrite it (never overwrite a real manifest by accident)\n`,
    );
    process.exit(2);
  }
  try {
    writeFileSync(manifestPath, templateText(), "utf8");
  } catch (error) {
    process.stderr.write(`error: cannot write ${manifestPath}: ${(error as Error).message}\n`);
    process.exit(2);
  }
  process.stdout.write(
    [
      `wrote ${manifestPath} — a starter hosting-manifest that already passes L1, with every app-specific value marked TODO.`,
      `next steps:`,
      `  1. replace every TODO value with the real command/name/path (grep TODO)`,
      `  2. delete optional sections that do not apply (worker service, identity, env, ...)`,
      `  3. secrets are NAME-ONLY declarations — never put a value in this file`,
      `  4. run: app-contract validate ${manifestPath}`,
    ].join("\n") + "\n",
  );
  process.exit(0);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  if (args.command === "version") {
    process.stdout.write(`app-contract ${VALIDATOR_VERSION} (hosting-manifest schema ${MANIFEST_SCHEMA_VERSION})\n`);
    return;
  }

  if (args.command === "generate") {
    runGenerate(args.manifestPath, args.force);
  }

  let raw: string | null = null;
  try {
    raw = readFileSync(args.manifestPath, "utf8");
  } catch (error) {
    process.stderr.write(`error: cannot read ${args.manifestPath}: ${(error as Error).message}\n`);
    process.exit(2);
  }
  if (raw === null) {
    process.stderr.write(`error: cannot read ${args.manifestPath}\n`);
    process.exit(2);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const report = reportForUnparseableJson((error as Error).message);
    if (args.format === "json") {
      emitJson(report);
    } else {
      emitText(report, args.manifestPath);
    }
    process.exit(1);
  }

  const report = validateManifestInput(parsed);
  if (args.format === "json") {
    emitJson(report);
  } else {
    emitText(report, args.manifestPath);
  }
  process.exit(report.valid ? 0 : 1);
}

main();
