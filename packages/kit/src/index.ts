/**
 * @88mphserver/kit — public API.
 */

export { discoverProject } from "./discover.js";
export type {
  Confidence,
  DetectedItem,
  ConfirmationQuestion,
  DiscoveryResult,
  DiscoverOptions,
} from "./discover.js";
export { KIT_VERSION } from "./version.js";
export {
  validateManifestInput,
  reportForUnparseableJson,
  MANIFEST_SCHEMA_VERSION,
  VALIDATOR_VERSION,
} from "@88mphserver/app-contract";
export type { HostingManifest, ValidationReport, ValidationError } from "@88mphserver/app-contract";
