import { createHash } from "node:crypto";

/**
 * Canonical JSON: object keys sorted recursively (plain code-unit order),
 * arrays in order, no insignificant whitespace. Two manifests that differ only
 * in key order or formatting canonicalize identically, so inputSha256 and
 * outputHash are semantic, not byte-level.
 */
export function canonicalize(value: unknown): string {
  return serialize(value);
}

function serialize(value: unknown): string {
  if (value === null || typeof value === "string") {
    return JSON.stringify(value) ?? "null";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => serialize(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    const body = keys
      .map((key) => `${JSON.stringify(key)}:${serialize((value as Record<string, unknown>)[key])}`)
      .join(",");
    return `{${body}}`;
  }
  // JSON.parse cannot produce undefined/functions/symbols; guard anyway so the
  // function stays total and honest.
  throw new Error(`Cannot canonicalize non-JSON value: ${typeof value}`);
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
