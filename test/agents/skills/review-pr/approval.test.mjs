import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readRepos } from "../../../../.agents/repos.mjs";
import { KEY_VARIABLE } from "../../../../.agents/github-app.mjs";
import { APPROVER_PERMISSIONS, ApprovalRefusal, DISMISS_MESSAGE, approvalOf, approve, approverIdentity, approverLogin, dismiss, main, readApproval } from "../../../../.agents/skills/review-pr/approval.mjs";

const real = readRepos();
const app = { slug: "impower-agents", id: 5759320, installationId: 181939255 };
const repos = { ...real, code: "acme/widgets", internal: "acme/tickets", maintainer: { ...real.maintainer, app } };
const login = "impower-agents[bot]";
const head = "a".repeat(40), older = "b".repeat(40);
const identity = Object.freeze({ mode: "app", token: "ghs_fixture", login, appId: app.id });
const scratch = mkdtempSync(path.join(tmpdir(), "approval-test-"));
console.log(`Scratch directory: ${scratch}`);

const github = ({ pull = { state: "open", draft: false, head: { sha: head } }, reviews = [], moveTo = null, approveAs = "APPROVED" } = {}) => {
  const calls = [];
  let current = { ...pull };
  const list = reviews.map((r) => ({ ...r }));
  const reply = (status, data, link) => ({ ok: status >= 200 && status < 300, status, json: async () => data, headers: { get: (name) => (name.toLowerCase() === "link" ? link ?? null : null) } });
  const fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body, auth: init.headers?.Authorization });
    const route = url.replace("https://api.github.com/", "");
    if (method === "GET" && route === "repos/acme/widgets/pulls/7") return reply(200, current);
    if (method === "GET" && route.startsWith("repos/acme/widgets/pulls/7/reviews")) {
      const page = route.includes("page=2") ? 2 : 1;
      return page === 1 ? reply(200, list.slice(0, 1), list.length > 1 ? `<https://api.github.com/repos/acme/widgets/pulls/7/reviews?per_page=100&page=2>; rel="next"` : null) : reply(200, list.slice(1));
    }
    if (method === "POST" && route === "repos/acme/widgets/pulls/7/reviews") {
      const review = { id: 900 + list.length, user: { login }, state: approveAs, commit_id: body.commit_id, submitted_at: "2026-12-02T12:00:00Z" };
      list.push(review);
      if (moveTo) current = { ...current, head: { sha: moveTo } };
      return reply(200, review);
    }
    const dismissal = /^repos\/acme\/widgets\/pulls\/7\/reviews\/(\d+)\/dismissals$/.exec(route);
    if (method === "PUT" && dismissal) {
      const review = list.find((r) => r.id === Number(dismissal[1]));
      review.state = "DISMISSED";
      return reply(200, review);
    }
    return reply(404, { message: "Not Found" });
  };
  return { fetch, calls, reviews: list };
};
const approval = (id, commit, user = login, state = "APPROVED") => ({ id, user: { login: user }, state, commit_id: commit, submitted_at: "2026-12-01T00:00:00Z" });
const refuses = async (promise, pattern, what) => assert.rejects(promise, (error) => error instanceof ApprovalRefusal && pattern.test(error.message), what);

