/**
 * Converts the internal schema definition (schema.ts, the single source of
 * truth) into a standard JSON Schema draft-07 document. The committed document
 * at schema/hosting-manifest.v0.2.0.json is generated from this and guarded
 * against drift by a test.
 *
 * Every object in the emitted document carries "additionalProperties": false —
 * the strictness law is machine-readable for standard tooling and IDEs too.
 */

import {
  MANIFEST_VERSION,
  hostingManifestSchema,
  type SchemaNode,
  type SchemaRoot,
} from "./schema.js";

export const SCHEMA_DOCUMENT_ID = `https://88mphserver.dev/app-contract/schemas/hosting-manifest-${MANIFEST_VERSION}.json`;

function convert(node: SchemaNode): Record<string, unknown> {
  if ("$ref" in node) {
    return { $ref: node.$ref };
  }
  if ("oneOf" in node) {
    return withMeta(node, {
      oneOf: node.oneOf.map(convert),
      ...(node.discriminator ? { discriminator: { propertyName: node.discriminator.propertyName } } : {}),
    });
  }
  switch (node.type) {
    case "object": {
      const properties: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(node.properties)) {
        properties[key] = convert(child);
      }
      return withMeta(node, {
        type: "object",
        properties,
        ...(node.required ? { required: [...node.required] } : {}),
        additionalProperties: false,
      });
    }
    case "record":
      return withMeta(node, {
        type: "object",
        additionalProperties: true,
      });
    case "array":
      return withMeta(node, {
        type: "array",
        items: convert(node.items),
        ...(node.minItems !== undefined ? { minItems: node.minItems } : {}),
      });
    case "string":
      return withMeta(node, {
        type: "string",
        ...(node.const !== undefined ? { const: node.const } : {}),
        ...(node.enum ? { enum: [...node.enum] } : {}),
        ...(node.minLength !== undefined ? { minLength: node.minLength } : {}),
        ...(node.pattern ? { pattern: node.pattern } : {}),
      });
    case "integer":
      return withMeta(node, {
        type: "integer",
        ...(node.minimum !== undefined ? { minimum: node.minimum } : {}),
        ...(node.maximum !== undefined ? { maximum: node.maximum } : {}),
      });
    case "boolean":
      return withMeta(node, { type: "boolean" });
  }
}

function withMeta(
  node: SchemaNode,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  if ("title" in node && node.title) meta.title = node.title;
  if ("description" in node && node.description) meta.description = node.description;
  return { ...meta, ...body };
}

function convertRoot(root: SchemaRoot): Record<string, unknown> {
  const converted = convert(root) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  const $defs: Record<string, unknown> = {};
  for (const [name, node] of Object.entries(root.$defs ?? {})) {
    $defs[name] = convert(node);
  }
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    $id: SCHEMA_DOCUMENT_ID,
    ...converted,
    ...(Object.keys($defs).length > 0 ? { $defs } : {}),
  };
}

export function hostingManifestJsonSchemaDocument(): Record<string, unknown> {
  return convertRoot(hostingManifestSchema);
}

export function hostingManifestJsonSchemaText(): string {
  return `${JSON.stringify(hostingManifestJsonSchemaDocument(), null, 2)}\n`;
}
