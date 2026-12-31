import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

export const KEPT_SIZES_MS = 120_000;
export const JOB_SIZES_MS = 30_000;
const SIZES_AT_ONCE = 4;
const SIZER = fileURLToPath(new URL("./tree-size.mjs", import.meta.url));

const firstLine = (text) => String(text).trim().split("\n")[0];

export function measureTree(dir, timeoutMs) {
  return new Promise((resolve, reject) => {
    const options = { encoding: "utf8", windowsHide: true, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, IMPOWER_TREE_TO_SIZE: dir } };
    execFile(process.execPath, [SIZER], options, (err, stdout, stderr) => {
      if (err?.killed && err.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve(null);
      if (err) return reject(new Error(firstLine(stderr) || firstLine(err.message)));
      try {
        resolve(JSON.parse(stdout));
      } catch (parseErr) {
        reject(parseErr);
      }
    });
  });
}

export function sizeReader(deps, budgetMs, what) {
  const clock = deps.clock ?? Date.now;
  const waiting = [];
  let deadline = null;
  let active = 0;
  const unread = (why) => ({ size: null, note: `size not read: ${why}` });
  const outOfTime = () => unread(`the ${Math.round(budgetMs / 1000)} s this run gives to the sizes of ${what} ran out`);
  const read = async (dir) => {
    deadline ??= clock() + budgetMs;
    const left = Math.ceil(deadline - clock());
    if (left <= 0) return outOfTime();
    try {
      if (deps.isLink(dir)) return unread("it is a link, so what is in it lies somewhere else");
      const measured = await deps.measure(dir, left);
      if (!measured) return outOfTime();
      const { bytes, unreadable } = measured;
      const top = unreadable.find((item) => item.startsWith(`${dir}: `));
      if (top) return unread(`it could not be read (${top.slice(dir.length + 2)})`);
      const note = unreadable.length ? `${unreadable.length} ${unreadable.length === 1 ? "directory or link" : "directories or links"} inside it could not be read, so its size is partial` : null;
      return { size: bytes, note };
    } catch (err) {
      return unread(firstLine(err?.message ?? err));
    }
  };
  const next = async () => {
    if (active >= SIZES_AT_ONCE || !waiting.length) return;
    active++;
    const { dir, resolve } = waiting.shift();
    resolve(await read(dir));
    active--;
    next();
  };
  return (dir) => new Promise((resolve) => {
    waiting.push({ dir, resolve });
    next();
  });
}
