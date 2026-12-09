/**
 * @88mphserver/app-contract — public API.
 *
 * THE single authority for the 88mph hosting contract (v0.2.0). Consumers:
 * apps (self-validate), @88mphserver/kit (discover + validate CLI), and the
 * 88mph platform (intake, as a dependency — never file-copied).
 */

export {
  validateManifestInput,
  reportForUnparseableJson,
  SCHEMA_VERSION,
} from "./validate.js";
export type { ValidationReport, ValidationError } from "./validate.js";
export type {
  SchemaErrorCode,
  ContractErrorCode,
  ParseErrorCode,
  ValidationErrorCode,
} from "./codes.js";
export { canonicalize, sha256Hex } from "./canonical.js";
export { VALIDATOR_VERSION, MANIFEST_SCHEMA_VERSION } from "./version.js";
export { TEMPLATE_MANIFEST, templateText } from "./template.js";
export { hostingManifestSchema, PATTERNS, MANIFEST_VERSION } from "./schema.js";
export {
  hostingManifestJsonSchemaDocument,
  hostingManifestJsonSchemaText,
  SCHEMA_DOCUMENT_ID,
} from "./schema-doc.js";
export type {
  HostingManifest,
  BuildSpec,
  CommandBuildSpec,
  DockerfileBuildSpec,
  BuildStrategy,
  RuntimeLanguage,
  ContainerArch,
  Service,
  HttpService,
  HttpRoute,
  RouteAccessMode,
  HttpMethod,
  WorkerService,
  WorkerTrigger,
  ScheduledService,
  ServiceIsolation,
  ShutdownSignal,
  DatabaseSpec,
  DatabaseTarget,
  DatabaseEngine,
  DatabasePlacement,
  IdentitySpec,
  IdentityMode,
  IdentityMechanism,
  EnvVarDeclaration,
  EnvVarKind,
  EnvVarPhase,
  StorageSpec,
  StorageVolume,
  VolumeAccessMode,
  TelemetrySpec,
  LogFormat,
  OtelProtocol,
  VerificationSpec,
  SmokeAuthMode,
  ManifestMetadata,
  DeploymentPlan,
  DeploymentDatabasePlan,
  ContainerGroup,
  ContainerSize,
  ContainerSizePreset,
  RolloutStrategy,
} from "./types.js";
