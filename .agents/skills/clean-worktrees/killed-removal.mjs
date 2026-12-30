import fs from "node:fs";
import path from "node:path";

const fold = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
const samePath = (a, b) => fold(a) === fold(b);
const BATCH = 64;

export async function writtenSince(dir, sinceMs, stop = () => false) {
  if (!Number.isFinite(sinceMs)) throw new Error("the log does not say when the run was stopped");
  const dirs = [dir];
  while (dirs.length) {
    if (stop()) throw new Error("the check was stopped before it ended");
    const at = dirs.pop();
    const files = [];
    for (const item of await fs.promises.readdir(at, { withFileTypes: true })) {
      const p = path.join(at, item.name);
      if (item.isDirectory()) dirs.push(p);
      else if (!item.name.endsWith(".stackdump")) files.push(p);
    }
    for (let i = 0; i < files.length; i += BATCH) {
      const batch = files.slice(i, i + BATCH);
      const stats = await Promise.all(batch.map((p) => fs.promises.lstat(p)));
      const late = stats.findIndex((s) => Math.max(s.mtimeMs, s.ctimeMs, s.birthtimeMs) >= sinceMs);
      if (late >= 0) return batch[late];
    }
  }
  return null;
}

const CACHES_OFF = ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false"];
const onTree = (gitDir, tree, args) => [...CACHES_OFF, `--git-dir=${gitDir}`, `--work-tree=${tree}`, ...args];

function copyOfRecord(gitDir, tempRoot) {
  const copy = fs.mkdtempSync(path.join(tempRoot, "impower-check-killed-removal-"));
  try {
    for (const name of fs.readdirSync(gitDir)) if (/^(?:HEAD|index|config\.worktree|sharedindex\..+)$/.test(name)) fs.copyFileSync(path.join(gitDir, name), path.join(copy, name));
    fs.writeFileSync(path.join(copy, "commondir"), `${path.resolve(gitDir, "..", "..")}\n`);
    return copy;
  } catch (err) {
    fs.rmSync(copy, { recursive: true, force: true });
    throw err;
  }
}

const deletedIn = (gitDir, tree, deps) => deps.exec("git", onTree(gitDir, tree, ["ls-files", "-z", "-t", "--deleted"]), tree);
const pathsIn = (tagged) => tagged.split("\0").filter((item) => item.startsWith("R ")).map((item) => `${item.slice(2)}\0`).join("");

function statusWithoutDeletions(gitDir, tree, args, deps) {
  let copy;
  try {
    copy = copyOfRecord(gitDir, deps.tmpdir());
    const deleted = deletedIn(copy, tree, deps);
    if (deleted.status !== 0) return deleted;
    if (deleted.out) {
      const marked = deps.exec("git", onTree(copy, tree, ["update-index", "-z", "--skip-worktree", "--stdin"]), tree, undefined, pathsIn(deleted.out));
      if (marked.status !== 0) return marked;
    }
    return deps.exec("git", onTree(copy, tree, args), tree);
  } catch (err) {
    return { status: null, out: "", err: String(err.message).split("\n")[0] };
  } finally {
    if (copy) fs.rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export function killedTreeView(tree, gitDir, deps, runAsync) {
  const inTree = (cmd, cwd) => cmd === "git" && cwd !== undefined && samePath(cwd, tree);
  return {
    ...deps,
    exec: (cmd, args, cwd, ...rest) => {
      if (!inTree(cmd, cwd)) return deps.exec(cmd, args, cwd, ...rest);
      return args[0] === "status" ? statusWithoutDeletions(gitDir, tree, args, deps) : deps.exec(cmd, onTree(gitDir, tree, args), cwd, ...rest);
    },
    execAsync: async (cmd, args, cwd, ...rest) => {
      if (!inTree(cmd, cwd)) return runAsync(deps, cmd, args, cwd, ...rest);
      return args[0] === "status" ? statusWithoutDeletions(gitDir, tree, args, deps) : runAsync(deps, cmd, onTree(gitDir, tree, args), cwd, ...rest);
    },
    readFile: (p) => {
      try {
        return deps.readFile(p);
      } catch (err) {
        if (err.code !== "ENOENT" || !samePath(p, path.join(tree, ".git"))) throw err;
        return `gitdir: ${gitDir}\n`;
      }
    },
  };
}

export function isWhole(tree, gitDir, deps) {
  const deleted = deletedIn(gitDir, tree, deps);
  return deleted.status === 0 && !deleted.out;
}
