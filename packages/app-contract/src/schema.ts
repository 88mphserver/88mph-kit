/**
 * The hosting-manifest v0.2.0 schema definition.
 *
 * This module is the SINGLE SOURCE OF TRUTH for the contract. The committed
 * JSON Schema document (schema/hosting-manifest.v0.2.0.json) is generated from
 * this data by `pnpm emit-schema`, and a drift-guard test fails if the two ever
 * diverge. The L1 validator interprets this same data directly.
 *
 * Contract laws baked into v0.2.0:
 * - Strict unknown-field rejection everywhere EXCEPT the explicit
 *   `metadata.provenance` record bag (for mapmyapp / builder provenance).
 * - Separation of app contract (workloads, build, DB targets, routes, env,
 *   storage) from optional deployment topology (packing, sizing, DB placement).
 * - Secrets are NAME-ONLY declarations; never carry values, never appear in
 *   the build phase, and never use browser-public prefixes (NEXT_PUBLIC_/VITE_).
 * - Embedded DBs and RWO persistent volumes enforce single-replica non-overlapping
 *   rollout and persistent-volume + S3 backup durability.
 */

export interface ObjectNode {
  type: "object";
  title?: string;
  description?: string;
  properties: Record<string, SchemaNode>;
  required?: readonly string[];
}

/**
 * Explicit open key/value JSON bag — ONLY permitted for metadata.provenance
 * so upstream tools (like mapmyapp) can attach provenance without relaxing
 * strict unknown-field rejection anywhere else in the contract.
 */
export interface RecordNode {
  type: "record";
  title?: string;
  description?: string;
}

export interface ArrayNode {
  type: "array";
  title?: string;
  description?: string;
  items: SchemaNode;
  minItems?: number;
}

export interface StringNode {
  type: "string";
  title?: string;
  description?: string;
  minLength?: number;
  pattern?: string;
  enum?: readonly string[];
  const?: string;
}

export interface IntegerNode {
  type: "integer";
  title?: string;
  description?: string;
  minimum?: number;
  maximum?: number;
}

export interface BooleanNode {
  type: "boolean";
  title?: string;
  description?: string;
}

export interface OneOfNode {
  oneOf: readonly SchemaNode[];
  /**
   * Optional discriminator: when the input object carries a string at this
   * property, the engine validates against the single branch whose const/enum
   * matches it — surfacing full typed errors at real paths instead of an
   * opaque no-match. Absent/unset discriminator values fall back to plain
   * oneOf evaluation.
   */
  discriminator?: { propertyName: string };
  title?: string;
  description?: string;
}

export interface RefNode {
  $ref: string;
}

export type SchemaNode =
  | ObjectNode
  | RecordNode
  | ArrayNode
  | StringNode
  | IntegerNode
  | BooleanNode
  | OneOfNode
  | RefNode;

export interface SchemaRoot extends ObjectNode {
  $defs?: Record<string, SchemaNode>;
}

/** Shared patterns. Written with explicit anchors; validated with RegExp.test. */
export const PATTERNS = {
  /** Service, container, volume, and database target names: letter first, then letters/digits/hyphens/underscores. */
  identifier: "^[a-zA-Z][a-zA-Z0-9_-]{0,62}$",
  /** Environment variable names: letter or underscore first (never a digit). */
  envName: "^[a-zA-Z_][a-zA-Z0-9_]*$",
  /** Service-local HTTP paths (root "/" or "/..." with no whitespace). */
  httpPath: "^/\\S*$",
  /** Absolute POSIX mount path (starts with "/", no whitespace). */
  mountPath: "^/\\S+$",
  /** ISO 8601 duration (e.g. PT30S, PT5M, P1D); rejects empty P/PT. */
  iso8601Duration:
    "^P(?!$)(?:\\d+Y)?(?:\\d+M)?(?:\\d+W)?(?:\\d+D)?(?:T(?!$)(?:\\d+H)?(?:\\d+M)?(?:\\d+(?:\\.\\d+)?S)?)?$",
  /** Runtime or DB version: major, or major.minor, or major.minor.patch. */
  runtimeVersion: "^\\d+(\\.\\d+){0,2}$",
  /** $schema is an identifier URI. L1 NEVER fetches it. */
  schemaUri: "^https?://\\S+$",
} as const;

