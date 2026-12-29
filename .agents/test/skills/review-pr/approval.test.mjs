import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readRepos } from "../../../repos.mjs";
import { KEY_VARIABLE } from "../../../github-app.mjs";
import { APPROVER_PERMISSIONS, ApprovalRefusal, DISMISS_MESSAGE, approvalOf, approve, approverIdentity, approverLogin, checkApprovalPriorAttempts, dismiss, main, readApproval } from "../../../skills/review-pr/approval.mjs";

const real = readRepos();
const app = { slug: "impower-agents", id: 5759320, installationId: 181939255 };
const repos = { ...real, code: "acme/widgets", internal: "acme/tickets", maintainer: { ...real.maintainer, app } };
const login = "impower-agents[bot]";
const head = "a".repeat(40), older = "b".repeat(40);
const identity = Object.freeze({ mode: "app", token: "ghs_fixture", login, appId: app.id });
const scratch = mkdtempSync(path.join(tmpdir(), "approval-test-"));
console.log(`Scratch directory: ${scratch}`);

const github = ({ pull = { state: "open", draft: false, head: { sha: head } }, reviews = [], moveTo = null, approveAs = "APPROVED", afterList = null, closeAfterPost = false, onPullGet = null } = {}) => {
  const calls = [];
  let pullGets = 0;
  let current = { ...pull };
  const list = reviews.map((r) => ({ ...r }));
  const reply = (status, data, link) => ({ ok: status >= 200 && status < 300, status, json: async () => data, headers: { get: (name) => (name.toLowerCase() === "link" ? link ?? null : null) } });
  const fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body, auth: init.headers?.Authorization });
    const route = url.replace("https://api.github.com/", "");
    if (method === "GET" && route === "repos/acme/widgets/pulls/7") {
      pullGets += 1;
      const change = onPullGet?.({ count: pullGets, list, current });
      if (change) current = { ...current, ...change };
      return reply(200, current);
    }
    if (method === "GET" && route.startsWith("repos/acme/widgets/pulls/7/reviews")) {
      const page = route.includes("page=2") ? 2 : 1;
      if (afterList && (page === 2 || list.length <= 1)) { const change = afterList({ list, current }); if (change) current = { ...current, ...change }; }
      return page === 1 ? reply(200, list.slice(0, 1), list.length > 1 ? `<https://api.github.com/repos/acme/widgets/pulls/7/reviews?per_page=100&page=2>; rel="next"` : null) : reply(200, list.slice(1));
    }
    if (method === "POST" && route === "repos/acme/widgets/pulls/7/reviews") {
      const review = { id: 900 + list.length, user: { login }, state: approveAs, commit_id: body.commit_id, submitted_at: "2026-12-02T12:00:00Z" };
      list.push(review);
      if (moveTo) current = { ...current, head: { sha: moveTo } };
      if (closeAfterPost) current = { ...current, state: "closed" };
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
    await refuses(approve({ pr: 7, head, repos, identity, fetch: moved.fetch }), /Review 900 approves a{40}, but pull request #7 is now ready at b{40}, so the approval does not count for it; once the pull request is a draft, dismiss the approval/);
    const movedWhileListing = github({ reviews: [approval(30, head)], afterList: () => ({ head: { sha: older } }) });
    await refuses(approve({ pr: 7, head, repos, identity, fetch: movedWhileListing.fetch }), /Review 30 approves a{40}, but pull request #7 is now ready at b{40}/, "an existing approval is read back against the pull request's state too");
    assert.equal(movedWhileListing.calls.filter((c) => c.method === "POST").length, 0);
    const closed = github({ closeAfterPost: true });
    await refuses(approve({ pr: 7, head, repos, identity, fetch: closed.fetch }), /Review 900 approves a{40}, but pull request #7 is now closed at a{40}/, "a pull request closed at the same head after the approval is refused");
    const draftedWhileListing = github({ reviews: [approval(31, head)], afterList: () => ({ draft: true }) });
    await refuses(approve({ pr: 7, head, repos, identity, fetch: draftedWhileListing.fetch }), /is now a draft at a{40}/);
    let lists = 0;
    const movedDuringReviewsRead = github({ afterList: () => (++lists === 2 ? { head: { sha: older } } : null) });
    await refuses(approve({ pr: 7, head, repos, identity, fetch: movedDuringReviewsRead.fetch }), /Review 900 approves a{40}, but pull request #7 is now ready at b{40}/, "a head superseded while the reviews are read back is caught by the pull read that follows them");
    let readBacks = 0;
    const dismissedDuringReadBack = github({ reviews: [approval(32, head)], afterList: ({ list }) => { if (++readBacks === 2) list.find((r) => r.id === 32).state = "DISMISSED"; } });
    await refuses(approve({ pr: 7, head, repos, identity, fetch: dismissedDuringReadBack.fetch }), /Review 32 approved a{40}, but pull request #7 no longer carries an approval of that head by impower-agents\[bot\]; it was dismissed meanwhile/, "an approval dismissed during the final read-back is reported, never success");
    await refuses(approve({ pr: 7, head, repos, identity, fetch: github({ approveAs: "COMMENTED" }).fetch }), /as COMMENTED .* not an approval of/);
    console.log("ok: the tool refuses a draft, a head other than the current head, a closed pull request and a machine without the App's key, naming the reason");
  }

  {
    const drafted = { state: "open", draft: true, head: { sha: head } };
    await refuses(dismiss({ pr: 7, repos, identity, fetch: github({ reviews: [approval(13, head)] }).fetch }), /Pull request #7 is ready; return it to draft first \(gh pr ready --undo\), since GitHub refuses to merge a draft/, "a ready pull request is returned to draft before its approval is dismissed");
    const gh = github({ pull: drafted, reviews: [approval(11, older), approval(12, head, "someone-else"), approval(13, head)] });
    const result = await dismiss({ pr: 7, repos, identity, fetch: gh.fetch });
    assert.deepEqual(result.dismissed, [{ review: 11, head: older }, { review: 13, head }], "every approval by the App, on every head and across pages, is dismissed");
    const puts = gh.calls.filter((c) => c.method === "PUT");
    assert.deepEqual(puts.map((c) => c.body), [{ message: DISMISS_MESSAGE, event: "DISMISS" }, { message: DISMISS_MESSAGE, event: "DISMISS" }]);
    assert.equal(approvalOf(gh.reviews, { login, head }), null, "a dismissed approval reads as none");
    assert.equal(gh.reviews.find((r) => r.id === 12).state, "APPROVED", "another account's review is left alone");
    await refuses(dismiss({ pr: 7, repos, identity, fetch: gh.fetch }), /carries no approval by impower-agents\[bot\], so there is nothing to dismiss/, "a pull request without an approval by the App is refused");
    await refuses(dismiss({ pr: 7, repos, identity: { mode: "maintainer", reason: `${KEY_VARIABLE} is not set on this machine` }, fetch: () => assert.fail("no key, no GitHub call") }), new RegExp(`Cannot dismiss the approval of pull request #7: .*${KEY_VARIABLE} is not set`));
    let added = 0;
    const racing = github({ pull: drafted, reviews: [approval(20, head)], afterList: ({ list }) => { if (added++ === 0) list.push(approval(21, head)); } });
    const raced = await dismiss({ pr: 7, repos, identity, fetch: racing.fetch });
    assert.deepEqual(raced.dismissed.map((d) => d.review), [20, 21], "an approval that appears while dismissing is dismissed on the next pass");
    let next = 40;
    const flooding = github({ pull: drafted, reviews: [approval(39, head)], afterList: ({ list }) => { list.push(approval(next++, head)); } });
    await refuses(dismiss({ pr: 7, repos, identity, fetch: flooding.fetch }), /Approvals by impower-agents\[bot\] kept appearing on pull request #7 while it was dismissing them/, "approvals that keep appearing are reported, never success");
    const readied = github({ pull: drafted, reviews: [approval(60, older), approval(61, head)], onPullGet: ({ count }) => (count === 3 ? { draft: false } : null) });
    await refuses(dismiss({ pr: 7, repos, identity, fetch: readied.fetch }), /Pull request #7 was marked ready while its approvals were being dismissed \(dismissed so far: review 60\); return it to draft and dismiss again/, "a pull request marked ready during dismissal stops the next dismissal");
    assert.equal(readied.reviews.find((r) => r.id === 61).state, "APPROVED", "no approval is dismissed once the pull request is ready again");
    const closedPull = github({ pull: { state: "closed", draft: false, head: { sha: head } }, reviews: [approval(50, head)] });
    assert.deepEqual((await dismiss({ pr: 7, repos, identity, fetch: closedPull.fetch })).dismissed.map((d) => d.review), [50], "a closed pull request's approval may be dismissed");
    console.log("ok: dismiss removes the App's approvals from a draft or closed pull request, refuses a ready one, one it has not approved and a machine without the key, and reports approvals that keep appearing");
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

  {
    const fakeRun = (flakeIssues) => (args) => {
      const endpoint = args.at(-1) ?? "";
      if (endpoint.includes(`actions/workflows/test-suite.yml/runs?head_sha=${head}`)) {
        return JSON.stringify([{ workflow_runs: [{ id: 501, event: "pull_request", path: ".github/workflows/test-suite.yml", run_attempt: 2, status: "completed", conclusion: "success", pull_requests: [{ number: 7 }] }] }]);
      }
      if (endpoint.includes(`actions/workflows/test-suite.yml/runs?head_sha=${older}`)) {
        return JSON.stringify([{ workflow_runs: [{ id: 500, event: "pull_request", path: ".github/workflows/test-suite.yml", run_attempt: 1, status: "completed", conclusion: "failure", pull_requests: [{ number: 7 }] }] }]);
      }
      if (endpoint.includes("actions/runs/501/attempts/1/jobs")) {
        return JSON.stringify([{ jobs: [{ name: "packages/sparkdown (1/8)", conclusion: "failure", steps: [{ name: "Run vitest", conclusion: "failure" }] }] }]);
      }
      if (endpoint.includes("actions/runs/500/attempts/1/jobs")) {
        return JSON.stringify([{ jobs: [{ name: "impower-dev (2/2)", conclusion: "failure", steps: [{ name: "Run vitest", conclusion: "failure" }] }] }]);
      }
      if (endpoint.includes("repos/acme/tickets/issues?state=all")) {
        return JSON.stringify([flakeIssues]);
      }
      if (endpoint.includes("repos/acme/tickets/issues/91/comments")) {
        return JSON.stringify([[{ body: "Recurrence in job impower-dev (2/2): https://github.com/acme/widgets/actions/runs/500/attempts/1" }]]);
      }
      return JSON.stringify([]);
    };
    const fakeGit = (args) => {
      if (args[0] === "rev-parse") return "tree-same";
      if (args[0] === "rev-list" && args.at(-1) === head) return `${head} ${older}`;
      return older;
    };

    const unfiled = checkApprovalPriorAttempts({ pr: 7, head, repos, run: fakeRun([]), git: fakeGit });
    assert.equal(unfiled.length, 2, "both the earlier run_attempt on head and the tree-identical empty-commit failure are caught");
    await refuses(
      approve({
        pr: 7,
        head,
        repos,
        identity,
        fetch: github().fetch,
        checkPriorAttempts: () => unfiled,
      }),
      /prior failed Test Suite attempt .*rerun-ci\.mjs/,
      "readiness approval refuses when prior failed test attempts lack a linked flake Bug",
    );

    const filed = checkApprovalPriorAttempts({
      pr: 7,
      head,
      repos,
      run: fakeRun([
        {
          number: 91,
          state: "open",
          body: "Flake in packages/sparkdown (1/8) from https://github.com/acme/widgets/actions/runs/501/attempts/1",
          comments: 1,
        },
      ]),
      git: fakeGit,
    });
    assert.deepEqual(filed, [], "once every prior failed attempt is cited on an open or closed-as-completed flake Bug, approval proceeds");
    const approved = await approve({
      pr: 7,
      head,
      repos,
      identity,
      fetch: github().fetch,
      checkPriorAttempts: () => filed,
    });
    assert.equal(approved.review, 900);
    assert.throws(
      () => checkApprovalPriorAttempts({
        pr: 7,
        head,
        repos,
        run: fakeRun([]),
        git: () => { throw new Error("bad object"); },
      }),
      (error) => error instanceof ApprovalRefusal && /Cannot inspect commit lineage/.test(error.message),
      "unfetched local commit fails closed rather than silently skipping tree-identical checks",
    );
    console.log("ok: readiness approval checks prior failed Test Suite attempts on head and tree-identical commits against filed flake Bugs");
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
