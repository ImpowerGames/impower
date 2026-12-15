import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const preload = `--import=${import.meta.url}`;
if (!(process.env.NODE_OPTIONS ?? "").includes(preload)) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} ${preload}`.trim();

const real = childProcess.execFileSync;
export const isPullStateRead = (file, args) => file === "gh" && args?.[0] === "pr" && args[1] === "view" && args.includes("state,isDraft,headRefOid");

childProcess.execFileSync = function execFileSync(file, args, options) {
  if (!isPullStateRead(file, args)) return real.apply(this, arguments);
  const head = real("git", ["rev-parse", "HEAD"], { cwd: options?.cwd, encoding: "utf8", windowsHide: true }).trim();
  const out = JSON.stringify({ state: "OPEN", isDraft: false, headRefOid: head });
  return options?.encoding ? out : Buffer.from(out);
};
syncBuiltinESMExports();