export const MANIFEST_VERSION = "0.2.0";

export const BUILD_STRATEGIES = ["commands", "dockerfile"] as const;
export const RUNTIME_LANGUAGES = ["node", "python", "go", "static"] as const;
export const CONTAINER_ARCHS = ["amd64", "arm64"] as const;

export const SERVICE_KINDS = ["http", "worker", "scheduled"] as const;
export const SERVICE_ISOLATIONS = ["colocatable", "separate", "external"] as const;
export const SHUTDOWN_SIGNALS = ["SIGTERM", "SIGINT"] as const;
export const ROUTE_ACCESS_MODES = ["public", "authenticated", "public_callback", "internal"] as const;
export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export const WORKER_TRIGGER_KINDS = ["queue", "database-poll", "custom"] as const;
export const QUEUE_DELIVERIES = ["at-least-once"] as const;

export const DATABASE_ENGINES = ["postgres", "sqlite"] as const;
export const DATABASE_PLACEMENTS = ["managed", "embedded", "external"] as const;

export const IDENTITY_MODES = ["platform-managed", "app-managed", "hybrid", "none"] as const;
export const IDENTITY_MECHANISMS = [
  "oidc",
  "session-cookie",
  "bearer-token",
  "api-key",
  "hmac-webhook",
  "capability-url",
  "ssh-signature",
] as const;

export const ENV_VAR_KINDS = ["secret", "config", "public"] as const;
export const ENV_VAR_PHASES = ["build", "install", "runtime"] as const;

export const VOLUME_ACCESS_MODES = ["read-write-once", "read-write-many"] as const;
export const LOG_FORMATS = ["stdout-json", "stdout-text"] as const;
export const OTEL_PROTOCOLS = ["otlp-http", "otlp-grpc"] as const;
export const SMOKE_AUTH_MODES = ["none", "authenticated"] as const;

export const CONTAINER_SIZE_PRESETS = ["nano", "small", "medium", "large"] as const;
export const ROLLOUT_STRATEGIES = ["rolling", "recreate"] as const;

const commandBuildSpec: ObjectNode = {
  type: "object",
  title: "command-based build",
  description: "Build and runtime specification using language runtime + explicit install/build commands.",
  properties: {
    strategy: { type: "string", const: "commands" },
    runtime: {
      type: "object",
      properties: {
        language: { type: "string", enum: RUNTIME_LANGUAGES },
        version: {
          type: "string",
          pattern: PATTERNS.runtimeVersion,
          description: "Major, major.minor, or major.minor.patch runtime version (e.g. \"22\" or \"3.12\").",
        },
      },
      required: ["language", "version"],
    },
    workdir: {
      type: "string",
      minLength: 1,
      description: "Optional relative working directory inside the source tree.",
    },
    install: { type: "string", minLength: 1, description: "Dependency install command." },
    build: { type: "string", minLength: 1, description: "Build command, if the app builds." },
    caBundleMount: {
      type: "boolean",
      description: "Mount the platform/RDS TLS CA bundle into the container.",
    },
  },
  required: ["strategy", "runtime", "install"],
};

const dockerfileBuildSpec: ObjectNode = {
  type: "object",
  title: "Dockerfile build",
  description: "Build specification using a Dockerfile inside the source tree.",
  properties: {
    strategy: { type: "string", const: "dockerfile" },
    dockerfile: {
      type: "string",
      minLength: 1,
      description: "Relative path to the Dockerfile (e.g. \"Dockerfile\" or \"deploy/Dockerfile\").",
    },
    context: {
      type: "string",
      minLength: 1,
      description: "Relative build context directory (defaults to source root).",
    },
    target: {
      type: "string",
      minLength: 1,
      description: "Optional multi-stage build target name.",
    },
    arch: {
      type: "string",
      enum: CONTAINER_ARCHS,
      description: "Target container architecture (defaults to amd64).",
    },
    buildArgs: {
      type: "array",
      items: { type: "string", pattern: PATTERNS.envName },
      description: "Non-secret build-arg names accepted by the Dockerfile.",
    },
    caBundleMount: {
      type: "boolean",
      description: "Mount the platform/RDS TLS CA bundle into the container.",
    },
  },
  required: ["strategy", "dockerfile"],
};

