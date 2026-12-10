import { applyContractRules } from "./contract-rules.js";
import { canonicalize, sha256Hex } from "./canonical.js";
import type { ValidationError } from "./codes.js";
import { sortValidationErrors, validateAgainstSchema } from "./interpreter.js";
import { hostingManifestSchema } from "./schema.js";
import { MANIFEST_SCHEMA_VERSION, VALIDATOR_VERSION } from "./version.js";

export type { ValidationError } from "./codes.js";

export interface ValidationReport {
  /** Validator (package) version that produced this report. */
  validatorVersion: string;
  /** manifestVersion declared in the input, when present and a string. */
  manifestVersion: string | null;
  /** True iff the manifest is schema-valid against hosting-manifest v0.2.0. */
  valid: boolean;
  errorCount: number;
  errors: ValidationError[];
  /** SHA-256 over the CANONICAL JSON of the parsed input (formatting-independent). */
  inputSha256: string | null;
  /** SHA-256 over the canonical JSON of this report without outputHash itself. */
  outputHash: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readManifestVersion(input: unknown): string | null {
  if (isPlainObject(input) && typeof input.manifestVersion === "string") {
    return input.manifestVersion;
  }
  return null;
}

/**
 * Merge structural and contract errors. Where the secret-value rule fired for
 * an exact path, its message replaces the generic unknown_field error for that
 * same path (one violation, one precise error).
 */
function mergeErrors(
  structural: ValidationError[],
  contract: ValidationError[],
): ValidationError[] {
  const secretValuePaths = new Set(
    contract.filter((error) => error.code === "secret_value_in_manifest").map((error) => error.path),
  );
  const filtered = structural.filter(
    (error) => !(error.code === "unknown_field" && secretValuePaths.has(error.path)),
  );
  return sortValidationErrors([...filtered, ...contract]);
}

function assembleReport(
  errors: readonly ValidationError[],
  inputSha256: string | null,
  manifestVersion: string | null,
): ValidationReport {
  const base = {
    validatorVersion: VALIDATOR_VERSION,
    manifestVersion,
    valid: errors.length === 0,
    errorCount: errors.length,
    errors: sortValidationErrors(errors),
    inputSha256,
  };
  return { ...base, outputHash: sha256Hex(canonicalize(base)) };
}

/**
 * L1 validation: pure, offline, deterministic. Same input + same validator
 * version = byte-identical report, including outputHash.
 */
export function validateManifestInput(input: unknown): ValidationReport {
  const structural = validateAgainstSchema(input, hostingManifestSchema);
  const contract = applyContractRules(input);
  const errors = mergeErrors(structural, contract);
  return assembleReport(errors, sha256Hex(canonicalize(input)), readManifestVersion(input));
}

/** Report for inputs that never reached schema validation (unparseable JSON). */
export function reportForUnparseableJson(parseErrorMessage: string): ValidationReport {
  const error: ValidationError = {
    path: "$",
    code: "json_parse_error",
    message: `File is not valid JSON: ${parseErrorMessage}`,
  };
  return assembleReport([error], null, null);
}

/** The manifest schema version this validator understands. */
export const SCHEMA_VERSION = MANIFEST_SCHEMA_VERSION;
