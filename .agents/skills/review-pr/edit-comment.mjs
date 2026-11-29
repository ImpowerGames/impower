import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readRepos, ticketsRepo } from "../../repos.mjs";
import { checkCommentEdit } from "../../hooks/maintainer-request-hook.mjs";
import { readDataLine, readNote } from "../ask-maintainer/maintainer-request.mjs";

function github(args, payload) {
  return JSON.parse(execFileSync("gh", ["api", "--hostname", "github.com", ...args], {
    encoding: "utf8",
    input: payload === undefined ? undefined : JSON.stringify(payload),
    windowsHide: true,
  }));
}

export function editComment(issue, id, body, { api = github, repos = readRepos(), env = process.env } = {}) {
  if (![issue, id].every((number) => Number.isSafeInteger(number) && number > 0)) {
    throw new Error("Supply a positive issue number and comment ID.");
  }
  if (typeof body !== "string" || !body.trim()) throw new Error("Supply a nonempty body file.");
  if (issue === repos.feedbackInbox) throw new Error("The skill feedback inbox is protected.");
  const refusal = checkCommentEdit(issue, body, repos, env);
  if (refusal) throw new Error(refusal);

  const repo = ticketsRepo(repos);
  const issueEndpoint = `repos/${repo}/issues/${issue}`;
  const issueUrl = `https://api.github.com/${issueEndpoint}`.toLowerCase();
  const endpoint = `repos/${repo}/issues/comments/${id}`;
  const account = api(["user"]);
  if (!Number.isSafeInteger(account?.id) || account.id < 1) throw new Error("Could not verify the authenticated account.");
  const ownsTarget = (comment) => comment?.id === id
    && comment.issue_url?.toLowerCase() === issueUrl
    && comment.user?.id === account.id;
  const target = api([endpoint]);
  if (!ownsTarget(target)) throw new Error(`Comment ${id} does not belong to both ${repo}#${issue} and the authenticated account.`);
  if (typeof target.body !== "string") throw new Error(`Could not verify the existing body of comment ${id}.`);
  const thread = api([issueEndpoint]);
  if (thread?.number !== issue || thread.url?.toLowerCase() !== issueUrl || !Array.isArray(thread.labels)) {
    throw new Error(`Could not verify ${repo}#${issue}.`);
  }
  const protectedLabels = Object.values(repos.maintainer.labels).map((label) => label.toLowerCase());
  if (thread.labels.some((label) => protectedLabels.includes(label.name.toLowerCase()))
    || [thread.body, target.body, body].some((text) => readDataLine(text) || readNote(text))) {
    throw new Error("Use ask-maintainer to change a maintainer request.");
  }

  api([endpoint, "-X", "PATCH", "--input", "-"], { body });
  const message = `The PATCH was sent for comment ${id}, but read-back did not confirm the issue, author and full body. Inspect the comment before retrying.`;
  let saved;
  try {
    saved = api([endpoint]);
  } catch (error) {
    throw new Error(`${message} ${error.message}`, { cause: error });
  }
  if (!ownsTarget(saved) || saved.body !== body) {
    throw new Error(message);
  }
  return { repo, issue, id };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href.toLowerCase() === import.meta.url.toLowerCase()) {
  try {
    const [issue, id, file] = process.argv.slice(2);
    if (process.argv.length !== 5 || ![issue, id].every((value) => /^[1-9]\d*$/.test(value)) || file === "-") {
      throw new Error("Usage: node .agents/skills/review-pr/edit-comment.mjs <issue> <comment-id> <body-file>");
    }
    const body = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file));
    const result = editComment(Number(issue), Number(id), body);
    console.log(`Verified ${result.repo}#${result.issue} comment ${result.id} and its full body.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
