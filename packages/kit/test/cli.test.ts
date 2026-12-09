import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KIT_VERSION } from "../src/version";

const CLI_PATH = join(__dirname, "..", "dist", "cli.js");

function runCli(args: string[], cwd?: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: "utf8", cwd });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "88mph-kit-cli-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("88mph-kit CLI", () => {
  it("prints version info cleanly", () => {
    const res = runCli(["version"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain(`88mph-kit ${KIT_VERSION}`);
    expect(res.stdout).toContain("hosting-manifest schema 0.2.0");
  });

  it("discover --write --json emits valid hosting.json, guards overwrite without --force, and round-trips validate --json", () => {
    withTempDir((dir) => {
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "cli-demo", scripts: { build: "tsc", start: "node dist/index.js" } }),
      );
      writeFileSync(join(dir, "package-lock.json"), "{}");

      const d1 = runCli(["discover", dir, "--write", "--json"]);
      expect(d1.status).toBe(0);
      const parsed = JSON.parse(d1.stdout) as { validation: { valid: boolean }; writtenPath: string };
      expect(parsed.validation.valid).toBe(true);
      expect(existsSync(join(dir, "hosting.json"))).toBe(true);

      // Overwrite without --force exits 2
      const dRefused = runCli(["discover", dir, "--write"]);
      expect(dRefused.status).toBe(2);
      expect(dRefused.stderr).toContain("already exists");

      // Overwrite with --force exits 0
      const dForced = runCli(["discover", dir, "--write", "--force"]);
      expect(dForced.status).toBe(0);

      // Round-trip validate --json exits 0
      const v = runCli(["validate", join(dir, "hosting.json"), "--json"]);
      expect(v.status).toBe(0);
      expect(JSON.parse(v.stdout).valid).toBe(true);
    });
  });

  it("validate exits 1 on invalid manifest and 2 on missing file", () => {
    withTempDir((dir) => {
      const bad = join(dir, "bad.json");
      writeFileSync(bad, JSON.stringify({ manifestVersion: "0.2.0" }));
      const vBad = runCli(["validate", bad, "--json"]);
      expect(vBad.status).toBe(1);
      expect(JSON.parse(vBad.stdout).valid).toBe(false);
    });

    const vMissing = runCli(["validate", "/nonexistent/hosting.json"]);
    expect(vMissing.status).toBe(2);
  });

  it("reads default hosting.json in cwd when no path passed to validate", () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "cwd-app", scripts: { start: "node app.js" } }));
      expect(runCli(["discover", ".", "--write"], dir).status).toBe(0);
      const v = runCli(["validate"], dir);
      expect(v.status).toBe(0);
      expect(v.stdout).toContain("PASS");
      expect(readFileSync(join(dir, "hosting.json"), "utf8")).toContain('"manifestVersion": "0.2.0"');
    });
  });
});
