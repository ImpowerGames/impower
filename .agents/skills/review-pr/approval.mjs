import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readRepos, ticketsRepo } from "../../repos.mjs";
import { resolveIdentity } from "../../github-app.mjs";
import { SUITE_FILE, collectPriorFailedSuiteAttempts, priorAttemptBlockers } from "../orchestrate-issues/suite-run.mjs";

export const APPROVER_PERMISSIONS = Object.freeze({ pull_requests: "write" });
export const DISMISS_MESSAGE = "The pull request changed after this approval.";
const API = "https://api.github.com";
const SHA = /^[0-9a-f]{40}$/;
const USAGE = "Usage: node .agents/skills/review-pr/approval.mjs approve <pr> --head <full sha> | dismiss <pr> | status <pr>";

export class ApprovalRefusal extends Error {}

export const approverLogin = (repos) => (repos.maintainer.app?.slug ? `${repos.maintainer.app.slug}[bot]` : null);

const byApprover = (review, login) => typeof review?.user?.login === "string" && typeof login === "string" && review.user.login.toLowerCase() === login.toLowerCase();

export function approvalsBy(reviews, login) {
  return (reviews ?? []).filter((review) => byApprover(review, login) && review.state === "APPROVED");
}

export function approvalOf(reviews, { login, head }) {
  if (!login || typeof head !== "string" || !head) return null;
  const found = approvalsBy(reviews, login).filter((review) => review.commit_id === head).at(-1);
  return found ? { id: found.id, head: found.commit_id, login: found.user.login, submittedAt: found.submitted_at ?? null } : null;
}

export function approverIdentity(repos, options = {}) {
  return resolveIdentity({ ...options, repo: repos.code, app: repos.maintainer.app, permissions: APPROVER_PERMISSIONS, userAgent: "impower-agents-approval" });
}

function client(identity, fetch) {
  const call = async (method, url, body) => {
    let response;
    try {
      response = await fetch(url.startsWith("https://") ? url : `${API}/${url}`, {
        method,
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${identity.token}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "impower-agents-approval", ...(body && { "Content-Type": "application/json" }) },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch (error) {
      throw new ApprovalRefusal(`GitHub could not be reached for ${method} ${url} (${error.cause?.code ?? error.message})`);
    }
    let data = null;
    try { data = await response.json(); } catch {}
    if (!response.ok) throw new ApprovalRefusal(`GitHub refused ${method} ${url} (HTTP ${response.status}${typeof data?.message === "string" ? `: ${data.message}` : ""})`);
    return { data, next: /<([^>]+)>;\s*rel="next"/.exec(response.headers?.get?.("link") ?? "")?.[1] ?? null };
  };
  return {
    get: async (url) => (await call("GET", url)).data,
    pages: async (url) => {
      const all = [];
      for (let at = url; at; ) {
        const { data, next } = await call("GET", at);
        if (!Array.isArray(data)) throw new ApprovalRefusal(`GitHub answered ${at} with something other than a list`);
        all.push(...data);
        at = next;
      }
      return all;
    },
    send: async (method, url, body) => (await call(method, url, body)).data,
  };
}

const appOnly = (identity, what) => {
  if (identity?.mode !== "app") throw new ApprovalRefusal(`Cannot ${what}: the App's token is unavailable on this machine (${identity?.reason ?? "no identity"}). Approvals and dismissals go only through the App; nothing was changed, so the pull request stays as it is and the handoff says why`);
};

const stateOf = (pull) => (pull?.merged ? "merged" : pull?.state === "open" ? (pull.draft ? "a draft" : "ready") : pull?.state ?? "unreadable");

export function checkApprovalPriorAttempts({
  pr,
  head,
  repos = readRepos(),
  checkout = process.cwd(),
  run = (args) => execFileSync("gh", args, { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }),
  git = (args) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim(),
} = {}) {
  const treeIdentical = [head];
  try {
    const headTree = git(["rev-parse", `${head}^{tree}`]);
    for (let at = head; ;) {
      const parents = git(["rev-list", "--parents", "-n", "1", at]).split(" ").slice(1);
      if (parents.length !== 1 || git(["rev-parse", `${parents[0]}^{tree}`]) !== headTree) break;
      treeIdentical.push(parents[0]);
      at = parents[0];
    }
  } catch (error) {
    throw new ApprovalRefusal(`Cannot inspect commit lineage for ${head} in ${checkout} (${error.message}); fetch the pull request head locally before approving`);
  }
  const runsForSha = (sha) => {
    const pages = JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repos.code}/actions/workflows/${SUITE_FILE}/runs?head_sha=${sha}&event=pull_request&per_page=100`]));
    return pages.flatMap((p) => p?.workflow_runs ?? []);
  };
  const attemptJobs = (runId, attempt) => {
    const pages = JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repos.code}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`]));
    return pages.flatMap((p) => p?.jobs ?? []);
  };
  const failures = collectPriorFailedSuiteAttempts({ codeRepo: repos.code, pr, head, treeIdenticalShas: treeIdentical, runsForSha, attemptJobs });
  if (!failures.length) return [];
  const tickets = ticketsRepo(repos);
  const label = encodeURIComponent(repos.flakeLabel ?? "test: flake");
  const rawIssues = JSON.parse(run(["api", "--paginate", "--slurp", `repos/${tickets}/issues?state=all&labels=${label}&per_page=100`])).flat().filter((i) => !i.pull_request);
  const flakeIssues = rawIssues.map((issue) => ({
    ...issue,
    comments: issue.comments > 0 ? JSON.parse(run(["api", "--paginate", "--slurp", `repos/${tickets}/issues/${issue.number}/comments?per_page=100`])).flat() : [],
  }));
  return priorAttemptBlockers({ failures, flakeIssues, requireClaim: false });
}

