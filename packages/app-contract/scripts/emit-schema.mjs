import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hostingManifestJsonSchemaText } from "../dist/schema-doc.js";

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
const target = join(packageDir, "schema", "hosting-manifest.v0.2.0.json");
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, hostingManifestJsonSchemaText(), "utf8");
process.stdout.write(`wrote ${target}\n`);
