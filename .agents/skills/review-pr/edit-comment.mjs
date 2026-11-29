import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readRepos, ticketsRepo } from "../../repos.mjs";
import { checkCommentEdit } from "../../hooks/maintainer-request-hook.mjs";
import { isTaggedRequestComment, readDataLine, readNote } from "../ask-maintainer/maintainer-request.mjs";
import { withRequestIssueLock } from "../ask-maintainer/request-index.mjs";

function github(args, payload) {
  return JSON.parse(execFileSync("gh", ["api", "--hostname", "github.com", ...args], {
    encoding: "utf8",
    input: payload === undefined ? undefined : JSON.stringify(payload),
    maxBuffer: 50 * 1024 * 1024,
    windowsHide: true,
  }));
}

export function editComment(issue, id, body, { api = github, repos = readRepos(), env = process.env } = {}) {
  if (![issue, id].every((number) => Number.isSafeInteger(number) && number > 0)) {
    throw new Error("Supply a positive issue number and comment ID.");
  }
  if (typeof body !== "string" || !body.trim()) throw new Error("Supply a nonempty body file.");
  if (issue === repos.feedbackInbox) throw new Error("The skill feedback inbox is protected.");
  const repo = ticketsRepo(repos);
  return withRequestIssueLock(repo, issue, () => editLockedComment(issue, id, body, { api, repo, repos, env }), env);
}

function editLockedComment(issue, id, body, { api, repo, repos, env }) {
  const refusal = checkCommentEdit(issue, body, repos, env);
  if (refusal) throw new Error(refusal);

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
  const protectedLabels = Object.values(repos.maintainer.labels).map((label) => label.toLowerCase());
  const requestRecord = (text) => readDataLine(text) || readNote(text);
  if ([target.body, body].some(requestRecord)) {
    throw new Error("Use ask-maintainer to change a maintainer request.");
  }
  function readThread(expectedBody) {
    const pages = api([`${issueEndpoint}/comments`, "--paginate", "--slurp"]);
    if (!Array.isArray(pages) || !pages.length || !pages.every((page) =>
      Array.isArray(page) && page.every((comment) => typeof comment?.body === "string"))) {
      throw new Error(`Could not verify the comments on ${repo}#${issue}.`);
    }
    const matches = pages.flat().filter((comment) => comment.id === id);
    if (matches.length !== 1 || !ownsTarget(matches[0]) || matches[0].body !== expectedBody) {
      throw new Error("The thread did not confirm the intended comment and full body.");
    }
    const thread = api([issueEndpoint]);
    if (thread?.number !== issue || thread.url?.toLowerCase() !== issueUrl
      || !["open", "closed"].includes(thread.state) || (thread.body !== null && typeof thread.body !== "string")
      || !Array.isArray(thread.labels) || !thread.labels.every((label) => typeof label?.name === "string")) {
      throw new Error(`Could not verify ${repo}#${issue}.`);
    }
    if (repos.cutover && thread.pull_request) throw new Error(`${repo}#${issue} is a pull request, not a ticket.`);
    const labels = thread.labels.map((label) => label.name.toLowerCase()).sort();
    if (labels.some((label) => protectedLabels.includes(label)) || requestRecord(thread.body)
      || pages.some((page) => page.some((comment) => isTaggedRequestComment(comment, repos)))) {
      throw new Error("Use ask-maintainer to change a maintainer request.");
    }
    return JSON.stringify([thread.state, thread.body, labels]);
  }

  const before = readThread(target.body);
  const message = `Uncertain write for comment ${id}. Inspect the comment before retrying.`;
  try {
    api([endpoint, "-X", "PATCH", "--input", "-"], { body });
    if (readThread(body) !== before) throw new Error("The issue state changed during the edit.");
    const saved = api([endpoint]);
    if (!ownsTarget(saved) || saved.body !== body) throw new Error("Read-back did not confirm the issue, author and full body.");
  } catch (error) {
    throw new Error(`${message} ${error.message}`, { cause: error });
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
