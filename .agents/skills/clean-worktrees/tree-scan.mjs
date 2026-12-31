import fs from "node:fs";
import path from "node:path";

const BATCH = 32;
export async function scanTree(dir, { sizes = true, stop = () => false } = {}) {
  const goOn = () => {
    if (stop()) throw new Error("the scan was stopped before it ended");
  };
  const dirs = [dir];
  const files = [];
  const linkPaths = [];
  const unreadable = [];
  const repos = [];
  const stores = [];
  while (dirs.length) {
    goOn();
    const batch = dirs.splice(0, BATCH);
    const lists = await Promise.all(batch.map((d) => fs.promises.readdir(d, { withFileTypes: true }).catch((err) => err)));
    lists.forEach((items, i) => {
      if (!Array.isArray(items)) {
        unreadable.push(`${batch[i]}: ${items.code ?? items.message}`);
        return;
      }
      const names = new Set(items.map((it) => it.name.toLowerCase()));
      if (["head", "objects", "refs"].every((name) => names.has(name))) stores.push(batch[i]);
      for (const it of items) {
        const p = path.join(batch[i], it.name);
        if (it.name.toLowerCase() === ".git" && batch[i] !== dir) repos.push(batch[i]);
        if (it.isSymbolicLink()) linkPaths.push(p);
        else if (it.isDirectory()) dirs.push(p);
        else if (sizes && it.isFile()) files.push(p);
      }
    });
  }
  let bytes = sizes ? 0 : null;
  let newestMs = null;
  for (let i = 0; i < files.length; i += BATCH) {
    const stats = await Promise.all(files.slice(i, i + BATCH).map((f) => fs.promises.lstat(f).catch(() => null)));
    for (const s of stats) if (s) {
      bytes += s.size;
      newestMs = Math.max(newestMs ?? s.mtimeMs, s.mtimeMs);
    }
  }
  const links = [];
  for (let i = 0; i < linkPaths.length; i += BATCH) {
    goOn();
    const targets = await Promise.all(linkPaths.slice(i, i + BATCH).map((l) => fs.promises.readlink(l).catch((err) => err)));
    targets.forEach((t, j) => {
      const link = linkPaths[i + j];
      if (typeof t !== "string") unreadable.push(`${link}: ${t.code ?? t.message}`);
      else links.push({ link, target: path.resolve(path.dirname(link), t.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "")) });
    });
  }
  return { bytes, newestMs, links, unreadable, repos, stores };
}
