/**
 * Error codes and the shared ValidationError shape. One home for the full
 * union so schema-engine, contract rules, and CLI-level codes compose without
 * casts.
 */

export type SchemaErrorCode =
  | "missing_required_field"
  | "unknown_field"
  | "type_mismatch"
  | "enum_mismatch"
  | "const_mismatch"
  | "pattern_mismatch"
  | "string_too_short"
  | "array_too_short"
  | "number_out_of_range"
  | "oneof_no_match"
  | "oneof_multiple_match";

export type ContractErrorCode =
  | "secret_value_in_manifest"
  | "secret_in_build_phase"
  | "secret_public_prefix"
  | "duplicate_service_name"
  | "duplicate_env_var_name"
  | "duplicate_database_target_name"
  | "duplicate_database_env_var"
  | "duplicate_container_name"
  | "duplicate_volume_name"
  | "unknown_service_reference"
  | "undeclared_env_var_reference"
  | "invalid_relative_path"
  | "service_assigned_multiple_containers"
  | "required_service_unassigned"
  | "separate_isolation_requires_reason"
  | "separate_isolation_colocated"
  | "external_service_in_container"
  | "deployment_database_without_database"
  | "embedded_db_missing_container_host"
  | "embedded_db_multiple_container_hosts"
  | "embedded_db_requires_single_replica"
  | "embedded_db_requires_durability"
  | "embedded_db_requires_recreate_rollout"
  | "rwo_volume_requires_single_replica"
  | "rwo_volume_requires_recreate_rollout"
  | "rwo_volume_spans_containers"
  | "scale_min_exceeds_max"
  | "sqlite_extensions_unsupported"
  | "sqlite_managed_unsupported"
  | "database_poll_unknown_target";

/** CLI-level: the file could not be parsed as JSON at all. */
export type ParseErrorCode = "json_parse_error";

export type ValidationErrorCode = SchemaErrorCode | ContractErrorCode | ParseErrorCode;

export interface ValidationError {
  path: string;
  code: ValidationErrorCode;
  message: string;
}
