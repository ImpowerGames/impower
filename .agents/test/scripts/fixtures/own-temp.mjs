import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TEMP_VARIABLES } from "../../../skills/drive-web-editor/worktree-temp.mjs";

const ownTemp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "suite-")));
for (const name of TEMP_VARIABLES) process.env[name] = ownTemp;
process.on("exit", () => fs.rmSync(ownTemp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
