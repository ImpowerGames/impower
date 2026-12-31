import fs from "node:fs";
import path from "node:path";
import { mainCheckout } from "./review-job-root.mjs";

const TICKET_FOLDER = /^issue-([1-9]\d*)$/;
const SCRATCH_RECORD = /^scratch-.+\.json$/;

export const writerJobRootOf = (mainRoot) => path.join(path.dirname(mainRoot), `${path.basename(mainRoot)}.writer-jobs`);
export const ticketFolder = (cwd, issue, env) => path.join(writerJobRootOf(mainCheckout(cwd, env)), `issue-${issue}`);
export const scratchRecordOf = (folder, suffix) => path.join(folder, `scratch-${suffix}.json`);

export function ticketOfFolder(folder) {
  const issue = Number(TICKET_FOLDER.exec(path.basename(folder))?.[1]);
  return Number.isSafeInteger(issue) ? issue : null;
}

export function scratchRecordsIn(folder, entries, readFile = (file) => fs.readFileSync(file, "utf8")) {
  return entries.filter((entry) => entry.isFile() && SCRATCH_RECORD.test(entry.name)).map((entry) => {
    const file = path.join(folder, entry.name);
    try {
      const { scratch, session = null } = JSON.parse(readFile(file)) ?? {};
      if (typeof scratch !== "string" || !path.isAbsolute(scratch)) throw new Error("it names no absolute directory");
      return { file, scratch: path.resolve(scratch), session };
    } catch (error) {
      return { file, unread: String(error.code ?? error.message).split("\n")[0] };
    }
  });
}
