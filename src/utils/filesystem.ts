import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import type { FileSystemProvider, FsDirEntry, FsStats } from "../types.js";

export class NodeFileSystem implements FileSystemProvider {
  async readdir(dirPath: string): Promise<readonly FsDirEntry[]> {
    return readdir(dirPath, { withFileTypes: true });
  }

  async stat(targetPath: string): Promise<FsStats> {
    return stat(targetPath);
  }

  async lstat(targetPath: string): Promise<FsStats> {
    return lstat(targetPath);
  }

  async readFile(filePath: string): Promise<Buffer> {
    return readFile(filePath);
  }

  async realpath(targetPath: string): Promise<string> {
    return realpath(targetPath);
  }
}

const KNOWN_BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".tiff", ".avif",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp3", ".wav", ".ogg", ".flac", ".mp4", ".webm", ".mov", ".avi",
  ".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar", ".tgz",
  ".pdf", ".exe", ".dll", ".so", ".dylib", ".node", ".wasm", ".bin", ".dat",
  ".pyc", ".class", ".o", ".a", ".lib", ".sqlite", ".db",
]);

export function isKnownBinaryExtension(extLower: string): boolean {
  return KNOWN_BINARY_EXTENSIONS.has(extLower);
}

/**
 * Inspects a sample buffer to detect binary data (NUL byte or high control-char ratio).
 */
export function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192);
  if (sampleLen === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const byte = buf[i]!;
    if (byte === 0) {
      return true;
    }
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) {
      suspicious++;
    }
  }
  return suspicious / sampleLen > 0.1;
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export function decodeUtf8Strict(buf: Buffer): string | null {
  try {
    // Strip UTF-8 BOM if present while keeping strict validation
    const slice =
      buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
        ? buf.subarray(3)
        : buf;
    return utf8Decoder.decode(slice);
  } catch {
    return null;
  }
}