export async function approve({ pr, head, repos = readRepos(), identity, fetch = globalThis.fetch, checkPriorAttempts = null }) {
  if (!Number.isSafeInteger(pr) || pr < 1) throw new ApprovalRefusal("Name the pull request as a positive number");
  if (!SHA.test(head ?? "")) throw new ApprovalRefusal("Name the head to approve as its full 40-character SHA with --head");
  appOnly(identity, `approve pull request #${pr}`);
  const gh = client(identity, fetch);
  const pullUrl = `repos/${repos.code}/pulls/${pr}`;
  const pull = await gh.get(pullUrl);
  if (pull?.state !== "open") throw new ApprovalRefusal(`Pull request #${pr} is ${stateOf(pull)}; only an open pull request is approved`);
  if (pull.draft) throw new ApprovalRefusal(`Pull request #${pr} is a draft; mark it ready on its final head before approving it`);
  if (pull.head?.sha !== head) throw new ApprovalRefusal(`Pull request #${pr}'s head is ${pull.head?.sha ?? "unreadable"}, not ${head}; an approval names the current head only`);
  if (typeof checkPriorAttempts === "function") {
    const priorBlockers = await checkPriorAttempts({ pr, head, repos });
    if (priorBlockers?.length) {
      throw new ApprovalRefusal(`Pull request #${pr} cannot be approved at ${head}: ${priorBlockers.join("; ")}`);
    }
  }
  const existing = approvalOf(await gh.pages(`${pullUrl}/reviews?per_page=100`), { login: identity.login, head });
  let id = existing?.id;
  if (!existing) {
    const review = await gh.send("POST", `${pullUrl}/reviews`, { commit_id: head, event: "APPROVE" });
    if (review?.state !== "APPROVED" || review.commit_id !== head) throw new ApprovalRefusal(`GitHub recorded review ${review?.id ?? "(no id)"} on pull request #${pr} as ${review?.state ?? "unknown"} at ${review?.commit_id ?? "an unknown commit"}, not an approval of ${head}; read the pull request's reviews before retrying`);
    id = review.id;
  }
  const standing = approvalOf(await gh.pages(`${pullUrl}/reviews?per_page=100`), { login: identity.login, head });
  if (!standing) throw new ApprovalRefusal(`Review ${id} approved ${head}, but pull request #${pr} no longer carries an approval of that head by ${identity.login}; it was dismissed meanwhile, so nothing is approved`);
  const after = await gh.get(pullUrl);
  if (after?.state !== "open" || after.draft || after.head?.sha !== head) throw new ApprovalRefusal(`Review ${id} approves ${head}, but pull request #${pr} is now ${stateOf(after)} at ${after?.head?.sha ?? "an unreadable head"}, so the approval does not count for it; once the pull request is a draft, dismiss the approval with the dismiss command`);
  return { pr, head, review: id, login: identity.login, already: Boolean(existing) };
}

export const DISMISS_PASSES = 3;

