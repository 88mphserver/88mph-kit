import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hostingManifestJsonSchemaText } from "../src/schema-doc";

describe("generated JSON Schema document (drift guard + shape)", () => {
  const committed = readFileSync(join(__dirname, "..", "schema", "hosting-manifest.v0.2.0.json"), "utf8");

  it("committed document matches a fresh emit from schema.ts byte-for-byte", () => {
    expect(committed).toBe(hostingManifestJsonSchemaText());
  });

  it("declares draft-07, an $id, closed objects everywhere except metadata.provenance, and the version const", () => {
    const document = JSON.parse(committed) as Record<string, unknown>;
    expect(document.$schema).toBe("http://json-schema.org/draft-07/schema#");
    expect(document.$id).toBe("https://88mphserver.dev/app-contract/schemas/hosting-manifest-0.2.0.json");

    const openObjects: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) {
        node.forEach((child, index) => walk(child, `${path}[${index}]`));
        return;
      }
      if (typeof node === "object" && node !== null) {
        if ((node as Record<string, unknown>).type === "object") {
          if ((node as Record<string, unknown>).additionalProperties !== false) {
            openObjects.push(path);
          }
        }
        for (const [key, child] of Object.entries(node)) {
          if (key === "properties" || key === "$defs") {
            if (typeof child === "object" && child !== null) {
              for (const [subKey, subVal] of Object.entries(child)) {
                walk(subVal, `${path}.${key}.${subKey}`);
              }
            }
          } else if (key === "items" || key === "oneOf") {
            walk(child, `${path}.${key}`);
          }
        }
      }
    };
    walk(document, "$");
    // ONLY metadata.provenance is permitted to be an open record bag.
    expect(openObjects).toEqual(["$.properties.metadata.properties.provenance"]);

    const manifestVersion = (document.properties as Record<string, Record<string, unknown>>)
      .manifestVersion;
    expect(manifestVersion?.const).toBe("0.2.0");
    expect(Object.keys(document.$defs as object)).toEqual(
      expect.arrayContaining([
        "commandBuildSpec",
        "dockerfileBuildSpec",
        "httpService",
        "workerService",
        "scheduledService",
        "databaseTargetSpec",
        "envVarDeclaration",
        "containerGroupSpec",
      ]),
    );
  });
});