const buildSpec: OneOfNode = {
  title: "build specification",
  description: "How source code is built into a runnable workload (commands or Dockerfile).",
  oneOf: [{ $ref: "#/$defs/commandBuildSpec" }, { $ref: "#/$defs/dockerfileBuildSpec" }],
  discriminator: { propertyName: "strategy" },
};

const httpRouteSpec: ObjectNode = {
  type: "object",
  title: "HTTP route rule",
  description: "Per-route ingress exposure, webhook callback bypass, and timeout expectations.",
  properties: {
    path: {
      type: "string",
      pattern: PATTERNS.httpPath,
      description: "Route path or prefix (e.g. \"/api/stripe-webhook\").",
    },
    access: {
      type: "string",
      enum: ROUTE_ACCESS_MODES,
      description: "public (open), authenticated (requires login), public_callback (webhook bypassed by login gate), internal (never exposed publicly).",
    },
    methods: {
      type: "array",
      minItems: 1,
      items: { type: "string", enum: HTTP_METHODS },
    },
    timeoutSeconds: {
      type: "integer",
      minimum: 1,
      maximum: 3600,
      description: "Expected maximum response time in seconds (flags long-running routes > 60s).",
    },
  },
  required: ["path", "access"],
};

const commonServiceProperties: Record<string, SchemaNode> = {
  name: { type: "string", minLength: 1, pattern: PATTERNS.identifier, title: "service name" },
  optional: {
    type: "boolean",
    description: "Whether this workload can be omitted in compact deployments (defaults to false).",
  },
  isolation: {
    type: "string",
    enum: SERVICE_ISOLATIONS,
    description: "colocatable (operator decides 1 or N containers), separate (must run alone), or external (owner-run, not hosted by 88mph).",
  },
  isolationReason: {
    type: "string",
    minLength: 1,
    description: "Required when isolation is \"separate\"; explains the security or resource boundary.",
  },
  build: { $ref: "#/$defs/buildSpec" },
};

const httpService: ObjectNode = {
  type: "object",
  title: "http service",
  properties: {
    ...commonServiceProperties,
    kind: { type: "string", const: "http" },
    start: {
      type: "string",
      minLength: 1,
      description: "Command that starts the HTTP server.",
    },
    port: {
      type: "integer",
      minimum: 1,
      maximum: 65535,
      description: "TCP port the HTTP server listens on.",
    },
    health: {
      type: "object",
      properties: {
        liveness: {
          type: "string",
          pattern: PATTERNS.httpPath,
          description: "HTTP path that returns 2xx when the process is alive.",
        },
        readiness: {
          type: "string",
          pattern: PATTERNS.httpPath,
          description: "HTTP path that returns 2xx when ready to receive traffic.",
        },
      },
      required: ["liveness"],
    },
    shutdown: {
      type: "object",
      properties: {
        signal: { type: "string", enum: SHUTDOWN_SIGNALS },
        timeout: {
          type: "string",
          pattern: PATTERNS.iso8601Duration,
          description: "ISO 8601 duration the process needs to drain gracefully (e.g. \"PT30S\").",
        },
      },
      required: ["signal", "timeout"],
    },
    routes: {
      type: "array",
      minItems: 1,
      items: { $ref: "#/$defs/httpRouteSpec" },
      description: "Optional explicit route access, webhook callback, and timeout declarations.",
    },
  },
  required: ["name", "kind", "start", "port", "health", "shutdown"],
};

