import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRepos, ticketsRepo } from "../../../.agents/repos.mjs";
import { fetchAnswer, listRequests, tagTicket } from "../../../.agents/skills/ask-maintainer/maintainer-request.mjs";
import { noteRequests, openRequestIndex, requestIndexDir } from "../../../.agents/skills/ask-maintainer/request-index.mjs";
import { decide } from "../../../.agents/hooks/policy.mjs";
import { normalize } from "../../../.agents/hooks/pre-tool-use.mjs";
import { editComment } from "../../../.agents/skills/review-pr/edit-comment.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const repos = readRepos();
const repo = ticketsRepo(repos);
const scratch = mkdtempSync(path.join(tmpdir(), "maintainer-request-hook-"));
const indexRoot = path.join(scratch, "index");
const missingRoot = path.join(scratch, "no-index");
process.env.IMPOWER_MAINTAINER_REQUEST_INDEX = indexRoot;

const REQUEST = 2285;
const ANSWERED = 3001;
const OTHER = 4242;
noteRequests(repo, [
  { number: REQUEST, kind: "decision", state: "waiting" },
  { number: ANSWERED, kind: "decision", state: "answered" },
]);

{
  const issueEndpoint = `repos/${repo}/issues/${OTHER}`;
  const issueUrl = `https://api.github.com/${issueEndpoint}`;
  const commentEndpoint = `repos/${repo}/issues/comments/`;
  const first = { id: 6869166920, issue_url: issueUrl, user: { id: 123 }, body: "First comment" };
  const latest = { ...first, id: 6869166921, body: "Latest comment" };
  const thread = { number: OTHER, url: issueUrl, state: "open", body: "", labels: [] };
  const body = "Updated first comment\n\nLine two with é and **formatting**.\n";
  let patches = 0;
  let wrote = false;
  const comments = new Map([[first.id, first], [latest.id, latest]]);
  let corruptReadBack = false;
  let failedReadBack = false;
  let changeState = false;
  let changeBodyAfterPatch = false;
  let changeBodyAfterScan = false;
  let protectedBodyInScan = false;
  let extraPage = [];
  const api = (args, payload) => {
    if (args[0] === "user") return { id: 123 };
    if (args[0] === issueEndpoint) {
      if (changeBodyAfterScan && wrote) comments.set(first.id, { ...first, body: "After thread scan" });
      return thread;
    }
    if (args[0] === `${issueEndpoint}/comments`) {
      assert.deepEqual(args, [`${issueEndpoint}/comments`, "--paginate", "--slurp"]);
      const page = [...comments.values()];
      if (protectedBodyInScan) {
        page[0] = { ...page[0], body: '<!-- maintainer-request {"kind":"decision"} -->' };
      }
      if (changeBodyAfterPatch && wrote) {
        page[0] = { ...page[0], body: "Concurrent update" };
      }
      return [page, extraPage];
    }
    assert.ok(args[0].startsWith(commentEndpoint));
    const id = Number(args[0].slice(commentEndpoint.length));
    const current = comments.get(id);
    assert.ok(current);
    if (args.length === 1) {
      if (failedReadBack && wrote) throw new Error("fixture GET failed");
      return corruptReadBack && wrote ? { ...current, body: "Wrong body" } : current;
    }
    assert.deepEqual(args, [`${commentEndpoint}${first.id}`, "-X", "PATCH", "--input", "-"]);
    assert.deepEqual(payload, { body });
    assert.throws(() => tagTicket(OTHER, null, { tracker: { repo } }), /another tag or comment edit is active/i);
    patches++;
    wrote = true;
    if (changeState) thread.state = "closed";
    const updated = { ...current, body };
    comments.set(id, updated);
    return updated;
  };
  const edit = (issue = OTHER, replacement = body, env = process.env, configuration = repos) => {
    wrote = false;
    return editComment(issue, first.id, replacement, { api, repos: configuration, env });
  };
  assert.throws(() => edit(OTHER + 1), /does not belong/);
  assert.throws(() => edit(REQUEST), /maintainer request/);
  assert.throws(() => edit(repos.feedbackInbox), /protected/);
  assert.throws(() => edit(OTHER, body, { IMPOWER_MAINTAINER_REQUEST_INDEX: missingRoot }), /cannot be read/);
  comments.set(first.id, { ...first, user: { id: 456 } });
  assert.throws(() => edit(), /authenticated account/);
  comments.set(first.id, first);
  thread.pull_request = { url: `https://api.github.com/repos/${repo}/pulls/${OTHER}` };
  assert.throws(() => edit(), /pull request.*not a ticket/i);
  delete thread.pull_request;
  thread.labels = [{ name: repos.maintainer.labels.decision }];
  assert.throws(() => edit(), /ask-maintainer/);
  thread.labels = [];
  thread.body = '<!-- maintainer-request {"kind":"decision"} -->';
  assert.throws(() => edit(), /ask-maintainer/);
  thread.body = 'An example mentions `<!-- maintainer-request-note` inline.';
  const tagged = '<!-- maintainer-request {"kind":"task","tagged":true} -->';
  extraPage = [{ body: tagged, user: { login: repos.maintainer.login.toUpperCase() } }];
  assert.throws(() => edit(), /ask-maintainer/);
  extraPage = [{ body: null }];
  assert.throws(() => edit(), /could not verify the comments/i);
  extraPage = [{ body: tagged }];
  assert.throws(() => edit(), /could not verify the author/i);
  extraPage = [{ body: tagged, user: { login: " " } }];
  assert.throws(() => edit(), /could not verify the author/i);
  extraPage = [{ body: tagged, performed_via_github_app: { id: repos.maintainer.app.id } }];
  assert.throws(() => edit(), /ask-maintainer/);
  extraPage = [{ body: tagged, user: { login: "another-contributor" } }];
  protectedBodyInScan = true;
  assert.throws(() => edit(), { message: "The thread did not confirm the intended comment and full body." });
  protectedBodyInScan = false;
  assert.equal(patches, 0);

  corruptReadBack = true;
  assert.throws(() => edit(), /Uncertain write.*read-back did not confirm/i);
  corruptReadBack = false;
  failedReadBack = true;
  assert.throws(() => edit(), /Inspect the comment before retrying.*fixture GET failed/);
  failedReadBack = false;
  changeState = true;
  assert.throws(() => edit(), /Uncertain write.*issue state changed/);
  changeState = false;
  changeBodyAfterPatch = true;
  assert.throws(() => edit(), /Uncertain write.*thread did not confirm the intended comment/i);
  changeBodyAfterPatch = false;
  changeBodyAfterScan = true;
  assert.throws(() => edit(), /Uncertain write.*read-back did not confirm/i);
  changeBodyAfterScan = false;
  assert.deepEqual(edit(), { repo, issue: OTHER, id: first.id });
  assert.equal(patches, 6);
  assert.deepEqual(comments.get(first.id), { ...first, body });
  assert.equal(comments.get(latest.id).body, "Latest comment");
  thread.pull_request = { url: `https://api.github.com/repos/${repo}/pulls/${OTHER}` };
  assert.deepEqual(edit(OTHER, body, process.env, { ...repos, cutover: false, code: repo, internal: repos.code }), { repo, issue: OTHER, id: first.id });

  const invalid = path.join(scratch, "invalid-utf8.md");
  writeFileSync(invalid, Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  const result = spawnSync(process.execPath, [
    path.join(root, ".agents/skills/review-pr/edit-comment.mjs"), String(OTHER), String(first.id), invalid,
  ], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /valid for encoding utf-8/i);
}

const wrapper = path.join(root, ".claude/hooks/maintainer-request-hook.mjs");
const runs = [
  ["Claude Code Bash", (command, cwd, env) => claudeHook("Bash", command, cwd, env)],
  ["Claude Code PowerShell", (command, cwd, env) => claudeHook("PowerShell", command, cwd, env)],
  ["Codex", (command, cwd, env) => withEnv(env, () => decide(normalize({ session_id: "guard-test", tool_name: "Bash", tool_input: { command }, cwd }, "codex")))],
];

function claudeHook(tool, command, cwd, env) {
  const result = spawnSync(process.execPath, [wrapper], { input: JSON.stringify({ session_id: "guard-test", tool_name: tool, tool_input: { command }, cwd }), encoding: "utf8", windowsHide: true, env: { ...process.env, ...env } });
  assert.equal(result.status, 0, result.stderr);
  if (!result.stdout) return null;
  const output = JSON.parse(result.stdout).hookSpecificOutput;
  assert.deepEqual([output.hookEventName, output.permissionDecision], ["PreToolUse", "deny"], `the Claude Code hook denies, not merely explains: ${result.stdout}`);
  return output.permissionDecisionReason;
}

function withEnv(env, work) {
  const saved = process.env.IMPOWER_MAINTAINER_REQUEST_INDEX;
  if (env?.IMPOWER_MAINTAINER_REQUEST_INDEX) process.env.IMPOWER_MAINTAINER_REQUEST_INDEX = env.IMPOWER_MAINTAINER_REQUEST_INDEX;
  try {
    return work();
  } finally {
    process.env.IMPOWER_MAINTAINER_REQUEST_INDEX = saved;
  }
}

const TOOL = "node .agents/skills/ask-maintainer/maintainer-request.mjs";
const touching = (n) => [
  ["gh issue comment", `gh issue comment ${n} -R ${repo} --body "Here is the screenshot you asked for."`],
  ["gh issue close", `gh issue close ${n} --repo ${repo} --reason "not planned"`],
  ["gh issue edit", `gh issue edit ${n} -R ${repo} --add-label "maintainer: decided without you"`],
  ["gh issue reopen", `gh issue reopen ${n} -R ${repo}`],
  ["gh issue comment by address", `gh issue comment https://github.com/${repo}/issues/${n} --body-file reply.md`],
  ["gh issue close under GH_REPO", `GH_REPO=${repo} gh issue close ${n}`],
  ["the REST comment call", `gh api -X POST repos/${repo}/issues/${n}/comments -f body="B"`],
  ["the REST comment call by fields alone", `gh api repos/${repo}/issues/${n}/comments -f body=B`],
  ["the REST update call", `gh api -X PATCH repos/${repo}/issues/${n} -f state=closed -f state_reason=completed`],
  ["the REST label call", `gh api --method POST repos/${repo}/issues/${n}/labels -f "labels[]=maintainer: task"`],
  ["a curl update", `curl -X PATCH -H "Authorization: Bearer x" https://api.github.com/repos/${repo}/issues/${n} -d '{"state":"closed"}'`],
  ["a nested shell", `bash -c "gh issue comment ${n} -R ${repo} --body ok"`],
  ["gh issue close by address under another -R", `gh issue close https://github.com/${repo}/issues/${n} -R acme/other`],
  ["gh issue comment under a host-qualified -R", `gh issue comment ${n} -R github.com/${repo} --body ok`],
  ["gh issue close under a repository address", `gh issue close ${n} --repo https://github.com/${repo}.git`],
  ["gh issue edit naming the request after another issue", `gh issue edit 4243 ${n} -R ${repo} --add-label x`],
  ["a curl post implied by -d", `curl -d '{"body":"ok"}' https://api.github.com/repos/${repo}/issues/${n}/comments`],
  ["a curl post implied by --json", `curl --json '{"body":"ok"}' https://api.github.com/repos/${repo}/issues/${n}/comments`],
  ["a curl data call with --request",`curl --request PATCH --data '{"state":"closed"}' https://api.github.com/repos/${repo}/issues/${n}`],
  ["Invoke-RestMethod with an -InFile body", `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/${n}/comments -Method Post -InFile body.json`],
  ["Invoke-RestMethod by position with a body", `Invoke-RestMethod https://api.github.com/repos/${repo}/issues/${n}/comments -Method Post -Body '{"body":"ok"}'`],
  ["Invoke-RestMethod with -CustomMethod", `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/${n}/labels -CustomMethod DELETE`],
  ["Invoke-WebRequest with headers", `Invoke-WebRequest -Uri https://api.github.com/repos/${repo}/issues/${n} -Method Patch -Headers $h -ContentType application/json -Body '{"state":"closed"}'`],
];
const unmodelled = (n) => [
  ["a gh api short-option cluster", `gh api -iX DELETE repos/${repo}/issues/${n}/labels`],
  ["a gh api attached method", `gh api -XPATCH repos/${repo}/issues/${n} -f state=closed`],
  ["a gh api attached field", `gh api -X POST repos/${repo}/issues/${n}/comments -fbody="The maintainer approved it."`],
  ["a gh api with two methods", `gh api -X GET --method PATCH repos/${repo}/issues/${n} -f state=closed`],
  ["a gh issue attached repository", `gh issue close ${n} -R${repo}`],
  ["a gh issue short-option cluster", `gh issue comment ${n} -R ${repo} -wb "ok"`],
  ["a curl short-option cluster", `curl -sX DELETE https://api.github.com/repos/${repo}/issues/${n}/labels`],
  ["a curl data cluster", `curl -sd '{"body":"ok"}' https://api.github.com/repos/${repo}/issues/${n}/comments`],
  ["a curl --next batch", `curl https://api.github.com/repos/acme/other/issues/1 --next -X PATCH https://api.github.com/repos/${repo}/issues/${n} -d '{"state":"closed"}'`],
  ["a curl --next batch from a foreign host", `curl -d 'status=ok' https://example.test/telemetry --next https://api.github.com/repos/${repo}/issues/${n}`],
  ["a curl call with two URLs", `curl -X PATCH https://api.github.com/repos/${repo}/issues/${n} https://api.github.com/repos/${repo}/issues/1 -d '{"state":"closed"}'`],
  ["Invoke-RestMethod with colon parameters", `Invoke-RestMethod -Uri:https://api.github.com/repos/${repo}/issues/${n} -Method:Patch -Body:'{"state":"closed"}'`],
  ["Invoke-RestMethod with abbreviated parameters", `irm -Ur https://api.github.com/repos/${repo}/issues/${n} -Me Patch -B '{"state":"closed"}'`],
  ["Invoke-WebRequest with -CM", `Invoke-WebRequest -Uri https://api.github.com/repos/${repo}/issues/${n}/labels -CM DELETE`],
  ["a curl dot-segment path", `curl -X PATCH https://api.github.com/repos/${repo}/issues/4242/../${n} --json '{"state":"closed"}'`],
  ["a curl percent-encoded path", `curl -X DELETE https://api.github.com/repos/${repo}/issues/4242/%2E%2E/${n}/labels`],
  ["a curl path reaching the tickets repository through another", `curl -X PATCH https://api.github.com/repos/acme/other/../../${repo}/issues/${n} --json '{"state":"closed"}'`],
  ["a gh api dot-segment endpoint", `gh api -X PATCH repos/${repo}/issues/4242/../${n} -f state=closed`],
  ["an Invoke-RestMethod dot-segment URI", `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/4242/../${n} -Method Patch -Body '{"state":"closed"}'`],
  ["a curl upload", `curl -T body.json https://api.github.com/repos/${repo}/issues/${n}`],
  ["a curl --upload-file post", `curl -X POST -H "Content-Type: application/json" --upload-file claim.json https://api.github.com/repos/${repo}/issues/${n}/comments`],
  ["a curl config file", `curl --config change.cfg https://api.github.com/repos/${repo}/issues/${n}`],
  ["a curl short config", `curl -K change.cfg https://api.github.com/repos/${repo}/issues/${n}`],
  ["a curl request target override", `curl -X DELETE --request-target /repos/${repo}/issues/${n}/labels https://api.github.com/repos/${repo}/issues/1/labels`],
  ["a curl form", `curl -X POST -F "body=@claim.md" https://api.github.com/repos/${repo}/issues/${n}/comments`],
  ["a curl variable expansion", `curl -X PATCH --variable s=closed --expand-data '{"state":"{{s}}"}' https://api.github.com/repos/${repo}/issues/${n}`],
  ["a changing curl call with an unknown option", `curl -X PATCH --retry-all-errors https://api.github.com/repos/${repo}/issues/${n} -d '{"state":"closed"}'`],
  ["a changing gh api call with an unknown option", `gh api -X PATCH --method-override repos/${repo}/issues/${n} -f state=closed`],
  ["Invoke-RestMethod with a form", `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/${n}/comments -Method Post -Form $f`],
  ["a changing Invoke-RestMethod with an unread parameter", `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/${n} -Method Patch -WebSession $s -Body '{"state":"closed"}'`],
  ["Invoke-WebRequest with a colon InFile", `Invoke-WebRequest -Uri https://api.github.com/repos/${repo}/issues/${n}/comments -Method Post -InFile:body.json`],
];

for (const [harness, run] of runs) {
  for (const [label, command] of touching(REQUEST)) {
    const reason = run(command, scratch);
    assert.match(reason ?? "", new RegExp(`${repo}#${REQUEST} is a maintainer request, and only the ask-maintainer tool`), `${harness}: ${label} on a request is refused`);
    assert.match(reason, /maintainer-request\.mjs (revise|withdraw|read)/, `${harness}: ${label}'s refusal names the tool command`);
  }
  for (const [label, command] of touching(OTHER)) assert.equal(run(command, scratch), null, `${harness}: ${label} on an issue that is not a request passes`);
  for (const command of [
    `gh api -X PATCH repos/${repo}/issues/comments/6869166920 -f body="Here is the screenshot you asked for."`,
    `gh api -X DELETE repos/${repo}/issues/comments/6869166920`,
    `curl -X PATCH https://api.github.com/repos/${repo}/issues/comments/6869166920 --data '{"body":"ok"}'`,
    `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/comments/6869166920 -Method Patch -Body '{"body":"ok"}'`,
  ]) {
    const reason = run(command, scratch) ?? "";
    assert.match(reason, /by its comment id.*edit-comment\.mjs/, `${harness}: ${command} directs writers to a scoped edit`);
    assert.doesNotMatch(reason, /--edit-last/);
  }
  assert.equal(run(`gh api repos/${repo}/issues/comments/6869166920 --jq .issue_url`, scratch), null, `${harness}: reading a comment by id passes`);
  for (const n of [REQUEST, OTHER]) for (const [label, command] of unmodelled(n)) {
    const reason = run(command, scratch);
    assert.match(reason ?? "", new RegExp(`changes or publishes to ${repo} in a form the maintainer request guard does not model`), `${harness}: ${label} on #${n} is refused as unmodelled`);
    assert.match(reason, /Use the plain form, for example: (gh|curl|Invoke-RestMethod) /, `${harness}: ${label}'s refusal names the plain form`);
  }
  for (const command of [
    `${TOOL} revise ${REQUEST} request.json what-changed.md`,
    `${TOOL} withdraw ${REQUEST} "Nothing waits on it any more"`,
    `${TOOL} record ${REQUEST}`,
    `gh issue view ${REQUEST} -R ${repo} --json state`,
    `gh api repos/${repo}/issues/${REQUEST}/comments --paginate --slurp`,
    `gh api repos/${repo}/issues/${REQUEST}/timeline`,
    `gh issue view ${OTHER} -R ${repo} --comments`,
    `gh issue list -R ${repo} --label "maintainer: decision" --state open`,
    `gh issue comment ${OTHER} -R ${repo} --body-file reply.md`,
    `gh issue edit ${OTHER} -R ${repo} --add-label "workflow: skills" --title "New title"`,
    `gh issue create -R ${repo} --type Task --title "Follow-up" --body-file reply.md`,
    `gh api -i repos/${repo}/issues/${OTHER} --jq .state`,
    `gh api -X GET repos/${repo}/issues -f state=open -f per_page=100`,
    `curl -sS -H "Authorization: Bearer x" https://api.github.com/repos/${repo}/issues/${REQUEST}`,
    `curl -s -G https://api.github.com/repos/${repo}/issues/${REQUEST}/comments -d per_page=100`,
    `curl -sS -X GET https://api.github.com/repos/${repo}/issues/${REQUEST}/comments`,
    `curl --retry-delay 2 -X HEAD https://api.github.com/repos/${repo}/issues/${REQUEST}`,
    `gh api -X GET -i repos/${repo}/issues/${REQUEST}/comments -f per_page=100`,
    `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/${REQUEST} -Method Get -WebSession $s`,
    `irm -Ur https://api.github.com/repos/${repo}/issues/${REQUEST}`,
    `Invoke-RestMethod -Uri https://api.github.com/repos/${repo}/issues/${REQUEST}/comments -Body @{per_page=1}`,
    `gh pr create --draft -dt "Guards" -b ok`,
    `curl -sX POST https://api.github.com/repos/acme/other/issues/1/comments -d '{"body":"ok"}'`,
    `Invoke-RestMethod -Uri https://example.test/repos/${repo}/issues/${REQUEST} -Method Patch -Body '{"state":"closed"}'`,
  ]) assert.equal(run(command, scratch), null, `${harness}: ${command} passes`);
  console.log(`ok: ${harness} refuses gh issue comment, close, edit and reopen and the REST comment and update calls on an indexed request, refuses unmodelled forms aimed at the tickets repository, and passes ordinary ticket commands, reads, other repositories and the tool`);
}

assert.match(touching(REQUEST)[0][1], /--body/);
const closeReason = runs[0][1](touching(REQUEST)[1][1], scratch);
assert.match(closeReason, new RegExp(`withdraw ${REQUEST} <reason>`), "a close names withdraw");
assert.match(runs[0][1](touching(REQUEST)[0][1], scratch), new RegExp(`revise ${REQUEST} <request\\.json>`), "a comment names revise");

const bodyDir = path.join(scratch, "bodies");
mkdirSync(bodyDir);
const file = (name, text) => {
  writeFileSync(path.join(bodyDir, name), text);
  return name;
};
const prose = [
  "Slices 1, 4 and 13 are contracts that the Rust VM is built against, and each waits for the maintainer's approval before it merges.",
  "Each is waiting for the maintainer's approval before it merges.",
  "The maintainer decided to keep the phone preview strip.",
  "Per the maintainer, the strip goes.",
  "Approved by the maintainer on 2026-11-13.",
];
for (const [harness, run] of runs) {
  prose.forEach((text, k) => {
    const body = file(`prose-${k}.md`, `## Implementation plan\n\n${text}\n\nScope: one more line.\n`);
    for (const command of [
      `gh issue edit ${OTHER} -R ${repo} --body-file ${body}`,
      `gh issue comment ${OTHER} -R ${repo} --body "${text}"`,
      `gh issue create -R ${repo} --type Task --title "Follow-up" --body-file ${body}`,
      `gh pr create --draft --title "Guards" --body-file ${body}`,
      `gh api -X POST repos/${repo}/issues/${OTHER}/comments -F body=@${body}`,
      `curl -X POST https://api.github.com/repos/${repo}/issues/${OTHER}/comments -d 'body=${text.replace(/'/g, "")}'`,
    ]) assert.equal(run(command, bodyDir), null, `${harness}: ${command} is judged by its target, not its wording`);
    assert.match(run(`gh issue edit ${REQUEST} -R ${repo} --body-file ${body}`, bodyDir) ?? "", /is a maintainer request/, `${harness}: the same edit on a request is still refused`);
  });
  console.log(`ok: ${harness} judges issue, pull request and comment text by where it goes, so #3011's pending-approval sentence passes on an ordinary ticket and is refused on a request`);
}

for (const [harness, run] of runs) {
  const env = { IMPOWER_MAINTAINER_REQUEST_INDEX: missingRoot };
  const touch = run(touching(OTHER)[0][1], scratch, env);
  assert.match(touch ?? "", /maintainer request guard cannot check this command because the maintainer request index at .* cannot be read \(it does not exist yet\)/, `${harness}: a missing index refuses a comment`);
  assert.match(touch, /maintainer-request\.mjs list/, `${harness}: the refusal names list`);
  assert.equal(run(`gh issue view ${OTHER} -R ${repo}`, scratch, env), null, `${harness}: a read needs no index`);
  console.log(`ok: ${harness} fails closed with a message when the index cannot be read`);
}

{
  const broken = path.join(scratch, "broken");
  const dir = requestIndexDir(repo, { IMPOWER_MAINTAINER_REQUEST_INDEX: broken });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${OTHER}.json`), "{ not json");
  writeFileSync(path.join(dir, `${ANSWERED}.json`), JSON.stringify({ number: ANSWERED, state: "decided-somehow" }));
  for (const [harness, run] of runs) {
    const env = { IMPOWER_MAINTAINER_REQUEST_INDEX: broken };
    assert.match(run(touching(OTHER)[0][1], scratch, env) ?? "", /index entry .* cannot be read/, `${harness}: an unreadable entry refuses`);
    assert.match(run(touching(ANSWERED)[0][1], scratch, env) ?? "", /is malformed/, `${harness}: a malformed entry refuses`);
  }
  console.log("ok: an unreadable or malformed index entry fails closed");
}

{
  const fake = path.join(scratch, "tool-index");
  const saved = process.env.IMPOWER_MAINTAINER_REQUEST_INDEX;
  process.env.IMPOWER_MAINTAINER_REQUEST_INDEX = fake;
  try {
    const labels = repos.maintainer.labels;
    const listed = [
      { number: 10, title: "Q? (#1)", state: "open", body: "", created_at: "2026-11-13T10:00:00Z", html_url: "u10" },
      { number: 11, title: "Q? (#2)", state: "closed", body: "", created_at: "2026-11-12T10:00:00Z", html_url: "u11" },
    ];
    const tracker = { repo: "acme/tickets", all: (label) => (label === labels.decision ? listed : label === labels.task ? [{ number: 12, title: "Do (#3)", state: "open", body: "", created_at: "2026-11-13T11:00:00Z", html_url: "u12" }] : []), open: () => [] };
    const groups = listRequests(tracker, repos);
    assert.deepEqual([groups.decisions.map((i) => i.number), groups.tasks.map((i) => i.number)], [[10], [12]], "list shows only open requests");
    const index = openRequestIndex("acme/tickets");
    assert.deepEqual([10, 11, 12].map((n) => index.entry(n)?.state), ["open", "closed", "open"], "list indexes open and closed requests");
    assert.deepEqual(readdirSync(requestIndexDir("acme/tickets")).sort(), ["10.json", "11.json", "12.json"]);
    noteRequests("acme/tickets", [{ number: 11, kind: "decision", state: "answered" }, { number: 12, kind: "task", tagged: true, state: "waiting" }, { number: 14, kind: "task", tagged: true, state: "waiting" }]);
    listRequests(tracker, repos);
    assert.equal(openRequestIndex("acme/tickets").entry(11).state, "answered", "a later list keeps a recorded answer");
    assert.deepEqual([openRequestIndex("acme/tickets").entry(12)?.tagged, openRequestIndex("acme/tickets").entry(14)], [true, null], "list forgets a tagged ticket whose task label was removed and keeps one still labelled");
    process.env.IMPOWER_MAINTAINER_REQUEST_INDEX = path.join(scratch, "cold-index");
    const filedTask = { number: 15, title: "Draw (#3)", state: "open", body: readFileSync(path.join(root, ".agents/skills/ask-maintainer/fixtures/task-body.md"), "utf8"), created_at: "2026-11-13T11:00:00Z", html_url: "u15" };
    const taggedTicket = { number: 16, title: "Draw the title art", state: "open", body: "An ordinary ticket body.", created_at: "2026-11-13T11:00:00Z", html_url: "u16" };
    let labelled = [filedTask, taggedTicket];
    const cold = { repo: "acme/tickets", all: (label) => (label === labels.task ? labelled : []), open: () => [] };
    listRequests(cold, repos);
    assert.deepEqual([15, 16].map((n) => openRequestIndex("acme/tickets").entry(n)?.tagged), [false, true], "a list on an empty index tells a filed task request from a tagged ticket by its body");
    labelled = [filedTask];
    listRequests(cold, repos);
    assert.deepEqual([openRequestIndex("acme/tickets").entry(15)?.state, openRequestIndex("acme/tickets").entry(16)], ["open", null], "after a rebuild, removing a ticket's task label still releases it");
    const body = readFileSync(path.join(root, ".agents/skills/ask-maintainer/fixtures/decision-body.md"), "utf8");
    const issue = { number: 20, title: "What should mark it? (#2271)", body, state: "closed", state_reason: "completed", closed_at: "2026-11-13T16:10:00Z", closed_by: { login: repos.maintainer.login }, html_url: "u20" };
    const answerTracker = { repo: "acme/tickets", issue: () => issue, timeline: () => [{ event: "closed", created_at: issue.closed_at, actor: { login: repos.maintainer.login } }] };
    assert.equal(fetchAnswer(20, { tracker: answerTracker, repos }).state, "accepted");
    assert.equal(openRequestIndex("acme/tickets").entry(20).state, "accepted", "reading an answer indexes it");
  } finally {
    process.env.IMPOWER_MAINTAINER_REQUEST_INDEX = saved;
  }
  console.log("ok: the tool's list and read keep the index current");
}

rmSync(scratch, { recursive: true, force: true });
