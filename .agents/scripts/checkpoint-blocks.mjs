export const CHECKPOINT_MARK = "orchestrate-issues-checkpoint";
export const CHECKPOINT_BLOCK = new RegExp(`<!-- ${CHECKPOINT_MARK}\\r?\\n([\\s\\S]*?)\\r?\\n-->`, "g");

export function unfenced(text) {
  let open = null;
  return String(text).split("\n").map((row) => {
    if (open) {
      const close = row.match(/^ {0,3}(`+|~+)\s*\r?$/);
      if (close && close[1][0] === open[0] && close[1].length >= open.length) open = null;
      return "";
    }
    const start = row.match(/^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/);
    if (start) { open = start[1]; return ""; }
    return row;
  }).join("\n");
}

export const checkpointBlocks = (body) => [...unfenced(body ?? "").matchAll(CHECKPOINT_BLOCK)].map((m) => m[1]);

export const sameWords = (a, b) => typeof a === "string" && typeof b === "string" && a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

export const statusMarker = (issue) => `<!-- orchestrate-issues status: issue ${issue} -->`;
export const statusListsTicket = (body, issue, ticket) => typeof body === "string" && body.includes(statusMarker(issue)) && body.split("\n").some((line) => line.startsWith(`| #${ticket} |`));

export function coordinationOf(ticket, { parentOf, commentsOf, depth = 10 }) {
  let issue = ticket;
  for (let level = 0; level < depth; level++) {
    issue = parentOf(issue);
    if (!Number.isSafeInteger(issue)) return null;
    const status = commentsOf(issue).find((c) => statusListsTicket(c.body, issue, ticket));
    if (status) return { ticket, issue, comment: status.id };
  }
  return null;
}

export function extensionAdmission(config, comments, coordinationFor = () => null) {
  const limit = config.reviewRoundLimit ?? 3;
  const rounds = [...new Set(Object.values(config.steps ?? {}).filter((s) => s?.role === "review" && Number.isInteger(s.round) && s.round > 3).map((s) => s.round))];
  if (!rounds.length) return null;
  const decisions = [...comments].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).flatMap((c) => checkpointBlocks(c.body).flatMap((text) => {
    try { const d = JSON.parse(text); return d && typeof d === "object" && typeof d.kind === "string" ? [{ ...d, comment: c.id }] : []; } catch { return []; }
  }));
  const round = Math.max(...rounds);
  if (!decisions.length) {
    const coordination = coordinationFor();
    if (!coordination) return null;
    throw new Error(`Round ${round} would launch for ticket #${coordination.ticket}, which the orchestrate-issues run of issue #${coordination.issue} coordinates (its status comment ${coordination.comment} lists the ticket), and the review thread carries no checkpoint decision. A coordinated round after 3 launches only under a published extension: ask your coordinator to decide and publish one with review-checkpoint.mjs decide --kind extend, then set reviewRoundLimit and extendedReviewAuthorization exactly as it gives them`);
  }
  const last = decisions.at(-1);
  const refuse = (why) => { throw new Error(`Round ${round} would launch on a PR whose review thread carries coordinator checkpoint decisions, ${why}. Launch it only under a published extend decided after round ${round - 1}, with reviewRoundLimit and extendedReviewAuthorization exactly as that decision gives them; otherwise send the coordinator a checkpoint report`); };
  if (rounds.length > 1) refuse(`and the plan names review rounds ${rounds.sort((a, b) => a - b).join(", ")}; each round after 3 needs its own checkpoint`);
  if (last.kind !== "extend") refuse(`and the latest, ${last.id} in comment ${last.comment}, is ${last.kind} after round ${last.round}, not an extension`);
  if (last.round !== round - 1) refuse(`and the latest extension, ${last.id} in comment ${last.comment}, was decided after round ${last.round}, not round ${round - 1}`);
  if (last.limit !== limit || !sameWords(last.authority, config.extendedReviewAuthorization)) refuse(`and the plan's reviewRoundLimit ${limit} and extendedReviewAuthorization are not extension ${last.id}'s limit ${last.limit} and authority`);
  return { decision: last.id, comment: last.comment, round, limit };
}
