import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeTreeEntries } from "../../../scripts/link-safe-removal.mjs";
import { checkScratchDir } from "../../../skills/drive-web-editor/scratch-locations.mjs";
import { SYSTEM_TEMP_VARIABLE, TEMP_VARIABLES } from "../../../skills/drive-web-editor/worktree-temp.mjs";

const RETRY_CODES = new Set(["EPERM", "EBUSY", "ENOTEMPTY", "EACCES"]);
const DELAYS = [50, 100, 200, 400, 800, 1600];

const ownTemp = checkScratchDir();
for (const name of [...TEMP_VARIABLES, SYSTEM_TEMP_VARIABLE]) process.env[name] = ownTemp;
if (process.env.IMPOWER_WRITER_ARTIFACT_DIR) process.env.IMPOWER_WRITER_ARTIFACT_DIR = ownTemp;

process.on("exit", () => {
  try {
    removeTreeEntries(ownTemp, { delays: DELAYS, retryCodes: RETRY_CODES, retryTree: true, force: true });
  } catch {
    const left = [];
    removeTreeEntries(ownTemp, { delays: [], retryCodes: RETRY_CODES, force: true, onError: (target, error) => left.push(`${target} (${error.code ?? error.message})`) });
    if (left.length) console.error(`Scratch kept: ${ownTemp}: ${left.slice(0, 3).join(", ")}; clean-worktrees removes it once it is a day old`);
  }
});

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(fileURLToPath(import.meta.url))) {
  const [command, ...args] = process.argv.slice(2);
  const run = spawnSync(command, args, { stdio: "inherit", windowsHide: true, env: { ...process.env, IMPOWER_CHECK_SCRATCH: path.basename(ownTemp) } });
  if (run.error) console.error(run.error.message);
  process.exitCode = run.status ?? 1;
}
