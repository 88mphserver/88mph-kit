/**
 * Bounded, pure-Node ZIP archive reader (no external `unzip` binary, no temp files).
 *
 * Reads the Central Directory from a Buffer using only `node:zlib` (`inflateRawSync`),
 * enforcing:
 * - Hard maximum entry count and total expanded bytes (prevents zip bombs).
 * - Per-file byte cap (skips oversized binary/text entries safely).
 * - Strict Zip-Slip and symlink rejection (no leading "/", no "..", no symlinks).
 */

import { readFileSync, statSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

export interface ZipReadResult {
  files: Map<string, string>;
  truncated: boolean;
  appNameHint?: string;
}

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024; // 64 MiB compressed archive cap
const MAX_TOTAL_EXPANDED_BYTES = 16 * 1024 * 1024; // 16 MiB total expanded cap
const MAX_SINGLE_FILE_BYTES = 256 * 1024; // 256 KiB per text file

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      return i;
    }
  }
  return -1;
}

function normalizeSafeEntryPath(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, "/");
  if (!cleaned || cleaned.startsWith("/") || /^[a-zA-Z]:/.test(cleaned)) {
    return null;
  }
  const parts = cleaned.split("/").filter((p) => p.length > 0 && p !== ".");
  if (parts.length === 0 || parts.includes("..")) {
    return null;
  }
  if (parts[0] === "__MACOSX") return null;
  return parts.join("/");
}

export function readZipArchiveBounded(
  zipPath: string,
  maxEntries: number,
  ignoredDirs: ReadonlySet<string>,
): ZipReadResult {
  const stat = statSync(zipPath);
  if (stat.size > MAX_ARCHIVE_BYTES) {
    throw new Error(`ZIP archive exceeds maximum supported size (${MAX_ARCHIVE_BYTES} bytes): ${zipPath}`);
  }
  const buf = readFileSync(zipPath);
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error(`Invalid ZIP archive (missing End of Central Directory): ${zipPath}`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset >= buf.length) {
    throw new Error(`Invalid ZIP archive (central directory out of bounds): ${zipPath}`);
  }

  const rawFiles = new Map<string, string>();
  let totalExpanded = 0;
  let truncated = false;
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CD_SIGNATURE) {
      break;
    }
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const externalAttrs = buf.readUInt32LE(cursor + 38);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const rawName = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    // Skip directories and POSIX symlinks (mode 0120000)
    if (rawName.endsWith("/")) continue;
    const posixMode = (externalAttrs >>> 16) & 0o170000;
    if (posixMode === 0o120000) continue;

    const safePath = normalizeSafeEntryPath(rawName);
    if (!safePath) continue;

    const segments = safePath.split("/");
    if (segments.some((seg) => ignoredDirs.has(seg))) continue;

    if (rawFiles.size >= maxEntries) {
      truncated = true;
      break;
    }

    if (uncompressedSize > MAX_SINGLE_FILE_BYTES) {
      // Record empty marker so path-based checks know the file exists without loading huge blobs
      rawFiles.set(safePath, "");
      continue;
    }
    if (totalExpanded + uncompressedSize > MAX_TOTAL_EXPANDED_BYTES) {
      truncated = true;
      break;
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== LOCAL_SIGNATURE) {
      continue;
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) continue;

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    const remainingBudget = MAX_TOTAL_EXPANDED_BYTES - totalExpanded;
    if (remainingBudget <= 0) {
      truncated = true;
      break;
    }

    let contentBuf: Buffer;
    if (compressionMethod === 0) {
      if (compressedSlice.length > MAX_SINGLE_FILE_BYTES) {
        rawFiles.set(safePath, "");
        continue;
      }
      contentBuf = compressedSlice;
    } else if (compressionMethod === 8) {
      try {
        contentBuf = inflateRawSync(compressedSlice, {
          maxOutputLength: Math.min(MAX_SINGLE_FILE_BYTES, remainingBudget),
        });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") {
          if (remainingBudget < MAX_SINGLE_FILE_BYTES) {
            truncated = true;
            break;
          }
          rawFiles.set(safePath, "");
        }
        continue;
      }
    } else {
      continue;
    }

    if (contentBuf.length > MAX_SINGLE_FILE_BYTES) {
      rawFiles.set(safePath, "");
      continue;
    }
    if (totalExpanded + contentBuf.length > MAX_TOTAL_EXPANDED_BYTES) {
      truncated = true;
      break;
    }

    totalExpanded += contentBuf.length;
    rawFiles.set(safePath, contentBuf.toString("utf8"));
  }

  // Unwrap single top-level directory if every file shares the same root folder
  const allPaths = [...rawFiles.keys()];
  const topDirs = new Set(allPaths.map((p) => (p.includes("/") ? p.split("/")[0]! : "")));
  let appNameHint: string | undefined;
  let files = rawFiles;

  if (topDirs.size === 1) {
    const onlyTop = [...topDirs][0]!;
    if (onlyTop.length > 0) {
      appNameHint = onlyTop;
      const unwrapped = new Map<string, string>();
      const prefix = `${onlyTop}/`;
      for (const [k, v] of rawFiles.entries()) {
        unwrapped.set(k.startsWith(prefix) ? k.slice(prefix.length) : k, v);
      }
      files = unwrapped;
    }
  }

  return {
    files,
    truncated,
    ...(appNameHint ? { appNameHint } : {}),
  };
}
