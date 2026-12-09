/**
 * Static, zero-execution repository auto-discovery for hosting-manifest v0.2.0.
 *
 * Accepts a directory, git repo, or .zip archive (via pure-Node bounded ZIP
 * reader — no external `unzip` binary, no temp files) and produces:
 * 1. A clean, valid hosting-manifest v0.2.0 (no TODO sentinels, safe defaults).
 * 2. A ValidationReport from @88mphserver/app-contract proving L1 validity.
 * 3. A structured list of detected items (with confidence + evidence),
 *    scanTruncated status, and needsConfirmation questions.
 *
 * Security laws:
 * - NEVER reads `.env` or `.env.local` files — only `.env.example` /
 *   `.env.template` variable NAMES and static source env references.
 * - NEVER assigns `public_callback` (login-bypassing) from filenames alone;
 *   detected webhook routes default to `authenticated` with confirmation.
 * - NEVER follows symlinks (prevents directory cycles and root escapes).
 */

import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import {
  MANIFEST_SCHEMA_VERSION,
  SCHEMA_DOCUMENT_ID,
  validateManifestInput,
  type BuildSpec,
  type DatabaseSpec,
  type EnvVarDeclaration,
  type HostingManifest,
  type HttpRoute,
  type IdentityMechanism,
  type Service,
  type ValidationReport,
} from "@88mphserver/app-contract";
import { KIT_VERSION } from "./version.js";
import { readZipArchiveBounded } from "./zip-reader.js";

export type Confidence = "high" | "medium" | "low";

export interface DetectedItem {
  field: string;
  value: unknown;
  confidence: Confidence;
  evidence: string;
}

export interface ConfirmationQuestion {
  id: string;
  field: string;
  reason: string;
  currentValue: unknown;
  suggestedOptions?: string[];
}

export interface DiscoveryResult {
  kitVersion: string;
  schemaVersion: string;
  sourceKind: "directory" | "zip";
  scanTruncated: boolean;
  scannedFileCount: number;
  manifest: HostingManifest;
  validation: ValidationReport;
  detected: DetectedItem[];
  needsConfirmation: ConfirmationQuestion[];
}

export interface DiscoverOptions {
  /** Optional app name override for metadata.appName. */
  appName?: string;
  /** Optional provenance metadata (e.g. mapmyapp packet hash). */
  provenance?: Record<string, unknown>;
}

interface PackageJsonShape {
  name?: string;
  main?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: { node?: string };
  workspaces?: unknown;
}

interface SourceSnapshot {
  sourceKind: "directory" | "zip";
  appNameHint: string;
  /** Map from POSIX relative path to UTF-8 text (empty string if binary/oversized). */
  files: Map<string, string>;
  truncated: boolean;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".nuxt",
  ".output",
  ".vercel",
  ".turbo",
  "dist",
  "build",
  "coverage",
  "tmp",
  "__pycache__",
  ".venv",
  "venv",
  "target",
]);

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go"]);

const IGNORED_ENV_NAMES = new Set([
  "NODE_ENV",
  "PORT",
  "HOST",
  "HOSTNAME",
  "PWD",
  "HOME",
  "PATH",
  "CI",
  "TZ",
  "DEBUG",
  "VERCEL",
  "VERCEL_ENV",
  "NEXT_RUNTIME",
  "NEXT_TELEMETRY_DISABLED",
  "npm_package_version",
]);

const SECRET_NAME_PATTERN =
  /(?:SECRET|KEY|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|DATABASE_URL|CONNECTION_STRING|DSN|AUTH_URL|WEBHOOK)/i;

const BROWSER_PUBLIC_PREFIXES = ["NEXT_PUBLIC_", "VITE_"] as const;

const MAX_SCAN_FILES = 400;
const MAX_FILE_BYTES = 256 * 1024;

function isValidEnvName(value: string): boolean {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value);
}

function shouldReadText(relPath: string): boolean {
  const base = basename(relPath);
  // NEVER read real .env files — only example/template files
  if (base === ".env" || (base.startsWith(".env.") && !/^\.env\.(?:example|template|sample)$/i.test(base))) {
    return false;
  }
  const ext = extname(relPath).toLowerCase();
  if (SOURCE_EXTENSIONS.has(ext) || ext === ".sql" || ext === ".prisma" || ext === ".json" || ext === ".toml" || ext === ".txt" || ext === ".yaml" || ext === ".yml") {
    return true;
  }
  return base === "Dockerfile" || base.startsWith("Dockerfile.") || base === "go.mod" || /^\.env\.(?:example|template|sample)$/i.test(base);
}

