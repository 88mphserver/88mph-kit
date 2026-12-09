/**
 * Strict validator for the hosting-manifest schema subset.
 *
 * This is a deliberately tiny interpreter for exactly the schema language
 * schema.ts uses — no dependencies, no network, no side effects, so the L1
 * verdict is a pure function of (manifest, validator version). Two guarantees
 * are structural:
 *
 * 1. CLOSED OBJECTS. Every object node rejects properties it does not declare
 *    (unknown_field, naming the key). There is no "additionalProperties: true"
 *    anywhere and the engine cannot express it.
 * 2. DETERMINISTIC OUTPUT. Errors are sorted by (path, code, message) with
 *    plain code-unit comparison — never locale-sensitive — and messages
 *    contain nothing environmental (no timestamps, paths, or randomness).
 */

import {
  MANIFEST_VERSION,
  type ArrayNode,
  type IntegerNode,
  type ObjectNode,
  type OneOfNode,
  type SchemaNode,
  type SchemaRoot,
  type StringNode,
} from "./schema.js";
import type { SchemaErrorCode, ValidationError } from "./codes.js";

export type { SchemaErrorCode, ValidationError } from "./codes.js";

interface CompiledPattern {
  source: string;
  regexp: RegExp;
}

const patternCache = new Map<string, CompiledPattern>();

function compiledPattern(source: string): CompiledPattern {
  let entry = patternCache.get(source);
  if (!entry) {
    entry = { source, regexp: new RegExp(source) };
    patternCache.set(source, entry);
  }
  return entry;
}

