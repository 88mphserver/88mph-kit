import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalize, sha256Hex } from "../src/canonical";
import { validateManifestInput } from "../src/validate";
import { VALIDATOR_VERSION } from "../src/version";

const validManifest = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "valid-hosting.json"), "utf8"),
) as Record<string, unknown>;

describe("determinism (same input + validator version = identical output hash)", () => {
  it("produces byte-identical reports on repeated validation", () => {
    const first = validateManifestInput(validManifest);
    const second = validateManifestInput(validManifest);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.outputHash).toBe(second.outputHash);
  });

  it("produces identical outputHash for a semantically identical manifest with reordered keys", () => {
    const first = validateManifestInput(validManifest);
    const reordered = Object.fromEntries(Object.entries(validManifest).reverse());
    const second = validateManifestInput(reordered);
    expect(second.inputSha256).toBe(first.inputSha256);
    expect(second.outputHash).toBe(first.outputHash);
    expect(second.valid).toBe(first.valid);
  });

  it("changes the outputHash when the input changes", () => {
    const first = validateManifestInput(validManifest);
    const modified = structuredClone(validManifest) as Record<string, unknown>;
    (modified.metadata as Record<string, unknown>).appName = "changed-app";
    const second = validateManifestInput(modified);
    expect(second.outputHash).not.toBe(first.outputHash);
    expect(second.inputSha256).not.toBe(first.inputSha256);
  });

  it("binds the validator version into the report identity", () => {
    const report = validateManifestInput(validManifest);
    const hashed = { ...report } as Partial<typeof report>;
    delete hashed.outputHash;
    expect(report.outputHash).toBe(sha256Hex(canonicalize(hashed)));
    expect(report.validatorVersion).toBe(VALIDATOR_VERSION);
  });

  it("gives invalid manifests deterministic hashes too", () => {
    const broken = structuredClone(validManifest);
    delete broken.build;
    const first = validateManifestInput(broken);
    const second = validateManifestInput(structuredClone(broken));
    expect(first.outputHash).toBe(second.outputHash);
    expect(first.valid).toBe(false);
  });
});

describe("canonical JSON", () => {
  it("sorts object keys recursively and ignores formatting", () => {
    expect(canonicalize({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[2,{"y":2,"z":1}]},"b":1}',
    );
  });

  it("distinguishes types that JSON.stringify would conflate", () => {
    expect(canonicalize({ a: 1 })).not.toBe(canonicalize({ a: "1" }));
    expect(canonicalize({ a: 1 })).not.toBe(canonicalize({ a: true }));
  });
});
