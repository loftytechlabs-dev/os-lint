import { resolve } from "node:path";
import type { FileSystemProvider, FsDirEntry, FsStats } from "../../src/types.js";

export interface VirtualNodeOptions {
  type: "file" | "directory" | "symlink";
  content?: string | Buffer;
  mode?: number;
  brokenSymlink?: boolean;
  readErrorCode?: string;
}

interface InternalDir {
  type: "directory";
  mode: number;
  readErrorCode?: string;
  children: Map<string, InternalNode>;
}

interface InternalFile {
  type: "file";
  content: Buffer;
  mode: number;
  readErrorCode?: string;
}

interface InternalSymlink {
  type: "symlink";
  broken: boolean;
  mode: number;
}

type InternalNode = InternalDir | InternalFile | InternalSymlink;

function makeErrno(code: string, message: string): NodeJS.ErrnoException {
  const err = new Error(message) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

export class VirtualFileSystem implements FileSystemProvider {
  private readonly root: InternalDir = {
    type: "directory",
    mode: 0o755,
    children: new Map(),
  };

  private readonly rootPrefix: string;

  constructor(rootPath = "/virtual-project", files?: Record<string, string | Buffer>) {
    this.rootPrefix = resolve(rootPath).replace(/[\\/]+$/, "");
    if (files) {
      for (const [rel, content] of Object.entries(files)) {
        this.addFile(rel, content);
      }
    }
  }

  getRootPath(): string {
    return this.rootPrefix;
  }

  private splitRelative(targetPath: string): string[] {
    const normalized = targetPath.replace(/\\/g, "/");
    const rootNorm = this.rootPrefix.replace(/\\/g, "/");
    let rel = normalized;
    if (normalized === rootNorm) {
      return [];
    }
    if (normalized.startsWith(rootNorm + "/")) {
      rel = normalized.slice(rootNorm.length + 1);
    }
    return rel.split("/").filter((s) => s !== "" && s !== ".");
  }

  private ensureDir(segments: readonly string[]): InternalDir {
    let curr = this.root;
    for (const seg of segments) {
      const existing = curr.children.get(seg);
      if (existing) {
        if (existing.type !== "directory") {
          throw new Error(`Expected directory at ${seg}`);
        }
        curr = existing;
      } else {
        const next: InternalDir = {
          type: "directory",
          mode: 0o755,
          children: new Map(),
        };
        curr.children.set(seg, next);
        curr = next;
      }
    }
    return curr;
  }

  addDirectory(relPath: string, opts: { mode?: number; readErrorCode?: string } = {}): void {
    const segs = relPath.replace(/\\/g, "/").split("/").filter(Boolean);
    const dir = this.ensureDir(segs);
    if (opts.mode !== undefined) dir.mode = opts.mode;
    if (opts.readErrorCode !== undefined) dir.readErrorCode = opts.readErrorCode;
  }

  addFile(
    relPath: string,
    content: string | Buffer,
    opts: { mode?: number; readErrorCode?: string } = {}
  ): void {
    const segs = relPath.replace(/\\/g, "/").split("/").filter(Boolean);
    const name = segs.pop();
    if (!name) throw new Error("File path must not be empty");
    const parent = this.ensureDir(segs);
    const buf = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    parent.children.set(name, {
      type: "file",
      content: buf,
      mode: opts.mode ?? 0o644,
      ...(opts.readErrorCode !== undefined ? { readErrorCode: opts.readErrorCode } : {}),
    });
  }

  addSymlink(relPath: string, broken = false): void {
    const segs = relPath.replace(/\\/g, "/").split("/").filter(Boolean);
    const name = segs.pop();
    if (!name) throw new Error("Symlink path must not be empty");
    const parent = this.ensureDir(segs);
    parent.children.set(name, {
      type: "symlink",
      broken,
      mode: 0o777,
    });
  }

  private lookup(targetPath: string): InternalNode | null {
    const segs = this.splitRelative(targetPath);
    let curr: InternalNode = this.root;
    for (const seg of segs) {
      if (curr.type !== "directory") return null;
      const next = curr.children.get(seg);
      if (!next) return null;
      curr = next;
    }
    return curr;
  }

  async readdir(dirPath: string): Promise<readonly FsDirEntry[]> {
    const node = this.lookup(dirPath);
    if (!node) throw makeErrno("ENOENT", `ENOENT: ${dirPath}`);
    if (node.type !== "directory") throw makeErrno("ENOTDIR", `ENOTDIR: ${dirPath}`);
    if (node.readErrorCode) {
      throw makeErrno(node.readErrorCode, `${node.readErrorCode}: cannot read directory ${dirPath}`);
    }
    const entries: FsDirEntry[] = [];
    for (const [name, child] of node.children.entries()) {
      entries.push({
        name,
        isFile: () => child.type === "file",
        isDirectory: () => child.type === "directory",
        isSymbolicLink: () => child.type === "symlink",
      });
    }
    return entries;
  }

  async stat(targetPath: string): Promise<FsStats> {
    const node = this.lookup(targetPath);
    if (!node) throw makeErrno("ENOENT", `ENOENT: ${targetPath}`);
    if (node.type === "symlink") {
      if (node.broken) throw makeErrno("ENOENT", `ENOENT: broken symlink ${targetPath}`);
      return {
        size: 0,
        mode: node.mode,
        isFile: () => true,
        isDirectory: () => false,
        isSymbolicLink: () => false,
      };
    }
    return {
      size: node.type === "file" ? node.content.length : 0,
      mode: node.mode,
      isFile: () => node.type === "file",
      isDirectory: () => node.type === "directory",
      isSymbolicLink: () => false,
    };
  }

  async lstat(targetPath: string): Promise<FsStats> {
    const node = this.lookup(targetPath);
    if (!node) throw makeErrno("ENOENT", `ENOENT: ${targetPath}`);
    return {
      size: node.type === "file" ? node.content.length : 0,
      mode: node.mode,
      isFile: () => node.type === "file",
      isDirectory: () => node.type === "directory",
      isSymbolicLink: () => node.type === "symlink",
    };
  }

  async readFile(filePath: string): Promise<Buffer> {
    const node = this.lookup(filePath);
    if (!node) throw makeErrno("ENOENT", `ENOENT: ${filePath}`);
    if (node.type !== "file") throw makeErrno("EISDIR", `EISDIR: ${filePath}`);
    if (node.readErrorCode) {
      throw makeErrno(node.readErrorCode, `${node.readErrorCode}: cannot read file ${filePath}`);
    }
    return node.content;
  }
}