function snapshotDirectory(rootDir: string): SourceSnapshot {
  const files = new Map<string, string>();
  const queue: string[] = [rootDir];
  let truncated = false;

  while (queue.length > 0 && files.size < MAX_SCAN_FILES) {
    const dir = queue.shift()!;
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry)) continue;
      const fullPath = join(dir, entry);
      let stat;
      try {
        // Use lstatSync so symlinks are NEVER followed (prevents cycles & root escapes)
        stat = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        queue.push(fullPath);
      } else if (stat.isFile()) {
        if (files.size >= MAX_SCAN_FILES) {
          truncated = true;
          break;
        }
        const rel = relative(rootDir, fullPath).replace(/\\/g, "/");
        if (shouldReadText(rel) && stat.size <= MAX_FILE_BYTES) {
          try {
            files.set(rel, readFileSync(fullPath, "utf8"));
          } catch {
            files.set(rel, "");
          }
        } else {
          files.set(rel, "");
        }
      }
    }
  }

  if (queue.length > 0 && files.size >= MAX_SCAN_FILES) {
    truncated = true;
  }

  return {
    sourceKind: "directory",
    appNameHint: basename(rootDir),
    files,
    truncated,
  };
}

function loadSourceSnapshot(inputPath: string): SourceSnapshot {
  const abs = resolve(inputPath);
  let stat;
  try {
    stat = statSync(abs);
  } catch {
    throw new Error(`Path does not exist: ${inputPath}`);
  }
  if (stat.isDirectory()) {
    return snapshotDirectory(abs);
  }
  if (stat.isFile() && extname(abs).toLowerCase() === ".zip") {
    const zip = readZipArchiveBounded(abs, MAX_SCAN_FILES, IGNORED_DIRS);
    // Strip any real .env file contents defensively
    const safeFiles = new Map<string, string>();
    for (const [rel, text] of zip.files.entries()) {
      safeFiles.set(rel, shouldReadText(rel) ? text : "");
    }
    return {
      sourceKind: "zip",
      appNameHint: zip.appNameHint ?? basename(abs, ".zip"),
      files: safeFiles,
      truncated: zip.truncated,
    };
  }
  throw new Error(`Unsupported source path (expected directory or .zip archive): ${inputPath}`);
}

function parseJsonText<T>(text: string | undefined): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function parseNodeMajorVersion(raw: string | undefined): string {
  if (!raw) return "22";
  const match = raw.match(/(\d{2})(?:\.\d+)?/);
  return match?.[1] ?? "22";
}

function parseGoVersion(goModText: string | undefined): string {
  if (!goModText) return "1.23";
  const match = goModText.match(/^\s*go\s+(\d+\.\d+(?:\.\d+)?)/m);
  return match?.[1] ?? "1.23";
}

function parseDockerfileRuntime(dockerfileText: string | undefined): {
  start?: string;
  port?: number;
} {
  if (!dockerfileText) return {};
  interface StageMeta {
    cmd?: string;
    entrypoint?: string;
    port?: number;
  }
  const stages = new Map<string, StageMeta>();
  let current: StageMeta = {};

  for (const rawLine of dockerfileText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const fromMatch = line.match(/^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i);
    if (fromMatch?.[1]) {
      const baseRef = fromMatch[1].toLowerCase();
      const alias = fromMatch[2]?.toLowerCase();
      const parent = stages.get(baseRef);
      // Reset metadata on each FROM stage (inheriting only if building FROM an earlier named stage)
      current = parent ? { ...parent } : {};
      if (alias) {
        stages.set(alias, current);
      }
      continue;
    }

    const exposeMatch = line.match(/^EXPOSE\s+(\d{2,5})/i);
    if (exposeMatch?.[1]) {
      const parsed = Number.parseInt(exposeMatch[1], 10);
      if (parsed >= 1 && parsed <= 65535) current.port = parsed;
    }

    const cmdMatch = line.match(/^CMD\s+(.+)$/i);
    if (cmdMatch?.[1]) {
      const parsedCmd = parseDockerExecOrShell(cmdMatch[1].trim());
      if (parsedCmd !== undefined) current.cmd = parsedCmd;
    }

    const epMatch = line.match(/^ENTRYPOINT\s+(.+)$/i);
    if (epMatch?.[1]) {
      const parsedEp = parseDockerExecOrShell(epMatch[1].trim());
      if (parsedEp !== undefined) {
        current.entrypoint = parsedEp;
        // Docker clears inherited CMD when ENTRYPOINT is set in the same/later stage
        delete current.cmd;
      }
    }
  }

  const start =
    current.entrypoint && current.cmd
      ? `${current.entrypoint} ${current.cmd}`
      : current.cmd ?? current.entrypoint;
  return {
    ...(start ? { start } : {}),
    ...(current.port !== undefined ? { port: current.port } : {}),
  };
}