const queueWorkerTrigger: ObjectNode = {
  type: "object",
  title: "queue worker trigger",
  properties: {
    kind: { type: "string", const: "queue" },
    queues: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          queue: { type: "string", minLength: 1, pattern: PATTERNS.identifier },
          delivery: { type: "string", enum: QUEUE_DELIVERIES },
        },
        required: ["queue", "delivery"],
      },
    },
  },
  required: ["kind", "queues"],
};

const databasePollWorkerTrigger: ObjectNode = {
  type: "object",
  title: "database-poll worker trigger",
  properties: {
    kind: { type: "string", const: "database-poll" },
    target: {
      type: "string",
      pattern: PATTERNS.identifier,
      description: "Logical database target name (must match database.targets[].name).",
    },
    interval: {
      type: "string",
      pattern: PATTERNS.iso8601Duration,
      description: "Polling interval as ISO 8601 duration (e.g. \"PT2S\").",
    },
  },
  required: ["kind", "target"],
};

const customWorkerTrigger: ObjectNode = {
  type: "object",
  title: "custom worker trigger",
  properties: {
    kind: { type: "string", const: "custom" },
    description: { type: "string", minLength: 1 },
  },
  required: ["kind", "description"],
};

const workerService: ObjectNode = {
  type: "object",
  title: "worker service",
  properties: {
    ...commonServiceProperties,
    kind: { type: "string", const: "worker" },
    start: {
      type: "string",
      minLength: 1,
      description: "Command that starts the background worker process.",
    },
    trigger: {
      oneOf: [
        { $ref: "#/$defs/queueWorkerTrigger" },
        { $ref: "#/$defs/databasePollWorkerTrigger" },
        { $ref: "#/$defs/customWorkerTrigger" },
      ],
      discriminator: { propertyName: "kind" },
      description: "How the worker receives work (queue, database-poll, or custom).",
    },
  },
  required: ["name", "kind", "start", "trigger"],
};

const scheduledService: ObjectNode = {
  type: "object",
  title: "scheduled service",
  properties: {
    ...commonServiceProperties,
    kind: { type: "string", const: "scheduled" },
    command: {
      type: "string",
      minLength: 1,
      description: "One-shot command executed on schedule.",
    },
    interval: {
      type: "string",
      pattern: PATTERNS.iso8601Duration,
      description: "ISO 8601 duration between invocations (e.g. \"PT5M\", \"P1D\").",
    },
  },
  required: ["name", "kind", "command", "interval"],
};

const databaseTargetSpec: ObjectNode = {
  type: "object",
  title: "database target",
  description: "A logical database (and optional schemas) hosted on the app's database server.",
  properties: {
    name: { type: "string", pattern: PATTERNS.identifier },
    schemas: {
      type: "array",
      minItems: 1,
      items: { type: "string", pattern: PATTERNS.identifier },
      description: "Optional PostgreSQL schemas within this logical database.",
    },
    envVar: {
      type: "string",
      pattern: PATTERNS.envName,
      description: "Environment variable receiving the connection string for this target.",
    },
    consumers: {
      type: "array",
      minItems: 1,
      items: { type: "string", pattern: PATTERNS.identifier },
      description: "Service names that connect to this database target.",
    },
    sharedConnection: {
      type: "boolean",
      description: "Allow multiple schemas/services to share one connection string when explicitly desired.",
    },
    migrations: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          step: { type: "string", minLength: 1 },
          command: { type: "string", minLength: 1 },
        },
        required: ["step", "command"],
      },
      description: "Ordered installation/migration steps executed during deploy.",
    },
    seed: {
      type: "object",
      properties: {
        command: { type: "string", minLength: 1 },
      },
      required: ["command"],
      description: "Optional idempotent seed command executed after migrations on fresh installs.",
    },
  },
  required: ["name", "envVar", "consumers"],
};

