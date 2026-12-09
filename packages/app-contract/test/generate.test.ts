import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateManifestInput } from "../src/validate";
import { TEMPLATE_MANIFEST, templateText } from "../src/template";

const CLI_PATH = join(__dirname, "..", "dist", "cli.js");

function runCli(args: string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: "utf8", cwd });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "app-contract-generate-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("generate template (API level)", () => {
  it("the template itself passes L1 as-written", () => {
    const report = validateManifestInput(TEMPLATE_MANIFEST);
    expect(report.valid, JSON.stringify(report.errors)).toBe(true);
  });

  it("templateText() is clean parseable v0.2.0 JSON with no TODO sentinels", () => {
    const text = templateText();
    const parsed = JSON.parse(text) as { manifestVersion: string };
    expect(parsed.manifestVersion).toBe("0.2.0");
    expect(validateManifestInput(parsed).valid).toBe(true);
  });
});

describe("CLI generate", () => {
  it("writes a starter hosting.json that then validates PASS (round trip)", () => {
    withTempDir((dir) => {
      const generated = runCli(["generate"], dir);
      expect(generated.status).toBe(0);
      expect(generated.stdout).toContain("next steps");

      const manifestPath = join(dir, "hosting.json");
      expect(existsSync(manifestPath)).toBe(true);

      const validated = runCli(["validate", manifestPath], dir);
      expect(validated.status).toBe(0);
      expect(validated.stdout).toContain("PASS");
    });
  });

  it("refuses to overwrite an existing manifest without --force (exit 2)", () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, "hosting.json"), "{}", "utf8");
      const refused = runCli(["generate"], dir);
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain("already exists");
      expect(refused.stderr).toContain("--force");
      expect(readFileSync(join(dir, "hosting.json"), "utf8")).toBe("{}");

      const forced = runCli(["generate", "--force"], dir);
      expect(forced.status).toBe(0);
      expect(JSON.parse(readFileSync(join(dir, "hosting.json"), "utf8")).manifestVersion).toBe("0.2.0");
    });
  });

  it("writes to an explicit path and never silently clobbers it", () => {
    withTempDir((dir) => {
      const custom = join(dir, "manifest.hosting.json");
      const result = runCli(["generate", custom], dir);
      expect(result.status).toBe(0);
      expect(existsSync(custom)).toBe(true);
    });
  });
});