function shellQuoteArg(arg: string): string {
  if (/^[a-zA-Z0-9_./:=+-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

function parseDockerExecOrShell(raw: string): string | undefined {
  if (raw.startsWith("[")) {
    try {
      const arr = JSON.parse(raw) as unknown;
      if (Array.isArray(arr) && arr.every((x) => typeof x === "string") && arr.length > 0) {
        return arr.map(shellQuoteArg).join(" ");
      }
    } catch {
      return undefined;
    }
  }
  return raw.length > 0 ? raw : undefined;
}

function detectPackageManager(files: Map<string, string>): {
  install: string;
  runPrefix: string;
  evidence: string;
} {
  if (files.has("pnpm-lock.yaml")) {
    return { install: "pnpm install --frozen-lockfile", runPrefix: "pnpm run", evidence: "pnpm-lock.yaml" };
  }
  if (files.has("yarn.lock")) {
    return { install: "yarn install --frozen-lockfile", runPrefix: "yarn", evidence: "yarn.lock" };
  }
  if (files.has("package-lock.json")) {
    return { install: "npm ci", runPrefix: "npm run", evidence: "package-lock.json" };
  }
  return { install: "npm install", runPrefix: "npm run", evidence: "package.json (no lockfile detected)" };
}

function extractEnvNamesFromExample(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).replace(/^export\s+/, "").trim();
    if (isValidEnvName(key) && !IGNORED_ENV_NAMES.has(key)) {
      names.push(key);
    }
  }
  return names;
}

function extractEnvNamesFromSource(text: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /\bprocess\.env\.([A-Za-z_][A-Za-z0-9_]*)\b/g,
    /\bprocess\.env\[["']([A-Za-z_][A-Za-z0-9_]*)["']\]/g,
    /\bimport\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)\b/g,
    /\bos\.environ(?:\.get)?\(["']([A-Za-z_][A-Za-z0-9_]*)["']/g,
    /\bos\.environ\[["']([A-Za-z_][A-Za-z0-9_]*)["']\]/g,
    /\bos\.getenv\(["']([A-Za-z_][A-Za-z0-9_]*)["']/g,
    /\bos\.Getenv\(["']([A-Za-z_][A-Za-z0-9_]*)["']\)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const name = m[1];
      if (name && isValidEnvName(name) && !IGNORED_ENV_NAMES.has(name)) {
        found.add(name);
      }
    }
  }
  // Support destructuring: const { FOO, BAR: bar, BAZ = "x" } = process.env / import.meta.env
  const destructureRe = /\{([^{}]+)\}\s*=\s*(?:process\.env|import\.meta\.env)\b/g;
  let dm: RegExpExecArray | null;
  while ((dm = destructureRe.exec(text)) !== null) {
    const body = dm[1];
    if (!body) continue;
    for (const part of body.split(",")) {
      const trimmed = part.trim();
      if (!trimmed || trimmed.startsWith("...")) continue;
      // Original property name is before ":" (alias) or "=" (default)
      const keyMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\b/);
      const name = keyMatch?.[1];
      if (name && isValidEnvName(name) && !IGNORED_ENV_NAMES.has(name)) {
        found.add(name);
      }
    }
  }

  return [...found];
}

function detectHealthAndWebhookRoutes(files: Map<string, string>): {
  liveness: string;
  livenessDetected: boolean;
  readiness?: string;
  routes: HttpRoute[];
  evidence: string;
} {
  let liveness = "/health";
  let livenessDetected = false;
  let readiness: string | undefined;
  let evidence = "default /health (no explicit health route file found)";
  const routes: HttpRoute[] = [];
  const seenRoutes = new Set<string>();

  for (const rel of [...files.keys()].sort()) {
    if (/(?:^|\/)(?:app|src\/app|pages|src\/pages)\/api\/health(?:\/route)?\.[tj]sx?$/.test(rel)) {
      liveness = "/api/health";
      livenessDetected = true;
      evidence = rel;
    } else if (/(?:^|\/)(?:app|src\/app|pages|src\/pages)\/api\/ready(?:\/route)?\.[tj]sx?$/.test(rel)) {
      readiness = "/api/ready";
    } else if (/(?:^|\/)(?:src\/)?routes\/api[./]health\.[tj]sx?$/.test(rel)) {
      liveness = "/api/health";
      livenessDetected = true;
      evidence = rel;
    }

    // Detect webhook routes — ALWAYS default to "authenticated" (never bypass login gate from filename alone!)
    const webhookMatch = rel.match(
      /(?:^|\/)(?:app|src\/app|pages|src\/pages|src\/routes)\/(api\/[^/]*webhook[^/.]*|webhooks\/[^/.]+)/i,
    );
    if (webhookMatch?.[1]) {
      const rawRoute = `/${webhookMatch[1].replace(/\/route$/, "").replace(/\.[tj]sx?$/, "")}`;
      if (!seenRoutes.has(rawRoute)) {
        seenRoutes.add(rawRoute);
        routes.push({
          path: rawRoute,
          access: "authenticated",
          methods: ["POST"],
        });
      }
    }
  }

  return {
    liveness,
    livenessDetected,
    ...(readiness ? { readiness } : {}),
    routes,
    evidence,
  };
}

function detectDatabase(
  files: Map<string, string>,
  allDeps: Record<string, string>,
  scripts: Record<string, string>,
  consumers: string[],
  needsConfirmation: ConfirmationQuestion[],
): {
  database?: DatabaseSpec;
  evidence?: string;
} {
  const prismaSchemaText = files.get("prisma/schema.prisma");
  const hasPrisma = prismaSchemaText !== undefined;
  let engine: "postgres" | "sqlite" | undefined;
  let dbEnvVar = "DATABASE_URL";
  const extensions = new Set<string>();
  const migrations: Array<{ step: string; command: string }> = [];
  let seed: { command: string } | undefined;
  let evidence = "";

  if (hasPrisma) {
    const datasourceBlockMatch = prismaSchemaText.match(/\bdatasource\s+\w+\s*\{([\s\S]*?)\}/);
    const datasourceBody = datasourceBlockMatch?.[1] ?? prismaSchemaText;
    const providerMatch = datasourceBody.match(/\bprovider\s*=\s*"([^"]+)"/i);
    const provider = providerMatch?.[1]?.toLowerCase();
    const urlEnvMatch = datasourceBody.match(/\burl\s*=\s*env\(\s*"([^"]+)"\s*\)/i);
    if (urlEnvMatch?.[1] && isValidEnvName(urlEnvMatch[1])) {
      dbEnvVar = urlEnvMatch[1];
    }
    if (provider === "sqlite") {
      engine = "sqlite";
    } else if (provider === "postgresql" || provider === "postgres") {
      engine = "postgres";
    } else if (provider) {
      needsConfirmation.push({
        id: "unsupported-prisma-provider",
        field: "database.engine",
        reason: `prisma/schema.prisma declares unsupported provider "${provider}" (88mph supports "postgres" and "sqlite"). Confirm database engine or configure an external database.`,
        currentValue: provider,
        suggestedOptions: ["postgres", "sqlite"],
      });
      return {};
    }

    const extMatch = prismaSchemaText.match(/extensions\s*=\s*\[([^\]]+)\]/);
    if (extMatch?.[1]) {
      for (const raw of extMatch[1].split(",")) {
        const cleaned = raw.trim().replace(/\(.*\)$/, "").replace(/^["']|["']$/g, "");
        if (cleaned) extensions.add(cleaned);
      }
    }
    migrations.push({ step: "apply prisma migrations", command: "npx prisma migrate deploy" });
    if (files.has("prisma/seed.ts") || files.has("prisma/seed.js") || files.has("prisma/seed.mjs")) {
      seed = { command: "npx prisma db seed" };
    }
    evidence = "prisma/schema.prisma";
  } else if (
    "pg" in allDeps ||
    "postgres" in allDeps ||
    "@neondatabase/serverless" in allDeps
  ) {
    engine = "postgres";
    evidence = "database dependency in package.json (pg/postgres)";
  } else if ("better-sqlite3" in allDeps || "sqlite3" in allDeps || "sqlite" in allDeps) {
    engine = "sqlite";
    evidence = "sqlite dependency in package.json";
  } else {
    // Inspect Python dependency files (requirements.txt / pyproject.toml)
    const pyDepsText = `${files.get("requirements.txt") ?? ""}\n${files.get("pyproject.toml") ?? ""}`;
    if (/\b(?:psycopg2?(?:-binary)?|asyncpg|pg8000)\b/i.test(pyDepsText)) {
      engine = "postgres";
      evidence = "Python PostgreSQL driver in requirements.txt / pyproject.toml";
    } else if (/\b(?:aiosqlite|pysqlite3|sqlite3)\b/i.test(pyDepsText)) {
      engine = "sqlite";
      evidence = "Python SQLite driver in requirements.txt / pyproject.toml";
    }
  }

  if (engine === "postgres") {
    for (const [rel, sql] of files.entries()) {
      if (!rel.endsWith(".sql") || !sql) continue;
      for (const ext of ["vector", "pgvector", "pg_trgm", "pgcrypto", "uuid-ossp", "citext"]) {
        if (new RegExp(`CREATE\\s+EXTENSION[^;]*\\b${ext}\\b`, "i").test(sql)) {
          extensions.add(ext === "vector" ? "pgvector" : ext);
        }
      }
    }
  }

  if (engine && migrations.length === 0) {
    const migrateScript = Object.keys(scripts).find((k) =>
      /^(?:db:migrate|migrate|migrate:deploy|db:push)$/.test(k),
    );
    if (migrateScript) {
      migrations.push({ step: "run database migrations", command: `npm run ${migrateScript}` });
    }
  }

  if (!engine) return {};

  const target: DatabaseSpec["targets"][number] = {
    name: "main",
    envVar: dbEnvVar,
    consumers,
    ...(migrations.length > 0 ? { migrations } : {}),
    ...(seed ? { seed } : {}),
  };

  // Do NOT fabricate a Postgres version when none was observed in the repository
  const database: DatabaseSpec = {
    engine,
    ...(engine === "postgres" && extensions.size > 0 ? { extensions: [...extensions].sort() } : {}),
    targets: [target],
  };

  return { database, evidence };
}

export function discoverProject(inputPath: string, options: DiscoverOptions = {}): DiscoveryResult {
  const snapshot = loadSourceSnapshot(inputPath);
  const { files, sourceKind, truncated } = snapshot;

  const detected: DetectedItem[] = [];
  const needsConfirmation: ConfirmationQuestion[] = [];

  if (truncated) {
    needsConfirmation.push({
      id: "scan-truncated",
      field: "$",
      reason: `Source tree exceeded the ${MAX_SCAN_FILES}-file static scan cap; review manifest completeness for files beyond the scan limit.`,
      currentValue: { scannedFileCount: files.size, cap: MAX_SCAN_FILES },
    });
  }

  const pkg = parseJsonText<PackageJsonShape>(files.get("package.json"));
  const dockerfiles = [...files.keys()]
    .filter((rel) => {
      const base = basename(rel);
      return base === "Dockerfile" || base.startsWith("Dockerfile.");
    })
    .sort();
  const allDeps: Record<string, string> = {
    ...(pkg?.dependencies ?? {}),
    ...(pkg?.devDependencies ?? {}),
  };
  const scripts: Record<string, string> = pkg?.scripts ?? {};
  const isMonorepo = files.has("pnpm-workspace.yaml") || Boolean(pkg?.workspaces);

  // 1. Build & Runtime
  let build: BuildSpec;
  let defaultStart = "node server.js";
  let defaultPort = 3000;
  let startConfirmed = false;
  let portConfirmed = false;

  if (pkg) {
    const pm = detectPackageManager(files);
    const nodeVersion = parseNodeMajorVersion(pkg.engines?.node);
    const hasBuildScript = typeof scripts.build === "string" && scripts.build.trim().length > 0;

    if (dockerfiles.length > 0 && !scripts.start) {
      const dfPath = dockerfiles[0]!;
      const dfInfo = parseDockerfileRuntime(files.get(dfPath));
      build = { strategy: "dockerfile", dockerfile: dfPath, arch: "amd64" };
      if (dfInfo.start) {
        defaultStart = dfInfo.start;
        startConfirmed = true;
      } else {
        defaultStart = "node index.js";
        needsConfirmation.push({
          id: "dockerfile-start-command",
          field: "services[0].start",
          reason: `Dockerfile (${dfPath}) has no parseable CMD/ENTRYPOINT; confirm the container startup command.`,
          currentValue: defaultStart,
        });
      }
      if (dfInfo.port !== undefined) {
        defaultPort = dfInfo.port;
        portConfirmed = true;
      }
      detected.push({ field: "build", value: build, confidence: "medium", evidence: dfPath });
    } else {
      build = {
        strategy: "commands",
        runtime: { language: "node", version: nodeVersion },
        install: pm.install,
        ...(hasBuildScript ? { build: `${pm.runPrefix} build` } : {}),
      };
      detected.push({ field: "build", value: build, confidence: "high", evidence: `${pm.evidence} + package.json` });
      if (dockerfiles.length > 0) {
        needsConfirmation.push({
          id: "build-strategy",
          field: "build.strategy",
          reason: `Both package.json scripts and Dockerfile (${dockerfiles[0]}) were found; defaulted to command-based build.`,
          currentValue: "commands",
          suggestedOptions: ["commands", "dockerfile"],
        });
      }

      if ("next" in allDeps) {
        defaultStart = scripts.start ? `${pm.runPrefix} start` : "npx next start";
        startConfirmed = true;
        detected.push({ field: "framework", value: "nextjs", confidence: "high", evidence: "package.json (next)" });
      } else if ("@tanstack/react-start" in allDeps) {
        defaultStart = scripts.start ? `${pm.runPrefix} start` : "node .output/server/index.mjs";
        startConfirmed = true;
        detected.push({
          field: "framework",
          value: "tanstack-start",
          confidence: "high",
          evidence: "package.json (@tanstack/react-start)",
        });
      } else if ("vite" in allDeps && !scripts.start) {
        if (scripts.preview) {
          defaultStart = `${pm.runPrefix} preview -- --host 0.0.0.0 --port 3000`;
          startConfirmed = true;
          portConfirmed = true;
        } else {
          defaultStart = "npx vite preview --host 0.0.0.0 --port 3000";
          portConfirmed = true;
          needsConfirmation.push({
            id: "vite-start-command",
            field: "services[0].start",
            reason: "Vite project has neither scripts.start nor scripts.preview; defaulted to npx vite preview. Confirm the production start command.",
            currentValue: defaultStart,
          });
        }
        detected.push({ field: "framework", value: "vite", confidence: "high", evidence: "package.json (vite)" });
      } else if (scripts.start) {
        defaultStart = `${pm.runPrefix} start`;
        startConfirmed = true;
      } else if (typeof pkg.main === "string" && pkg.main.trim().length > 0) {
        defaultStart = `node ${pkg.main.trim()}`;
        needsConfirmation.push({
          id: "node-start-command",
          field: "services[0].start",
          reason: `No scripts.start or recognized framework found; inferred start from package.json main ("${pkg.main}").`,
          currentValue: defaultStart,
        });
      } else {
        needsConfirmation.push({
          id: "node-start-command",
          field: "services[0].start",
          reason: "No scripts.start, package.json main, or recognized framework found; confirm the Node entrypoint command.",
          currentValue: defaultStart,
        });
      }
    }
  } else if (files.has("pyproject.toml") || files.has("requirements.txt")) {
    const hasReq = files.has("requirements.txt");
    build = {
      strategy: "commands",
      runtime: { language: "python", version: "3.12" },
      install: hasReq ? "pip install -r requirements.txt" : "pip install .",
    };
    defaultStart = "uvicorn main:app --host 0.0.0.0 --port 8000";
    defaultPort = 8000;
    detected.push({
      field: "build",
      value: build,
      confidence: "medium",
      evidence: hasReq ? "requirements.txt" : "pyproject.toml",
    });
    needsConfirmation.push({
      id: "python-start-command",
      field: "services[0].start",
      reason: "Python app detected; confirm the exact production server start command and port.",
      currentValue: defaultStart,
    });
  } else if (files.has("go.mod")) {
    const goVersion = parseGoVersion(files.get("go.mod"));
    const mainPkgDirs = new Set<string>();
    for (const [rel, text] of files.entries()) {
      if (!rel.endsWith(".go") || !text) continue;
      if (/^\s*package\s+main\b/m.test(text) && /\bfunc\s+main\s*\(/.test(text)) {
        const idx = rel.lastIndexOf("/");
        mainPkgDirs.add(idx === -1 ? "." : `./${rel.slice(0, idx)}`);
      }
    }
    const sortedMainDirs = [...mainPkgDirs].sort();
    const goTarget = sortedMainDirs.length === 1 ? sortedMainDirs[0]! : sortedMainDirs[0] ?? ".";
    build = {
      strategy: "commands",
      runtime: { language: "go", version: goVersion },
      install: "go mod download",
      build: `mkdir -p ./bin && go build -o ./bin/server ${goTarget}`,
    };
    defaultStart = "./bin/server";
    defaultPort = 8080;
    if (sortedMainDirs.length === 1) {
      startConfirmed = true;
    } else {
      needsConfirmation.push({
        id: "go-build-target",
        field: "build.build",
        reason:
          sortedMainDirs.length === 0
            ? "Could not locate a Go `package main` entrypoint; confirm the Go build target path."
            : `Found multiple Go main packages (${sortedMainDirs.join(", ")}); defaulted to "${goTarget}". Confirm the server build target.`,
        currentValue: build.build,
        ...(sortedMainDirs.length > 1 ? { suggestedOptions: sortedMainDirs } : {}),
      });
    }
    detected.push({ field: "build", value: build, confidence: sortedMainDirs.length === 1 ? "high" : "medium", evidence: `go.mod (go ${goVersion})` });
  } else if (dockerfiles.length > 0) {
    const dfPath = dockerfiles[0]!;
    const dfInfo = parseDockerfileRuntime(files.get(dfPath));
    build = { strategy: "dockerfile", dockerfile: dfPath, arch: "amd64" };
    if (dfInfo.start) {
      defaultStart = dfInfo.start;
      startConfirmed = true;
    } else {
      defaultStart = "node server.js";
      needsConfirmation.push({
        id: "dockerfile-start-command",
        field: "services[0].start",
        reason: `Dockerfile (${dfPath}) has no parseable CMD/ENTRYPOINT; confirm the container startup command.`,
        currentValue: defaultStart,
      });
    }
    if (dfInfo.port !== undefined) {
      defaultPort = dfInfo.port;
      portConfirmed = true;
    }
    detected.push({ field: "build", value: build, confidence: "medium", evidence: dfPath });
  } else {
    build = {
      strategy: "commands",
      runtime: { language: "node", version: "22" },
      install: "npm install",
    };
    needsConfirmation.push({
      id: "unknown-stack",
      field: "build",
      reason: "Could not detect package.json, pyproject.toml, go.mod, or Dockerfile; defaulted to Node 22.",
      currentValue: build,
    });
  }

  // Try to infer explicit port from start script (--port N / -p N) when not already confirmed
  if (!portConfirmed) {
    const startPortMatch = defaultStart.match(/(?:--port|-p)[=\s]+(\d{2,5})\b/);
    if (startPortMatch?.[1]) {
      const parsed = Number.parseInt(startPortMatch[1], 10);
      if (parsed >= 1 && parsed <= 65535) {
        defaultPort = parsed;
        portConfirmed = true;
      }
    }
  }
  if (!portConfirmed) {
    needsConfirmation.push({
      id: "http-port",
      field: "services[0].port",
      reason: `No explicit port was detected from Dockerfile EXPOSE or start flags; defaulted to ${defaultPort}. Confirm the port your HTTP server listens on.`,
      currentValue: defaultPort,
    });
  }

  // 2. Services (web + optional worker)
  const routeInfo = detectHealthAndWebhookRoutes(files);
  const services: Service[] = [
    {
      name: "web",
      kind: "http",
      isolation: "colocatable",
      start: defaultStart,
      port: defaultPort,
      health: {
        liveness: routeInfo.liveness,
        ...(routeInfo.readiness ? { readiness: routeInfo.readiness } : {}),
      },
      shutdown: { signal: "SIGTERM", timeout: "PT30S" },
      ...(routeInfo.routes.length > 0 ? { routes: routeInfo.routes } : {}),
    },
  ];
  detected.push({
    field: "services[0].health.liveness",
    value: routeInfo.liveness,
    confidence: routeInfo.livenessDetected ? "high" : "low",
    evidence: routeInfo.evidence,
  });
  if (!routeInfo.livenessDetected) {
    needsConfirmation.push({
      id: "health-liveness-route",
      field: "services[0].health.liveness",
      reason: `No explicit health route file was found; defaulted to "${routeInfo.liveness}". Confirm your app serves HTTP 2xx on this path.`,
      currentValue: routeInfo.liveness,
    });
  }
  if (routeInfo.routes.length > 0) {
    needsConfirmation.push({
      id: "webhook-routes",
      field: "services[0].routes",
      reason: `Detected ${routeInfo.routes.length} webhook-named route(s) and defaulted them to "authenticated" (safe). Switch to "public_callback" ONLY after confirming signature verification.`,
      currentValue: routeInfo.routes.map((r) => ({ path: r.path, access: r.access })),
      suggestedOptions: ["authenticated", "public_callback"],
    });
  }

  const workerScriptName = Object.keys(scripts).find((k) => /^(?:worker|start:worker|queue:worker)$/.test(k));
  const hasWorker = Boolean(workerScriptName);
  const allConsumers = hasWorker ? ["web", "worker"] : ["web"];

  // 3. Database
  const dbDetection = detectDatabase(files, allDeps, scripts, allConsumers, needsConfirmation);
  if (hasWorker) {
    const pm = detectPackageManager(files);
    const workerScriptBody = scripts[workerScriptName!] ?? "";
    const workerMentionsPoll = /poll|job|queue/i.test(workerScriptBody);
    services.push({
      name: "worker",
      kind: "worker",
      optional: true,
      isolation: "colocatable",
      start: `${pm.runPrefix} ${workerScriptName}`,
      trigger: {
        kind: "custom",
        description: `Background worker (${workerScriptName})`,
      },
    });
    detected.push({
      field: "services[1]",
      value: "worker",
      confidence: "high",
      evidence: `package.json scripts.${workerScriptName}`,
    });
    needsConfirmation.push({
      id: "worker-trigger",
      field: "services[1].trigger",
      reason: `Worker "${workerScriptName}" defaulted to trigger kind "custom". Confirm whether it polls a database target ("database-poll"), consumes a queue ("queue"), or uses a custom trigger.`,
      currentValue: "custom",
      suggestedOptions: dbDetection.database
        ? ["database-poll", "queue", "custom"]
        : ["queue", "custom"],
    });
    if (workerMentionsPoll || hasWorker) {
      needsConfirmation.push({
        id: "container-packing",
        field: "deployment.containers",
        reason:
          "Multiple workloads detected (web + worker). By default 88mph packs colocatable services into 1 container; confirm if you want 1 container or separate containers.",
        currentValue: "default (1 container)",
        suggestedOptions: ["1 container (colocated)", "2 containers (split web + worker)"],
      });
    }
  }

  if (isMonorepo) {
    needsConfirmation.push({
      id: "monorepo-workloads",
      field: "services",
      reason:
        "Workspace/monorepo layout detected. Review whether additional workspace apps/services should be added to services[] and packed into 1 or N containers.",
      currentValue: services.map((s) => s.name),
    });
  }

  if (dbDetection.database) {
    detected.push({
      field: "database",
      value: { engine: dbDetection.database.engine, extensions: dbDetection.database.extensions ?? [] },
      confidence: "high",
      evidence: dbDetection.evidence ?? "database detection",
    });
    needsConfirmation.push({
      id: "database-placement",
      field: "deployment.database.placement",
      reason: `Detected ${dbDetection.database.engine} database. Choose managed RDS vs embedded in-container DB (persistent volume + S3 backup, maxReplicas: 1) vs external DATABASE_URL (and confirm Postgres version if needed).`,
      currentValue: "omitted (88mph onboarding default)",
      suggestedOptions:
        dbDetection.database.engine === "sqlite"
          ? ["embedded", "external"]
          : ["managed", "embedded", "external"],
    });
  }

  // 4. Env vars & secrets (track per-service consumers when worker is present!)
  const envConsumerMap = new Map<string, Set<string>>();
  const addEnvConsumer = (name: string, consumer: string): void => {
    let set = envConsumerMap.get(name);
    if (!set) {
      set = new Set<string>();
      envConsumerMap.set(name, set);
    }
    set.add(consumer);
  };

  for (const exampleName of [".env.example", ".env.template", ".env.sample"]) {
    const text = files.get(exampleName);
    if (text) {
      for (const k of extractEnvNamesFromExample(text)) {
        for (const c of allConsumers) addEnvConsumer(k, c);
      }
    }
  }

  let sawHmac = false;
  let sawOidc = false;
  const sawS3 = "@aws-sdk/client-s3" in allDeps;
  const sawOtel = Object.keys(allDeps).some((d) => d.startsWith("@opentelemetry/"));

  for (const [rel, text] of files.entries()) {
    if (!text) continue;
    const ext = extname(rel).toLowerCase();
    if (!SOURCE_EXTENSIONS.has(ext)) continue;
    const isWorkerFile = hasWorker && /(?:^|\/)(?:worker|workers|jobs|queues)\b/i.test(rel);
    for (const k of extractEnvNamesFromSource(text)) {
      if (isWorkerFile) {
        addEnvConsumer(k, "worker");
      } else {
        addEnvConsumer(k, "web");
      }
    }
    if (!sawHmac && /(?:stripe-signature|createHmac|constructEvent)/i.test(text)) sawHmac = true;
    if (!sawOidc && /(?:cognito|openid-client|next-auth|@clerk\/)/i.test(text)) sawOidc = true;
  }

  const dbTargetEnvVars = new Set<string>();
  if (dbDetection.database) {
    for (const target of dbDetection.database.targets) {
      dbTargetEnvVars.add(target.envVar);
      for (const c of allConsumers) addEnvConsumer(target.envVar, c);
    }
  }
  if (sawS3) {
    addEnvConsumer("UPLOADED_FILES_S3_BUCKET", "web");
    addEnvConsumer("UPLOADED_FILES_PUBLIC_BASE_URL", "web");
  }

  const envVars: EnvVarDeclaration[] = [...envConsumerMap.keys()].sort().map((name) => {
    const varConsumers = [...(envConsumerMap.get(name) ?? new Set(["web"]))].sort();
    const isPublicPrefix = BROWSER_PUBLIC_PREFIXES.some((p) => name.startsWith(p));
    if (isPublicPrefix) {
      return {
        name,
        kind: "public",
        phases: ["build", "runtime"],
        consumers: ["web"],
        required: false,
      };
    }
    const isDbConnVar = dbTargetEnvVars.has(name);
    if (isDbConnVar || SECRET_NAME_PATTERN.test(name)) {
      return {
        name,
        kind: "secret",
        phases: isDbConnVar ? ["install", "runtime"] : ["runtime"],
        consumers: varConsumers,
        required: isDbConnVar,
      };
    }
    return {
      name,
      kind: "config",
      phases: ["runtime"],
      consumers: varConsumers,
      required: false,
    };
  });

  if (envVars.length > 0) {
    detected.push({
      field: "env.vars",
      value: envVars.map((v) => `${v.name} (${v.kind})`),
      confidence: "medium",
      evidence: "static source scan + .env.example",
    });
    needsConfirmation.push({
      id: "env-classification",
      field: "env.vars",
      reason: `Auto-classified ${envVars.length} environment variable(s). Confirm required vs optional, secret vs config classification, and service consumers.`,
      currentValue: envVars.map((v) => ({ name: v.name, kind: v.kind, required: v.required, consumers: v.consumers })),
    });
  }

  // 5. Identity, Storage, Telemetry, Metadata
  const mechanisms: IdentityMechanism[] = [];
  if (sawOidc) mechanisms.push("oidc");
  if (sawHmac) mechanisms.push("hmac-webhook");
  if (mechanisms.length === 0) mechanisms.push("session-cookie");

  const rawAppName = options.appName ?? pkg?.name ?? snapshot.appNameHint;
  const cleanedAppName = rawAppName.replace(/^@[^/]+\//, "").trim() || "app";

  const manifest: HostingManifest = {
    $schema: SCHEMA_DOCUMENT_ID,
    manifestVersion: "0.2.0",
    build,
    services,
    ...(dbDetection.database ? { database: dbDetection.database } : {}),
    identity: {
      mode: sawOidc ? "hybrid" : "app-managed",
      mechanisms,
    },
    ...(envVars.length > 0 ? { env: { vars: envVars } } : {}),
    ...(sawS3
      ? {
          storage: {
            objectStorage: {
              envVar: "UPLOADED_FILES_S3_BUCKET",
              publicBaseUrlEnvVar: "UPLOADED_FILES_PUBLIC_BASE_URL",
            },
          },
        }
      : {}),
    telemetry: {
      logs: "stdout-json",
      ...(sawOtel ? { otel: { enabled: true, protocol: "otlp-http" } } : {}),
    },
    ...(routeInfo.livenessDetected
      ? {
          verification: {
            smokeRoutes: [{ path: routeInfo.liveness, expectStatus: 200, auth: "none" }],
          },
        }
      : {}),
    metadata: {
      appName: cleanedAppName,
      ...(options.provenance ? { provenance: options.provenance } : {}),
    },
  };

  if (!startConfirmed && !needsConfirmation.some((q) => q.field === "services[0].start")) {
    needsConfirmation.push({
      id: "start-command",
      field: "services[0].start",
      reason: `Confirm production start command ("${defaultStart}").`,
      currentValue: defaultStart,
    });
  }

  const validation = validateManifestInput(manifest);

  return {
    kitVersion: KIT_VERSION,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    sourceKind,
    scanTruncated: truncated,
    scannedFileCount: files.size,
    manifest,
    validation,
    detected,
    needsConfirmation,
  };
}