try {
  {
    const gh = github();
    const result = await approve({ pr: 7, head, repos, identity, fetch: gh.fetch });
    assert.deepEqual(result, { pr: 7, head, review: 900, login, already: false });
    const post = gh.calls.find((c) => c.method === "POST");
    assert.equal(post.url, "https://api.github.com/repos/acme/widgets/pulls/7/reviews");
    assert.deepEqual(post.body, { commit_id: head, event: "APPROVE" }, "the approval names its head and carries no body");
    assert.ok(gh.calls.every((c) => c.auth === "Bearer ghs_fixture"), "every call goes through the App's token");
    assert.equal(approvalOf(gh.reviews, { login, head })?.id, 900, "the posted approval reads back as an approval of that head");
    const again = await approve({ pr: 7, head, repos, identity, fetch: gh.fetch });
    assert.equal(again.already, true, "a head already approved by the App is not approved twice");
    assert.equal(gh.calls.filter((c) => c.method === "POST").length, 1);
    console.log("ok: the tool approves the ready pull request's current head as the App, with an empty body, and only once");
  }

  {
    await refuses(approve({ pr: 7, head, repos, identity, fetch: github({ pull: { state: "open", draft: true, head: { sha: head } } }).fetch }), /is a draft; mark it ready on its final head/, "a draft is refused");
    await refuses(approve({ pr: 7, head: older, repos, identity, fetch: github().fetch }), new RegExp(`head is ${head}, not ${older}; an approval names the current head only`), "a head other than the current head is refused");
    await refuses(approve({ pr: 7, head, repos, identity, fetch: github({ pull: { state: "closed", merged: true, draft: false, head: { sha: head } } }).fetch }), /is merged; only an open pull request is approved/);
    const keyless = await approverIdentity(repos, { env: { PATH: process.env.PATH }, fetch: () => assert.fail("no key, no request") });
    await refuses(approve({ pr: 7, head, repos, identity: keyless, fetch: () => assert.fail("no key, no GitHub call") }), new RegExp(`Cannot approve pull request #7: the App's token is unavailable on this machine \\(${KEY_VARIABLE} is not set on this machine\\)`), "a machine without the key is refused, naming the variable");
    const moved = github({ moveTo: older });
    await refuses(approve({ pr: 7, head, repos, identity, fetch: moved.fetch }), /moved to b{40} meanwhile, so the approval does not count; dismiss it/);
    await refuses(approve({ pr: 7, head, repos, identity, fetch: github({ approveAs: "COMMENTED" }).fetch }), /as COMMENTED .* not an approval of/);
    console.log("ok: the tool refuses a draft, a head other than the current head, a closed pull request and a machine without the App's key, naming the reason");
  }

  {
    const gh = github({ reviews: [approval(11, older), approval(12, head, "someone-else"), approval(13, head)] });
    const result = await dismiss({ pr: 7, repos, identity, fetch: gh.fetch });
    assert.deepEqual(result.dismissed, [{ review: 11, head: older }, { review: 13, head }], "every approval by the App, on every head and across pages, is dismissed");
    const puts = gh.calls.filter((c) => c.method === "PUT");
    assert.deepEqual(puts.map((c) => c.body), [{ message: DISMISS_MESSAGE, event: "DISMISS" }, { message: DISMISS_MESSAGE, event: "DISMISS" }]);
    assert.equal(approvalOf(gh.reviews, { login, head }), null, "a dismissed approval reads as none");
    assert.equal(gh.reviews.find((r) => r.id === 12).state, "APPROVED", "another account's review is left alone");
    await refuses(dismiss({ pr: 7, repos, identity, fetch: gh.fetch }), /carries no approval by impower-agents\[bot\], so there is nothing to dismiss/, "a pull request without an approval by the App is refused");
    await refuses(dismiss({ pr: 7, repos, identity: { mode: "maintainer", reason: `${KEY_VARIABLE} is not set on this machine` }, fetch: () => assert.fail("no key, no GitHub call") }), new RegExp(`Cannot dismiss the approval of pull request #7: .*${KEY_VARIABLE} is not set`));
    console.log("ok: dismiss removes the App's approvals and refuses a pull request it has not approved and a machine without the key, naming the reason");
  }

  {
    const reviews = [approval(1, older), approval(2, head, "impower-ask-maintainer[bot]"), approval(3, head, login, "DISMISSED"), approval(4, head, "IMPOWER-AGENTS[BOT]", "COMMENTED")];
    assert.equal(approvalOf(reviews, { login, head }), null, "an approval of an older head, another login's approval, a dismissed approval and a comment are not an approval of the head");
    assert.equal(approvalOf([...reviews, approval(5, head)], { login, head })?.id, 5);
    assert.equal(approvalOf([approval(5, head)], { login: null, head }), null);
    assert.equal(approverLogin(repos), login);
    const runs = [];
    const run = (args) => {
      runs.push(args);
      if (args[0] === "pr") return JSON.stringify({ state: "OPEN", isDraft: false, headRefOid: head });
      return JSON.stringify([[approval(1, older)], [approval(6, head)]]);
    };
    const s = readApproval(7, { repos, run });
    assert.deepEqual(runs, [["pr", "view", "7", "--repo", "acme/widgets", "--json", "state,isDraft,headRefOid"], ["api", "--paginate", "--slurp", "repos/acme/widgets/pulls/7/reviews?per_page=100"]]);
    assert.equal(s.approval.id, 6);
    const lines = [];
    assert.equal(await main(["status", "7"], { repos, run, out: (line) => lines.push(line) }), 0);
    assert.match(lines[0], /^Pull request #7 is ready at a{40}; approved at that head by impower-agents\[bot\] \(review 6\)\.$/);
    console.log("ok: an approval counts only for the head it names, and status reads it from the pull request's reviews");
  }

  {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const keyFile = path.join(scratch, "app-key.pem");
    writeFileSync(keyFile, privateKey.export({ type: "pkcs1", format: "pem" }));
    const calls = [];
    const fetch = async (url, init) => (calls.push({ url, init }), { ok: true, status: 201, json: async () => ({ token: "ghs_x", expires_at: "2026-12-02T13:00:00Z" }) });
    const resolved = await approverIdentity(repos, { env: { [KEY_VARIABLE]: keyFile }, fetch, inRepository: () => false });
    assert.equal(resolved.login, login);
    assert.deepEqual(JSON.parse(calls[0].init.body), { repositories: ["widgets"], permissions: { pull_requests: "write" } }, "the approval tool's token names the code repository and Pull requests write, nothing else");
    assert.deepEqual(APPROVER_PERMISSIONS, { pull_requests: "write" });
    console.log("ok: the approval tool's token request names the code repository and Pull requests write only");
  }

  {
    const errors = console.error;
    const said = [];
    console.error = (line) => said.push(line);
    try {
      assert.equal(await main(["approve", "7"], { repos }), 2, "approve needs --head");
      assert.equal(await main(["dismiss", "x"], { repos }), 2);
      assert.equal(await main(["approve", "7", "--head", head], { repos, resolve: async () => ({ mode: "maintainer", reason: `${KEY_VARIABLE} is not set on this machine` }), fetch: () => assert.fail("no GitHub call") }), 1);
      assert.match(said.at(-1), /ASK_MAINTAINER_APP_KEY is not set on this machine/);
      const gh = github();
      const lines = [];
      assert.equal(await main(["approve", "7", `--head=${head}`], { repos, resolve: async () => identity, fetch: gh.fetch, out: (line) => lines.push(line) }), 0);
      assert.equal(lines[0], `Approved: pull request #7 at ${head} by ${login} (review 900).`);
    } finally {
      console.error = errors;
    }
    console.log("ok: the command line names the head it approves and exits 1 with the reason when it refuses");
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
