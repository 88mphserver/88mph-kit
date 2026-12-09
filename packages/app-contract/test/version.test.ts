import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VALIDATOR_VERSION, MANIFEST_SCHEMA_VERSION } from "../src/version";
import { SCHEMA_DOCUMENT_ID } from "../src/schema-doc";

describe("version identity", () => {
  it("VALIDATOR_VERSION equals package.json version (no drift)", () => {
    const packageJson = JSON.parse(
      readFileSync(join(__dirname, "..", "package.json"), "utf8"),
    ) as { version: string };
    expect(VALIDATOR_VERSION).toBe(packageJson.version);
    expect(MANIFEST_SCHEMA_VERSION).toBe("0.2.0");
  });

  it("schema document $id is pinned to the schema version", () => {
    expect(SCHEMA_DOCUMENT_ID).toBe(
      "https://88mphserver.dev/app-contract/schemas/hosting-manifest-0.2.0.json",
    );
  });
});