const envVarDeclaration: ObjectNode = {
  type: "object",
  title: "environment variable declaration",
  properties: {
    name: { type: "string", pattern: PATTERNS.envName },
    kind: {
      type: "string",
      enum: ENV_VAR_KINDS,
      description: "secret (name-only, never in build/browser), config (server non-secret), or public (safe for browser bundles).",
    },
    phases: {
      type: "array",
      minItems: 1,
      items: { type: "string", enum: ENV_VAR_PHASES },
      description: "Lifecycle phases that require this variable (build, install, runtime).",
    },
    consumers: {
      type: "array",
      minItems: 1,
      items: { type: "string", pattern: PATTERNS.identifier },
      description: "Service names that consume this variable.",
    },
    required: { type: "boolean" },
    default: {
      type: "string",
      description: "Optional non-secret default value (forbidden when kind is \"secret\").",
    },
    description: { type: "string", minLength: 1 },
  },
  required: ["name", "kind", "phases", "consumers", "required"],
};

const containerSizeSpec: OneOfNode = {
  title: "container size",
  description: "Either a preset tier (nano|small|medium|large) or explicit CPU millicores and memory MB.",
  oneOf: [
    { type: "string", enum: CONTAINER_SIZE_PRESETS, title: "size preset" },
    {
      type: "object",
      title: "explicit compute size",
      properties: {
        cpuMillicores: { type: "integer", minimum: 125, maximum: 16000 },
        memoryMb: { type: "integer", minimum: 128, maximum: 65536 },
      },
      required: ["cpuMillicores", "memoryMb"],
    },
  ],
};

