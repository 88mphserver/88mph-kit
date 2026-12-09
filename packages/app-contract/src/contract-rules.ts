/**
 * Cross-field contract rules that exist BEYOND structural schema shape.
 * Pure, offline, deterministic, like everything in L1.
 */

import type { ValidationError } from "./codes.js";

export type { ContractErrorCode } from "./codes.js";

const SECRET_VALUE_KEYS: ReadonlySet<string> = new Set([
  "value",
  "val",
  "secretValue",
  "defaultValue",
  "default",
  "example",
  "exampleValue",
  "sample",
]);

const BROWSER_PUBLIC_PREFIXES = ["NEXT_PUBLIC_", "VITE_"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function labelOf(entry: Record<string, unknown>, index: number): string {
  return typeof entry.name === "string" && entry.name.length > 0 ? entry.name : `entry #${index}`;
}

function isSafeRelativePath(value: string): boolean {
  if (value.length === 0) return false;
  if (value.startsWith("/") || value.startsWith("\\")) return false;
  if (/^[a-zA-Z]:/.test(value)) return false;
  const segments = value.split(/[\\/]+/);
  return !segments.includes("..");
}

function checkBuildPaths(build: unknown, basePath: string, errors: ValidationError[]): void {
  if (!isPlainObject(build)) return;
  for (const key of ["dockerfile", "context", "workdir"] as const) {
    const val = build[key];
    if (typeof val === "string" && !isSafeRelativePath(val)) {
      errors.push({
        path: `${basePath}.${key}`,
        code: "invalid_relative_path",
        message: `Path "${val}" at ${basePath}.${key} must be a relative path staying within the source root (no leading "/" or ".." segments).`,
      });
    }
  }
}

export function applyContractRules(input: unknown): ValidationError[] {
  const errors: ValidationError[] = [];
  if (!isPlainObject(input)) {
    return errors;
  }

  // 0. Build paths stay within source root
  checkBuildPaths(input.build, "$.build", errors);

  // 1. Services: unique names + isolation rules + per-service build paths
  const declaredServices = new Map<
    string,
    { index: number; isolation: string; optional: boolean }
  >();
  const services = input.services;
  if (Array.isArray(services)) {
    services.forEach((service, index) => {
      if (!isPlainObject(service)) return;
      checkBuildPaths(service.build, `$.services[${index}].build`, errors);

      const name = service.name;
      const isolation = typeof service.isolation === "string" ? service.isolation : "colocatable";
      const optional = service.optional === true;

      if (typeof name === "string" && name.length > 0) {
        const existing = declaredServices.get(name);
        if (existing !== undefined) {
          errors.push({
            path: `$.services[${index}].name`,
            code: "duplicate_service_name",
            message: `Duplicate service name "${name}" (also declared at $.services[${existing.index}]); service names must be unique.`,
          });
        } else {
          declaredServices.set(name, { index, isolation, optional });
        }
      }

      if (isolation === "separate") {
        const reason = service.isolationReason;
        if (typeof reason !== "string" || reason.trim().length === 0) {
          errors.push({
            path: `$.services[${index}].isolationReason`,
            code: "separate_isolation_requires_reason",
            message: `Service "${labelOf(service, index)}" sets isolation "separate" and must provide a non-empty isolationReason.`,
          });
        }
      }
    });
  }

  // 2. Env vars: uniqueness, consumer refs, secret hygiene
  const declaredEnvVars = new Set<string>();
  const env = input.env;
  if (isPlainObject(env) && Array.isArray(env.vars)) {
    const seenEnvNames = new Map<string, number>();
    env.vars.forEach((entry, index) => {
      if (!isPlainObject(entry)) return;
      const name = entry.name;
      const kind = entry.kind;

      if (typeof name === "string" && name.length > 0) {
        const prev = seenEnvNames.get(name);
        if (prev !== undefined) {
          errors.push({
            path: `$.env.vars[${index}].name`,
            code: "duplicate_env_var_name",
            message: `Duplicate env var "${name}" (also declared at $.env.vars[${prev}]); declare each variable once and list all consumers.`,
          });
        } else {
          seenEnvNames.set(name, index);
          declaredEnvVars.add(name);
        }
      }

      if (Array.isArray(entry.consumers)) {
        entry.consumers.forEach((consumer, cIdx) => {
          if (typeof consumer === "string" && !declaredServices.has(consumer)) {
            errors.push({
              path: `$.env.vars[${index}].consumers[${cIdx}]`,
              code: "unknown_service_reference",
              message: `Env var "${labelOf(entry, index)}" references unknown service "${consumer}".`,
            });
          }
        });
      }

      if (kind === "secret") {
        for (const key of Object.keys(entry)) {
          if (SECRET_VALUE_KEYS.has(key)) {
            errors.push({
              path: `$.env.vars[${index}].${key}`,
              code: "secret_value_in_manifest",
              message: `Secret "${labelOf(entry, index)}" carries a value in the manifest (field "${key}"). Secrets are name-only declarations and must never include values or defaults in hosting.json.`,
            });
          }
        }
        if (Array.isArray(entry.phases) && entry.phases.includes("build")) {
          errors.push({
            path: `$.env.vars[${index}].phases`,
            code: "secret_in_build_phase",
            message: `Secret "${labelOf(entry, index)}" cannot be used in the "build" phase; secrets are injected at install or runtime only.`,
          });
        }
        if (typeof name === "string") {
          for (const prefix of BROWSER_PUBLIC_PREFIXES) {
            if (name.startsWith(prefix)) {
              errors.push({
                path: `$.env.vars[${index}].name`,
                code: "secret_public_prefix",
                message: `Secret "${name}" uses browser-public prefix "${prefix}"; browser-exposed variables must not be secrets (use kind "public" or rename to a server-only env var).`,
              });
            }
          }
        }
      }
    });
  }

  // 3. Database: targets uniqueness, envVar uniqueness & declaration, consumer refs, SQLite constraints
  const declaredDbTargets = new Set<string>();
  const database = input.database;
  const hasDatabase = isPlainObject(database);
  const dbEngine = hasDatabase && typeof database.engine === "string" ? database.engine : undefined;

  if (hasDatabase) {
    if (dbEngine === "sqlite" && Array.isArray(database.extensions) && database.extensions.length > 0) {
      errors.push({
        path: "$.database.extensions",
        code: "sqlite_extensions_unsupported",
        message: `SQLite does not support PostgreSQL extensions (${database.extensions.join(", ")}); remove database.extensions or switch engine to "postgres".`,
      });
    }

    const targets = database.targets;
    if (Array.isArray(targets)) {
      const seenTargets = new Map<string, number>();
      const seenDbEnvVars = new Map<string, { index: number; shared: boolean }>();

      targets.forEach((target, tIdx) => {
        if (!isPlainObject(target)) return;
        const name = target.name;
        if (typeof name === "string" && name.length > 0) {
          const prev = seenTargets.get(name);
          if (prev !== undefined) {
            errors.push({
              path: `$.database.targets[${tIdx}].name`,
              code: "duplicate_database_target_name",
              message: `Duplicate database target "${name}" (also declared at $.database.targets[${prev}]).`,
            });
          } else {
            seenTargets.set(name, tIdx);
            declaredDbTargets.add(name);
          }
        }

        const envVar = target.envVar;
        const shared = target.sharedConnection === true;
        if (typeof envVar === "string" && envVar.length > 0) {
          const prevEnv = seenDbEnvVars.get(envVar);
          if (prevEnv !== undefined && !(prevEnv.shared && shared)) {
            errors.push({
              path: `$.database.targets[${tIdx}].envVar`,
              code: "duplicate_database_env_var",
              message: `Database target "${labelOf(target, tIdx)}" reuses connection variable "${envVar}" (also used at $.database.targets[${prevEnv.index}]); use distinct envVars or set sharedConnection: true on both.`,
            });
          } else if (prevEnv === undefined) {
            seenDbEnvVars.set(envVar, { index: tIdx, shared });
          }
          if (!declaredEnvVars.has(envVar)) {
            errors.push({
              path: `$.database.targets[${tIdx}].envVar`,
              code: "undeclared_env_var_reference",
              message: `Database target "${labelOf(target, tIdx)}" references envVar "${envVar}", which is not declared in $.env.vars[].`,
            });
          }
        }

        if (Array.isArray(target.consumers)) {
          target.consumers.forEach((consumer, cIdx) => {
            if (typeof consumer === "string" && !declaredServices.has(consumer)) {
              errors.push({
                path: `$.database.targets[${tIdx}].consumers[${cIdx}]`,
                code: "unknown_service_reference",
                message: `Database target "${labelOf(target, tIdx)}" references unknown service "${consumer}".`,
              });
            }
          });
        }
      });
    }
  }

  // 3b. Check worker database-poll target references
  if (Array.isArray(services)) {
    services.forEach((service, index) => {
      if (!isPlainObject(service) || service.kind !== "worker") return;
      const trigger = service.trigger;
      if (isPlainObject(trigger) && trigger.kind === "database-poll" && typeof trigger.target === "string") {
        if (!declaredDbTargets.has(trigger.target)) {
          errors.push({
            path: `$.services[${index}].trigger.target`,
            code: "database_poll_unknown_target",
            message: `Worker "${labelOf(service, index)}" polls unknown database target "${trigger.target}"; declare it under database.targets[].`,
          });
        }
      }
    });
  }

  // 4. Storage: objectStorage envVar checks + volumes uniqueness, consumer refs, RWO tracking
  const rwoVolumes: Array<{ name: string; index: number; consumers: string[] }> = [];
  const rwoServices = new Set<string>();
  const storage = input.storage;
  if (isPlainObject(storage)) {
    const objStorage = storage.objectStorage;
    if (isPlainObject(objStorage)) {
      for (const field of ["envVar", "publicBaseUrlEnvVar"] as const) {
        const ref = objStorage[field];
        if (typeof ref === "string" && ref.length > 0 && !declaredEnvVars.has(ref)) {
          errors.push({
            path: `$.storage.objectStorage.${field}`,
            code: "undeclared_env_var_reference",
            message: `storage.objectStorage.${field} references "${ref}", which is not declared in $.env.vars[].`,
          });
        }
      }
    }

    if (Array.isArray(storage.volumes)) {
      const seenVolumes = new Map<string, number>();
      storage.volumes.forEach((vol, vIdx) => {
        if (!isPlainObject(vol)) return;
        const name = vol.name;
        if (typeof name === "string" && name.length > 0) {
          const prev = seenVolumes.get(name);
          if (prev !== undefined) {
            errors.push({
              path: `$.storage.volumes[${vIdx}].name`,
              code: "duplicate_volume_name",
              message: `Duplicate storage volume name "${name}" (also declared at $.storage.volumes[${prev}]).`,
            });
          } else {
            seenVolumes.set(name, vIdx);
          }
        }
        const validConsumers: string[] = [];
        if (Array.isArray(vol.consumers)) {
          vol.consumers.forEach((consumer, cIdx) => {
            if (typeof consumer === "string") {
              if (!declaredServices.has(consumer)) {
                errors.push({
                  path: `$.storage.volumes[${vIdx}].consumers[${cIdx}]`,
                  code: "unknown_service_reference",
                  message: `Volume "${labelOf(vol, vIdx)}" references unknown service "${consumer}".`,
                });
              } else {
                validConsumers.push(consumer);
                if (vol.access === "read-write-once") {
                  rwoServices.add(consumer);
                }
              }
            }
          });
        }
        if (vol.access === "read-write-once" && validConsumers.length > 0) {
          rwoVolumes.push({ name: labelOf(vol, vIdx), index: vIdx, consumers: validConsumers });
        }
      });
    }
  }

  // 5. Deployment plan: database placement + container packing + scaling/durability invariants
  const deployment = input.deployment;
  if (isPlainObject(deployment)) {
    const deployDb = deployment.database;
    const dbPlacement = isPlainObject(deployDb) && typeof deployDb.placement === "string" ? deployDb.placement : undefined;

    const containers = deployment.containers;
    const anyIncludeEmbeddedDb =
      Array.isArray(containers) &&
      containers.some((g) => isPlainObject(g) && g.includeEmbeddedDb === true);
    const isEmbeddedDb =
      dbPlacement === "embedded" ||
      (dbEngine === "sqlite" && dbPlacement !== "external") ||
      anyIncludeEmbeddedDb;

    if ((isEmbeddedDb || dbPlacement === "managed") && !hasDatabase) {
      errors.push({
        path: dbPlacement ? "$.deployment.database.placement" : "$.deployment.containers",
        code: "deployment_database_without_database",
        message: `Embedded or managed database deployment requires a root $.database specification.`,
      });
    }

    if (dbEngine === "sqlite" && dbPlacement === "managed") {
      errors.push({
        path: "$.deployment.database.placement",
        code: "sqlite_managed_unsupported",
        message: `SQLite cannot use database placement "managed"; use "embedded" (single-container with persistent volume + S3 backup) or switch engine to "postgres".`,
      });
    }

    if (isEmbeddedDb) {
      const durability = isPlainObject(deployDb) ? deployDb.durability : undefined;
      if (!isPlainObject(durability) || durability.persistentVolume !== true || durability.s3Backup !== true) {
        errors.push({
          path: "$.deployment.database.durability",
          code: "embedded_db_requires_durability",
          message: `Embedded database placement requires durability with both persistentVolume: true and s3Backup: true so data survives container updates.`,
        });
      }
    }

    if (Array.isArray(containers)) {
      const seenContainers = new Map<string, number>();
      const assignedServices = new Map<string, string>();
      let embeddedHostCount = 0;

      containers.forEach((group, gIdx) => {
        if (!isPlainObject(group)) return;
        const gName = labelOf(group, gIdx);

        if (typeof group.name === "string" && group.name.length > 0) {
          const prev = seenContainers.get(group.name);
          if (prev !== undefined) {
            errors.push({
              path: `$.deployment.containers[${gIdx}].name`,
              code: "duplicate_container_name",
              message: `Duplicate container group name "${group.name}" (also declared at $.deployment.containers[${prev}]).`,
            });
          } else {
            seenContainers.set(group.name, gIdx);
          }
        }

        const hostsEmbeddedDb =
          group.includeEmbeddedDb === true || (isEmbeddedDb && containers.length === 1);
        if (hostsEmbeddedDb) {
          embeddedHostCount += 1;
        }

        const groupServices: string[] = Array.isArray(group.services)
          ? group.services.filter((s): s is string => typeof s === "string")
          : [];

        groupServices.forEach((svcName, sIdx) => {
          const svcInfo = declaredServices.get(svcName);
          if (!svcInfo) {
            errors.push({
              path: `$.deployment.containers[${gIdx}].services[${sIdx}]`,
              code: "unknown_service_reference",
              message: `Container group "${gName}" references unknown service "${svcName}".`,
            });
            return;
          }

          const prevGroup = assignedServices.get(svcName);
          if (prevGroup !== undefined) {
            errors.push({
              path: `$.deployment.containers[${gIdx}].services[${sIdx}]`,
              code: "service_assigned_multiple_containers",
              message: `Service "${svcName}" is assigned to multiple container groups ("${prevGroup}" and "${gName}").`,
            });
          } else {
            assignedServices.set(svcName, gName);
          }

          if (svcInfo.isolation === "external") {
            errors.push({
              path: `$.deployment.containers[${gIdx}].services[${sIdx}]`,
              code: "external_service_in_container",
              message: `Service "${svcName}" has isolation "external" (owner-run) and cannot be placed in container group "${gName}".`,
            });
          }

          if (svcInfo.isolation === "separate" && (groupServices.length > 1 || hostsEmbeddedDb)) {
            errors.push({
              path: `$.deployment.containers[${gIdx}].services[${sIdx}]`,
              code: "separate_isolation_colocated",
              message: `Service "${svcName}" has isolation "separate" and cannot be colocated with other services or an embedded database in container group "${gName}".`,
            });
          }
        });

        // Scale min <= max
        const scale = group.scale;
        const scaleMax = isPlainObject(scale) && typeof scale.max === "number" ? scale.max : undefined;
        const scaleMin = isPlainObject(scale) && typeof scale.min === "number" ? scale.min : undefined;
        if (scaleMin !== undefined && scaleMax !== undefined && scaleMin > scaleMax) {
          errors.push({
            path: `$.deployment.containers[${gIdx}].scale`,
            code: "scale_min_exceeds_max",
            message: `Container group "${gName}" has scale.min (${scaleMin}) greater than scale.max (${scaleMax}).`,
          });
        }

        // Embedded DB container constraints (explicit scale.max === 1 required!)
        if (hostsEmbeddedDb) {
          if (scaleMax === undefined || scaleMax > 1) {
            errors.push({
              path: `$.deployment.containers[${gIdx}].scale`,
              code: "embedded_db_requires_single_replica",
              message: `Container group "${gName}" hosts an embedded database and must explicitly declare scale.max <= 1 (received ${scaleMax ?? "omitted"}).`,
            });
          }
          if (group.rollout === "rolling") {
            errors.push({
              path: `$.deployment.containers[${gIdx}].rollout`,
              code: "embedded_db_requires_recreate_rollout",
              message: `Container group "${gName}" hosts an embedded database and must not use rollout "rolling"; use "recreate" (or omit rollout).`,
            });
          }
        }

        // RWO volume container constraints (explicit scale.max === 1 required!)
        const mountsRwo = groupServices.some((s) => rwoServices.has(s));
        if (mountsRwo) {
          if (scaleMax === undefined || scaleMax > 1) {
            errors.push({
              path: `$.deployment.containers[${gIdx}].scale`,
              code: "rwo_volume_requires_single_replica",
              message: `Container group "${gName}" mounts a read-write-once volume and must explicitly declare scale.max <= 1 (received ${scaleMax ?? "omitted"}).`,
            });
          }
          if (group.rollout === "rolling") {
            errors.push({
              path: `$.deployment.containers[${gIdx}].rollout`,
              code: "rwo_volume_requires_recreate_rollout",
              message: `Container group "${gName}" mounts a read-write-once volume and must not use rollout "rolling"; use "recreate" (or omit rollout).`,
            });
          }
        }
      });

      // Multi-container embedded DB must assign exactly one host container
      if (isEmbeddedDb && containers.length > 1) {
        if (embeddedHostCount === 0) {
          errors.push({
            path: "$.deployment.containers",
            code: "embedded_db_missing_container_host",
            message: `Embedded database placement with multiple container groups requires one group to set includeEmbeddedDb: true.`,
          });
        } else if (embeddedHostCount > 1) {
          errors.push({
            path: "$.deployment.containers",
            code: "embedded_db_multiple_container_hosts",
            message: `Embedded database placement cannot set includeEmbeddedDb: true on multiple container groups (${embeddedHostCount} found).`,
          });
        }
      }

      // Every non-optional, non-external service must be assigned to a container group
      for (const [svcName, svcInfo] of declaredServices.entries()) {
        if (!svcInfo.optional && svcInfo.isolation !== "external" && !assignedServices.has(svcName)) {
          errors.push({
            path: "$.deployment.containers",
            code: "required_service_unassigned",
            message: `Required service "${svcName}" is not assigned to any container group in $.deployment.containers[].`,
          });
        }
      }

      // Consumers of a single RWO volume cannot span multiple container groups
      for (const vol of rwoVolumes) {
        const groups = new Set<string>();
        for (const c of vol.consumers) {
          const g = assignedServices.get(c);
          if (g) groups.add(g);
        }
        if (groups.size > 1) {
          errors.push({
            path: `$.storage.volumes[${vol.index}].consumers`,
            code: "rwo_volume_spans_containers",
            message: `Read-write-once volume "${vol.name}" has consumers assigned to multiple container groups (${[...groups].sort().join(", ")}); colocate all consumers in one container group or use read-write-many.`,
          });
        }
      }
    }
  }

  return errors;
}
