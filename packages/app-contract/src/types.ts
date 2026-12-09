/**
 * TypeScript types for a valid hosting-manifest v0.2.0, mirroring schema.ts.
 */

import type {
  BUILD_STRATEGIES,
  CONTAINER_ARCHS,
  CONTAINER_SIZE_PRESETS,
  DATABASE_ENGINES,
  DATABASE_PLACEMENTS,
  ENV_VAR_KINDS,
  ENV_VAR_PHASES,
  HTTP_METHODS,
  IDENTITY_MECHANISMS,
  IDENTITY_MODES,
  LOG_FORMATS,
  OTEL_PROTOCOLS,
  QUEUE_DELIVERIES,
  ROLLOUT_STRATEGIES,
  ROUTE_ACCESS_MODES,
  RUNTIME_LANGUAGES,
  SERVICE_ISOLATIONS,
  SHUTDOWN_SIGNALS,
  SMOKE_AUTH_MODES,
  VOLUME_ACCESS_MODES,
} from "./schema.js";

export type BuildStrategy = (typeof BUILD_STRATEGIES)[number];
export type RuntimeLanguage = (typeof RUNTIME_LANGUAGES)[number];
export type ContainerArch = (typeof CONTAINER_ARCHS)[number];
export type ServiceIsolation = (typeof SERVICE_ISOLATIONS)[number];
export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number];
export type RouteAccessMode = (typeof ROUTE_ACCESS_MODES)[number];
export type HttpMethod = (typeof HTTP_METHODS)[number];
export type QueueDelivery = (typeof QUEUE_DELIVERIES)[number];
export type DatabaseEngine = (typeof DATABASE_ENGINES)[number];
export type DatabasePlacement = (typeof DATABASE_PLACEMENTS)[number];
export type IdentityMode = (typeof IDENTITY_MODES)[number];
export type IdentityMechanism = (typeof IDENTITY_MECHANISMS)[number];
export type EnvVarKind = (typeof ENV_VAR_KINDS)[number];
export type EnvVarPhase = (typeof ENV_VAR_PHASES)[number];
export type VolumeAccessMode = (typeof VOLUME_ACCESS_MODES)[number];
export type LogFormat = (typeof LOG_FORMATS)[number];
export type OtelProtocol = (typeof OTEL_PROTOCOLS)[number];
export type SmokeAuthMode = (typeof SMOKE_AUTH_MODES)[number];
export type ContainerSizePreset = (typeof CONTAINER_SIZE_PRESETS)[number];
export type RolloutStrategy = (typeof ROLLOUT_STRATEGIES)[number];

export interface CommandBuildSpec {
  strategy: "commands";
  runtime: { language: RuntimeLanguage; version: string };
  workdir?: string;
  install: string;
  build?: string;
  caBundleMount?: boolean;
}

export interface DockerfileBuildSpec {
  strategy: "dockerfile";
  dockerfile: string;
  context?: string;
  target?: string;
  arch?: ContainerArch;
  buildArgs?: string[];
  caBundleMount?: boolean;
}

export type BuildSpec = CommandBuildSpec | DockerfileBuildSpec;

export interface HttpRoute {
  path: string;
  access: RouteAccessMode;
  methods?: HttpMethod[];
  timeoutSeconds?: number;
}

interface BaseService {
  name: string;
  optional?: boolean;
  isolation?: ServiceIsolation;
  isolationReason?: string;
  build?: BuildSpec;
}

export interface HttpService extends BaseService {
  kind: "http";
  start: string;
  port: number;
  health: { liveness: string; readiness?: string };
  shutdown: { signal: ShutdownSignal; timeout: string };
  routes?: HttpRoute[];
}

export type WorkerTrigger =
  | { kind: "queue"; queues: ReadonlyArray<{ queue: string; delivery: QueueDelivery }> }
  | { kind: "database-poll"; target: string; interval?: string }
  | { kind: "custom"; description: string };

export interface WorkerService extends BaseService {
  kind: "worker";
  start: string;
  trigger: WorkerTrigger;
}

export interface ScheduledService extends BaseService {
  kind: "scheduled";
  command: string;
  interval: string;
}

export type Service = HttpService | WorkerService | ScheduledService;

export interface DatabaseTarget {
  name: string;
  schemas?: string[];
  envVar: string;
  consumers: string[];
  sharedConnection?: boolean;
  migrations?: ReadonlyArray<{ step: string; command: string }>;
  seed?: { command: string };
}

export interface DatabaseSpec {
  engine: DatabaseEngine;
  version?: string;
  extensions?: string[];
  roles?: { separateInstallerRole?: boolean };
  targets: DatabaseTarget[];
}

export interface IdentitySpec {
  mode: IdentityMode;
  mechanisms: IdentityMechanism[];
}

export interface EnvVarDeclaration {
  name: string;
  kind: EnvVarKind;
  phases: EnvVarPhase[];
  consumers: string[];
  required: boolean;
  default?: string;
  description?: string;
}

export interface StorageVolume {
  name: string;
  mountPath: string;
  consumers: string[];
  access: VolumeAccessMode;
  backup?: boolean;
}

export interface StorageSpec {
  objectStorage?: {
    envVar?: string;
    publicBaseUrlEnvVar?: string;
  };
  volumes?: StorageVolume[];
}

export interface TelemetrySpec {
  logs?: LogFormat;
  otel?: {
    enabled: boolean;
    protocol?: OtelProtocol;
  };
}

export interface VerificationSpec {
  smokeRoutes?: ReadonlyArray<{
    path: string;
    expectStatus: number;
    auth?: SmokeAuthMode;
  }>;
}

export interface ManifestMetadata {
  appName?: string;
  provenance?: Record<string, unknown>;
}

export type ContainerSize =
  | ContainerSizePreset
  | { cpuMillicores: number; memoryMb: number };

export interface ContainerGroup {
  name: string;
  services: string[];
  includeEmbeddedDb?: boolean;
  size?: ContainerSize;
  scale?: { min: number; max: number };
  rollout?: RolloutStrategy;
}

export interface DeploymentDatabasePlan {
  placement: DatabasePlacement;
  durability?: {
    persistentVolume: boolean;
    s3Backup: boolean;
    backupSchedule?: string;
  };
}

export interface DeploymentPlan {
  containers?: ContainerGroup[];
  database?: DeploymentDatabasePlan;
}

export interface HostingManifest {
  $schema?: string;
  manifestVersion: "0.2.0";
  build: BuildSpec;
  services: Service[];
  database?: DatabaseSpec;
  identity?: IdentitySpec;
  env?: { vars: EnvVarDeclaration[] };
  storage?: StorageSpec;
  telemetry?: TelemetrySpec;
  verification?: VerificationSpec;
  metadata?: ManifestMetadata;
  deployment?: DeploymentPlan;
}