const containerGroupSpec: ObjectNode = {
  type: "object",
  title: "container group",
  description: "Operator/author packing of one or more workloads into a single deployable container unit.",
  properties: {
    name: { type: "string", pattern: PATTERNS.identifier },
    services: {
      type: "array",
      minItems: 1,
      items: { type: "string", pattern: PATTERNS.identifier },
    },
    includeEmbeddedDb: {
      type: "boolean",
      description: "Co-locate the embedded database engine inside this container (forces max replicas = 1 and recreate rollout).",
    },
    size: { $ref: "#/$defs/containerSizeSpec" },
    scale: {
      type: "object",
      properties: {
        min: { type: "integer", minimum: 0, maximum: 100 },
        max: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["min", "max"],
    },
    rollout: {
      type: "string",
      enum: ROLLOUT_STRATEGIES,
      description: "rolling (default for stateless) or recreate (required for embedded DB or RWO volumes).",
    },
  },
  required: ["name", "services"],
};

export const hostingManifestSchema: SchemaRoot = {
  type: "object",
  title: "88mph Hosting Manifest v0.2.0",
  description:
    "Declarative hosting contract for applications deployed on 88mph. Separates app workloads/requirements from optional container packing, sizing, and database placement.",
  properties: {
    $schema: {
      type: "string",
      pattern: PATTERNS.schemaUri,
      description: "Optional schema identifier URI for editors. Never fetched by the L1 validator.",
    },
    manifestVersion: {
      type: "string",
      const: MANIFEST_VERSION,
      description: `Contract version. Must be "${MANIFEST_VERSION}".`,
    },
    build: { $ref: "#/$defs/buildSpec" },
    services: {
      type: "array",
      minItems: 1,
      description: "Logical workloads in this application (http, worker, scheduled).",
      items: {
        oneOf: [
          { $ref: "#/$defs/httpService" },
          { $ref: "#/$defs/workerService" },
          { $ref: "#/$defs/scheduledService" },
        ],
        discriminator: { propertyName: "kind" },
      },
    },
    database: {
      type: "object",
      description: "Optional database server declaration supporting 1 or N logical databases/schemas on a single server.",
      properties: {
        engine: { type: "string", enum: DATABASE_ENGINES },
        version: {
          type: "string",
          pattern: PATTERNS.runtimeVersion,
          description: "Engine version (e.g. \"16\" or \"17\" for Postgres).",
        },
        extensions: {
          type: "array",
          items: { type: "string", minLength: 1 },
          description: "Required Postgres extensions (e.g. pgvector, pg_trgm, pgcrypto).",
        },
        roles: {
          type: "object",
          properties: {
            separateInstallerRole: {
              type: "boolean",
              description: "Provision distinct schema-owner installer credentials vs restricted runtime credentials.",
            },
          },
        },
        targets: {
          type: "array",
          minItems: 1,
          items: { $ref: "#/$defs/databaseTargetSpec" },
        },
      },
      required: ["engine", "targets"],
    },
    identity: {
      type: "object",
      description: "Authentication ownership and simultaneous verification mechanisms.",
      properties: {
        mode: { type: "string", enum: IDENTITY_MODES },
        mechanisms: {
          type: "array",
          minItems: 1,
          items: { type: "string", enum: IDENTITY_MECHANISMS },
        },
      },
      required: ["mode", "mechanisms"],
    },
    env: {
      type: "object",
      description: "Unified typed environment and secret declarations.",
      properties: {
        vars: {
          type: "array",
          items: { $ref: "#/$defs/envVarDeclaration" },
        },
      },
      required: ["vars"],
    },
    storage: {
      type: "object",
      description: "Optional object storage and persistent volume declarations.",
      properties: {
        objectStorage: {
          type: "object",
          properties: {
            envVar: { type: "string", pattern: PATTERNS.envName },
            publicBaseUrlEnvVar: { type: "string", pattern: PATTERNS.envName },
          },
        },
        volumes: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              name: { type: "string", pattern: PATTERNS.identifier },
              mountPath: { type: "string", pattern: PATTERNS.mountPath },
              consumers: {
                type: "array",
                minItems: 1,
                items: { type: "string", pattern: PATTERNS.identifier },
              },
              access: { type: "string", enum: VOLUME_ACCESS_MODES },
              backup: { type: "boolean" },
            },
            required: ["name", "mountPath", "consumers", "access"],
          },
        },
      },
    },
    telemetry: {
      type: "object",
      description: "Optional logging and OpenTelemetry signal declarations.",
      properties: {
        logs: { type: "string", enum: LOG_FORMATS },
        otel: {
          type: "object",
          properties: {
            enabled: { type: "boolean" },
            protocol: { type: "string", enum: OTEL_PROTOCOLS },
          },
          required: ["enabled"],
        },
      },
    },
    verification: {
      type: "object",
      description: "Optional post-deploy smoke/acceptance expectations.",
      properties: {
        smokeRoutes: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              path: { type: "string", pattern: PATTERNS.httpPath },
              expectStatus: { type: "integer", minimum: 100, maximum: 599 },
              auth: { type: "string", enum: SMOKE_AUTH_MODES },
            },
            required: ["path", "expectStatus"],
          },
        },
      },
    },
    metadata: {
      type: "object",
      description: "Non-runtime descriptive metadata and upstream builder/mapmyapp provenance.",
      properties: {
        appName: { type: "string", minLength: 1 },
        provenance: {
          type: "record",
          description: "Open JSON metadata bag for upstream packet hashes, builder refs, or mapmyapp lineage.",
        },
      },
    },
    deployment: {
      type: "object",
      description: "Optional container packing, sizing, scaling, and database placement plan (defaults applied by 88mph onboarding when omitted).",
      properties: {
        containers: {
          type: "array",
          minItems: 1,
          items: { $ref: "#/$defs/containerGroupSpec" },
        },
        database: {
          type: "object",
          properties: {
            placement: { type: "string", enum: DATABASE_PLACEMENTS },
            durability: {
              type: "object",
              properties: {
                persistentVolume: { type: "boolean" },
                s3Backup: { type: "boolean" },
                backupSchedule: { type: "string", pattern: PATTERNS.iso8601Duration },
              },
              required: ["persistentVolume", "s3Backup"],
            },
          },
          required: ["placement"],
        },
      },
    },
  },
  required: ["manifestVersion", "build", "services"],
  $defs: {
    commandBuildSpec,
    dockerfileBuildSpec,
    buildSpec,
    httpRouteSpec,
    httpService,
    queueWorkerTrigger,
    databasePollWorkerTrigger,
    customWorkerTrigger,
    workerService,
    scheduledService,
    databaseTargetSpec,
    envVarDeclaration,
    containerSizeSpec,
    containerGroupSpec,
  },
};
