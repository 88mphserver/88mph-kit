import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateManifestInput } from "../src/validate";
import { MANIFEST_SCHEMA_VERSION, VALIDATOR_VERSION } from "../src/version";

const CLI_PATH = join(__dirname, "..", "dist", "cli.js");
const VALID_FIXTURE = join(__dirname, "fixtures", "valid-hosting.json");

function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function withTempFile(contents: string, run: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "app-contract-cli-"));
  const filePath = join(dir, "hosting.json");
  writeFileSync(filePath, contents, "utf8");
  try {
    run(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("CLI (built dist/cli.js)", () => {
  it("exits 0 and prints PASS for the valid fixture", () => {
    const result = runCli(["validate", VALID_FIXTURE]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PASS");
    expect(result.stdout).toContain(`hosting-manifest L1 validation (app-contract ${VALIDATOR_VERSION})`);
  });

  it("exits 1 for an invalid manifest, with errors on stdout", () => {
    withTempFile(JSON.stringify({ manifestVersion: "0.2.0" }), (filePath) => {
      const result = runCli(["validate", filePath]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("FAIL");
      expect(result.stdout).toContain("missing_required_field");
    });
  });

  it("exits 1 with json_parse_error for unparseable JSON", () => {
    withTempFile("{not json", (filePath) => {
      const result = runCli(["validate", filePath]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("json_parse_error");
    });
  });

  it("exits 2 for a missing file", () => {
    const result = runCli(["validate", "/nonexistent/path/hosting.json"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("cannot read");
  });

  it("exits 2 on unknown command and unknown flag", () => {
    expect(runCli(["frobnicate"]).status).toBe(2);
    expect(runCli(["validate", "--bogus"]).status).toBe(2);
    expect(runCli([]).status).toBe(2);
  });

  it("exits 0 and prints usage for --help", () => {
    const result = runCli(["--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage:");
  });

  it("--format json emits a report identical to the API's report", () => {
    const valid = JSON.parse(readFileSync(VALID_FIXTURE, "utf8")) as unknown;
    const apiReport = validateManifestInput(valid);
    const result = runCli(["validate", VALID_FIXTURE, "--format", "json"]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(apiReport);
  });

  it("version command prints validator and schema versions", () => {
    const result = runCli(["version"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`app-contract ${VALIDATOR_VERSION}`);
    expect(result.stdout).toContain(`hosting-manifest schema ${MANIFEST_SCHEMA_VERSION}`);
  });
});