export function sortValidationErrors<T extends { path: string; code: string; message: string }>(
  errors: readonly T[],
): T[] {
  return [...errors].sort((a, b) => {
    if (a.path !== b.path) return a.path < b.path ? -1 : 1;
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    if (a.message !== b.message) return a.message < b.message ? -1 : 1;
    return 0;
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonTypeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function resolveRef(ref: string, root: SchemaRoot): SchemaNode {
  const prefix = "#/$defs/";
  if (!ref.startsWith(prefix)) {
    throw new Error(`Unsupported $ref (schema bug, not input error): ${ref}`);
  }
  const name = ref.slice(prefix.length);
  const target = root.$defs?.[name];
  if (!target) {
    throw new Error(`Unresolvable $ref (schema bug, not input error): ${ref}`);
  }
  return target;
}

function branchLabel(node: SchemaNode, index: number): string {
  const title = "title" in node && node.title ? node.title : undefined;
  return title ?? `shape ${index + 1}`;
}

function firstErrorSummary(errors: readonly ValidationError[]): string {
  const sorted = sortValidationErrors(errors);
  const first = sorted[0];
  return first ? `${first.code}: ${first.message}` : "no error";
}

function validateNode(
  value: unknown,
  node: SchemaNode,
  path: string,
  errors: ValidationError[],
  root: SchemaRoot,
): void {
  if ("$ref" in node) {
    validateNode(value, resolveRef(node.$ref, root), path, errors, root);
    return;
  }

  if ("oneOf" in node) {
    validateOneOf(value, node, path, errors, root);
    return;
  }

  switch (node.type) {
    case "object":
      validateObject(value, node, path, errors, root);
      return;
    case "record":
      if (!isPlainObject(value)) {
        errors.push({
          path,
          code: "type_mismatch",
          message: `Expected object at ${path}, received ${jsonTypeName(value)}`,
        });
      }
      return;
    case "array":
      validateArray(value, node, path, errors, root);
      return;
    case "string":
      validateString(value, node, path, errors);
      return;
    case "integer":
      validateInteger(value, node, path, errors);
      return;
    case "boolean":
      if (typeof value !== "boolean") {
        errors.push({
          path,
          code: "type_mismatch",
          message: `Expected boolean at ${path}, received ${jsonTypeName(value)}`,
        });
      }
      return;
  }
}

function validateObject(
  value: unknown,
  node: ObjectNode,
  path: string,
  errors: ValidationError[],
  root: SchemaRoot,
): void {
  if (!isPlainObject(value)) {
    errors.push({
      path,
      code: "type_mismatch",
      message: `Expected object at ${path}, received ${jsonTypeName(value)}`,
    });
    return;
  }

  for (const key of node.required ?? []) {
    if (!(key in value)) {
      errors.push({
        path: `${path}.${key}`,
        code: "missing_required_field",
        message: `Required field "${key}" is missing.`,
      });
    }
  }

  for (const [key, childNode] of Object.entries(node.properties)) {
    if (key in value) {
      validateNode(value[key], childNode, `${path}.${key}`, errors, root);
    }
  }

  for (const key of Object.keys(value)) {
    if (!(key in node.properties)) {
      errors.push({
        path: `${path}.${key}`,
        code: "unknown_field",
        message: `Unknown field "${key}" is not allowed at ${path} in hosting-manifest v${MANIFEST_VERSION} (strict: unknown fields are rejected; extensions require a manifestVersion bump).`,
      });
    }
  }
}

function validateArray(
  value: unknown,
  node: ArrayNode,
  path: string,
  errors: ValidationError[],
  root: SchemaRoot,
): void {
  if (!Array.isArray(value)) {
    errors.push({
      path,
      code: "type_mismatch",
      message: `Expected array at ${path}, received ${jsonTypeName(value)}`,
    });
    return;
  }
  if (node.minItems !== undefined && value.length < node.minItems) {
    errors.push({
      path,
      code: "array_too_short",
      message: `Array at ${path} must contain at least ${node.minItems} item(s), received ${value.length}.`,
    });
  }
  value.forEach((item, index) => {
    validateNode(item, node.items, `${path}[${index}]`, errors, root);
  });
}

function validateString(
  value: unknown,
  node: StringNode,
  path: string,
  errors: ValidationError[],
): void {
  if (typeof value !== "string") {
    errors.push({
      path,
      code: "type_mismatch",
      message: `Expected string at ${path}, received ${jsonTypeName(value)}`,
    });
    return;
  }
  if (node.const !== undefined) {
    if (value !== node.const) {
      errors.push({
        path,
        code: "const_mismatch",
        message: `Value at ${path} must be exactly "${node.const}", received "${value}".`,
      });
    }
    return;
  }
  if (node.enum !== undefined) {
    if (!node.enum.includes(value)) {
      errors.push({
        path,
        code: "enum_mismatch",
        message: `Value at ${path} must be one of: ${node.enum.join(", ")}; received "${value}".`,
      });
    }
    return;
  }
  if (node.minLength !== undefined && value.length < node.minLength) {
    errors.push({
      path,
      code: "string_too_short",
      message: `String at ${path} must be at least ${node.minLength} character(s), received ${value.length}.`,
    });
    return;
  }
  if (node.pattern !== undefined) {
    const { source, regexp } = compiledPattern(node.pattern);
    if (!regexp.test(value)) {
      errors.push({
        path,
        code: "pattern_mismatch",
        message: `Value at ${path} must match pattern ${source}; received "${value}".`,
      });
    }
  }
}

function validateInteger(
  value: unknown,
  node: IntegerNode,
  path: string,
  errors: ValidationError[],
): void {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    errors.push({
      path,
      code: "type_mismatch",
      message: `Expected integer at ${path}, received ${jsonTypeName(value)}`,
    });
    return;
  }
  const belowMin = node.minimum !== undefined && value < node.minimum;
  const aboveMax = node.maximum !== undefined && value > node.maximum;
  if (belowMin || aboveMax) {
    errors.push({
      path,
      code: "number_out_of_range",
      message: `Integer at ${path} must be between ${node.minimum ?? "-infinity"} and ${node.maximum ?? "infinity"}, received ${value}.`,
    });
  }
}

function validateOneOf(
  value: unknown,
  node: OneOfNode,
  path: string,
  errors: ValidationError[],
  root: SchemaRoot,
): void {
  if (node.discriminator && isPlainObject(value)) {
    const propertyName = node.discriminator.propertyName;
    const discriminatorValue = value[propertyName];
    if (typeof discriminatorValue === "string") {
      const candidates: SchemaNode[] = [];
      const allowedValues: string[] = [];
      node.oneOf.forEach((branch, index) => {
        const resolved = "$ref" in branch ? resolveRef(branch.$ref, root) : branch;
        if (!("type" in resolved) || resolved.type !== "object") {
          throw new Error(`Discriminator branches must be objects (schema bug): branch ${index + 1}`);
        }
        const property = resolved.properties[propertyName];
        if (!property || !("type" in property) || property.type !== "string") {
          return;
        }
        if (property.const !== undefined) {
          allowedValues.push(property.const);
          if (property.const === discriminatorValue) {
            candidates.push(resolved);
          }
        } else if (property.enum) {
          allowedValues.push(...property.enum);
          if (property.enum.includes(discriminatorValue)) {
            candidates.push(resolved);
          }
        }
      });
      const uniqueAllowed = [...new Set(allowedValues)];
      const selected = candidates[0];
      if (candidates.length === 1 && selected) {
        validateNode(value, selected, path, errors, root);
        return;
      }
      if (candidates.length === 0 && uniqueAllowed.length > 0) {
        errors.push({
          path: `${path}.${propertyName}`,
          code: "enum_mismatch",
          message: `Value at ${path}.${propertyName} must be one of: ${uniqueAllowed.join(", ")}; received "${discriminatorValue}".`,
        });
        return;
      }
      // Ambiguous candidates (or no branch declares the property): fall
      // through to plain oneOf evaluation, which reports the ambiguity.
    }
  }

  const branchErrors = node.oneOf.map((branch) => {
    const scratch: ValidationError[] = [];
    validateNode(value, branch, path, scratch, root);
    return scratch;
  });
  const matchCount = branchErrors.filter((branch) => branch.length === 0).length;

  if (matchCount === 1) {
    return;
  }

  const labels = node.oneOf.map((branch, index) => branchLabel(branch, index));
  if (matchCount === 0) {
    const perBranch = node.oneOf
      .map((branch, index) => `[${labels[index]}] ${firstErrorSummary(branchErrors[index] ?? [])}`)
      .join("; ");
    errors.push({
      path,
      code: "oneof_no_match",
      message: `Value at ${path} matches none of the allowed shapes (${labels.join(", ")}). First error per shape: ${perBranch}.`,
    });
  } else {
    errors.push({
      path,
      code: "oneof_multiple_match",
      message: `Value at ${path} ambiguously matches ${matchCount} of the allowed shapes (${labels.join(", ")}); exactly one must match.`,
    });
  }
}

export function validateAgainstSchema(input: unknown, root: SchemaRoot): ValidationError[] {
  const errors: ValidationError[] = [];
  validateNode(input, root, "$", errors, root);
  return sortValidationErrors(errors);
}