export async function dismiss({ pr, repos = readRepos(), identity, fetch = globalThis.fetch, message = DISMISS_MESSAGE }) {
  if (!Number.isSafeInteger(pr) || pr < 1) throw new ApprovalRefusal("Name the pull request as a positive number");
  appOnly(identity, `dismiss the approval of pull request #${pr}`);
  const gh = client(identity, fetch);
  const pullUrl = `repos/${repos.code}/pulls/${pr}`;
  const pull = await gh.get(pullUrl);
  if (pull?.state === "open" && !pull.draft) throw new ApprovalRefusal(`Pull request #${pr} is ready; return it to draft first (gh pr ready --undo), since GitHub refuses to merge a draft, so no merge can land between the dismissal and the next change`);
  const dismissed = [];
  for (let pass = 0; pass < DISMISS_PASSES; pass++) {
    const approvals = approvalsBy(await gh.pages(`${pullUrl}/reviews?per_page=100`), identity.login);
    if (!approvals.length) break;
    for (const review of approvals) {
      const now = await gh.get(pullUrl);
      if (now?.state === "open" && !now.draft) throw new ApprovalRefusal(`Pull request #${pr} was marked ready while its approvals were being dismissed${dismissed.length ? ` (dismissed so far: ${dismissed.map((d) => `review ${d.review}`).join(", ")})` : ""}; return it to draft and dismiss again`);
      const result = await gh.send("PUT", `${pullUrl}/reviews/${review.id}/dismissals`, { message, event: "DISMISS" });
      if (result?.state !== "DISMISSED") throw new ApprovalRefusal(`GitHub left review ${review.id} on pull request #${pr} ${result?.state ?? "in an unknown state"} after the dismissal`);
      dismissed.push({ review: review.id, head: review.commit_id });
    }
  }
  if (!dismissed.length) throw new ApprovalRefusal(`Pull request #${pr} carries no approval by ${identity.login}, so there is nothing to dismiss`);
  const left = approvalsBy(await gh.pages(`${pullUrl}/reviews?per_page=100`), identity.login);
  if (left.length) throw new ApprovalRefusal(`Approvals by ${identity.login} kept appearing on pull request #${pr} while it was dismissing them (still approved: ${left.map((r) => `review ${r.id} at ${r.commit_id}`).join(", ")}); find what is approving it and dismiss again`);
  return { pr, login: identity.login, dismissed };
}

export function readApproval(pr, { repos = readRepos(), login = approverLogin(repos), run = (args) => execFileSync("gh", args, { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }) } = {}) {
  const pull = JSON.parse(run(["pr", "view", String(pr), "--repo", repos.code, "--json", "state,isDraft,headRefOid"]));
  const reviews = JSON.parse(run(["api", "--paginate", "--slurp", `repos/${repos.code}/pulls/${pr}/reviews?per_page=100`])).flat();
  return { pr, state: pull.state, isDraft: pull.isDraft, head: pull.headRefOid, login, approval: approvalOf(reviews, { login, head: pull.headRefOid }) };
}

export async function main(argv, { repos = readRepos(), resolve = () => approverIdentity(repos), fetch = globalThis.fetch, run, git, checkPriorAttempts, out = console.log } = {}) {
  const [command, number, ...rest] = argv;
  const pr = Number(number);
  const head = rest[0] === "--head" && rest.length === 2 ? rest[1] : rest[0]?.startsWith("--head=") && rest.length === 1 ? rest[0].slice("--head=".length) : undefined;
  if (!Number.isSafeInteger(pr) || pr < 1 || !((command === "approve" && head !== undefined) || (["dismiss", "status"].includes(command) && !rest.length))) {
    console.error(USAGE);
    return 2;
  }
  try {
    if (command === "status") {
      const s = readApproval(pr, { repos, ...(run && { run }) });
      out(`Pull request #${pr} is ${s.state === "OPEN" ? (s.isDraft ? "a draft" : "ready") : s.state.toLowerCase()} at ${s.head}; ${s.approval ? `approved at that head by ${s.approval.login} (review ${s.approval.id})` : `no approval of that head by ${s.login ?? "the App"}`}.`);
      return 0;
    }
    const identity = await resolve();
    if (command === "approve") {
      const priorCheck = checkPriorAttempts !== undefined
        ? checkPriorAttempts
        : fetch === globalThis.fetch
          ? ({ pr: p, head: h, repos: r }) => checkApprovalPriorAttempts({ pr: p, head: h, repos: r, ...(run && { run }), ...(git && { git }) })
          : null;
      const r = await approve({ pr, head, repos, identity, fetch, checkPriorAttempts: priorCheck });
      out(`${r.already ? "Already approved" : "Approved"}: pull request #${pr} at ${head} by ${r.login} (review ${r.review}).`);
      return 0;
    }
    const r = await dismiss({ pr, repos, identity, fetch });
    out(`Dismissed ${r.dismissed.length} approval${r.dismissed.length === 1 ? "" : "s"} by ${r.login} on pull request #${pr}: ${r.dismissed.map((d) => `review ${d.review} at ${d.head}`).join(", ")}.`);
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
