import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { testShell } from "../../skills/drive-web-editor/redgreen.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tmp = process.env.IMPOWER_SYSTEM_TMPDIR || os.tmpdir();
const stateDir = fs.mkdtempSync(path.join(tmp, "impower-title-test-"));
console.log("state directory: " + stateDir);
process.env.IMPOWER_SESSION_TITLE_DIR = stateDir;
const { deriveTitle, deriveWorktree, afterTool, gate, statePath, sessionKey, ackCommand, worktreeId }= await import("../../hooks/session-title.mjs");

const fixture = fs.mkdtempSync(path.join(tmp, "impower-title-repo-"));
const repo = path.join(fixture, "checkout");
fs.mkdirSync(repo);
console.log("fixture repository: " + repo);
const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true });
const ok = (result) => assert.equal(result.status, 0, result.stderr);
ok(git("init", "-q"));
ok(git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "base"));
ok(git("worktree", "add", "-q", "-b", "fix/302-filterimage-layers", path.join(fixture, "impower.worktrees", "fix", "302-filterimage-layers")));
ok(git("worktree", "add", "-q", "-b", "feat/9-second-thing", path.join(fixture, "y")));

const wt302 = path.join(fixture, "impower.worktrees", "fix", "302-filterimage-layers");
const wtY = path.join(fixture, "y");

const create = "git worktree add -b fix/302-filterimage-layers ../impower.worktrees/fix/302-filterimage-layers origin/main";
assert.equal(deriveTitle(create), "FIX #302: filterimage layers");
for (const [type, label] of [["feat", "FEAT"], ["perf", "PERF"], ["docs", "DOCS"], ["test", "TEST"], ["refactor", "REFACTOR"], ["ci", "CI"]]) {
  assert.equal(deriveTitle(`git fetch origin main && git worktree add -b ${type}/41-two-words ../impower.worktrees/${type}/41-two-words origin/main`), `${label} #41: two words`);
}
assert.equal(deriveTitle('git worktree add -B "feat/7-quoted-branch" ../x origin/main'), "FEAT #7: quoted branch");
assert.equal(deriveTitle("git worktree add --detach ../x -b=docs/8-equals-form"), null, "only the documented -b <branch> form is recognised");
for (const miss of ["git worktree add -b claude/sparkdown-docs ../x origin/main", "git worktree add -b fix/no-number ../x", "git worktree add ../x fix/302-existing-branch", "git worktree list", "echo fix/302-filterimage-layers", "git worktree add -b chore/9-other-type ../x", `echo ${create}`, `printf '%s' '${create}'`, `Write-Output "${create}"`]) {
  assert.equal(deriveTitle(miss), null, miss);
}
assert.equal(deriveTitle(`cd x; ${create}`), "FIX #302: filterimage layers");
assert.equal(deriveTitle(`if true; then ${create}; fi`), "FIX #302: filterimage layers");
assert.equal(deriveTitle(`# set up\n${create}`), "FIX #302: filterimage layers", "a comment ends at the line break");
assert.equal(deriveTitle(`${create} # new worktree`), "FIX #302: filterimage layers");
assert.equal(deriveTitle(`git worktree add -b fix/302-filterimage-layers ../a#b origin/main`), "FIX #302: filterimage layers", "# inside a word is not a comment");
for (const quoted of [`echo 'note; ${create}'`, `echo "note && ${create}"`, `echo note\\; ${create}`, `git commit -m "then ${create}"`, `Write-Output note\`; ${create}`, `Write-Output no-op #; ${create}`, `# ${create}`, `echo "a\`"; ${create}"`]) {
  assert.equal(deriveTitle(quoted), null, quoted);
}
assert.deepEqual(deriveWorktree("git worktree add --lock --reason 'x y' -b docs/5-two-words C:\\work\\wt HEAD"), { branch: "docs/5-two-words", target: "C:\\work\\wt", title: "DOCS #5: two words" }, "Windows paths keep their backslashes");

const shell = (session_id, command, tool_name = "Bash") => ({ session_id, cwd: repo, tool_name, tool_input: { command } });
const inWt = (session_id, command, tool_name = "Bash", cwd = wt302) => ({ ...shell(session_id, command, tool_name), cwd });
const rename = (session_id, title, tool_name = "mcp__ccd_session_mgmt__set_session_title", target = "self") => ({ session_id, tool_name, tool_input: tool_name.endsWith("set_thread_title") ? { title } : { session_id: target, title } });
const smartPrefixes = ["$env:IMPOWER_TITLE_PROBE='safe\u2019; Write-Output IMPOWER_EXTRA; Write-Output \u2018safe'; ", '$env:IMPOWER_TITLE_PROBE="safe\u201d; Write-Output IMPOWER_EXTRA; Write-Output \u201csafe"; '];

assert.equal(afterTool(shell("failed", "git worktree add -b fix/303-never-created ../z origin/main"), "codex"), null);
assert.equal(gate(inWt("failed", "git status"), "codex"), null);
assert.equal(afterTool({ ...shell("failed", create), cwd: tmp }, "codex"), null, "outside the repository no worktree is listed");
const duplicate = "git worktree add -b fix/302-filterimage-layers ../second-copy origin/main";
assert.notEqual(git(...duplicate.split(" ").slice(1)).status, 0, "git refuses the duplicate branch");
assert.equal(afterTool(shell("failed", duplicate), "codex"), null);
assert.equal(gate(inWt("failed", "git status"), "codex"), null);

assert.equal(afterTool(shell("a", "git status"), "claude"), null);
assert.equal(fs.existsSync(statePath("a")), false);
assert.equal(gate(inWt("a", "git status"), "claude"), null);

const context = afterTool(shell("a", create), "claude");
assert.match(context, /FIX #302: filterimage layers/);
assert.match(context, /set_session_title/);
assert.match(context, /tool search/i);
assert.ok(statePath("a").startsWith(stateDir), "state lives in the private directory");
const fromRoot = path.relative(root, statePath("a"));
assert.ok(fromRoot.startsWith("..") || path.isAbsolute(fromRoot), "state is never inside the checkout: " + fromRoot);

const denied = gate(inWt("a", "git status"), "claude");
assert.match(denied, /FIX #302: filterimage layers/);
assert.match(gate(inWt("a", "Get-ChildItem", "PowerShell"), "claude"), /set_session_title/);

assert.equal(gate(inWt("b", "git status"), "claude"), null);

assert.match(afterTool(rename("a", "Something else"), "claude"), /FIX #302: filterimage layers/);
assert.ok(gate(inWt("a", "git status"), "claude"));
assert.match(afterTool(rename("a", "FIX #302: filterimage layers", undefined, "local_other"), "claude"), /FIX #302/, "renaming another session does not confirm");
assert.ok(gate(inWt("a", "git status"), "claude"));
assert.equal(afterTool(rename("a", "FIX #302: filterimage layers"), "claude"), null);
assert.equal(gate(inWt("a", "git status"), "claude"), null);

if (process.platform === "win32") {
  const short = spawnSync("cmd.exe", ["/d", "/c", `for %I in ("${repo}") do @echo %~sI`], { encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true }).stdout.trim();
  if (short && short.toLowerCase() !== repo.toLowerCase()) {
    assert.match(afterTool({ ...shell("short", create), cwd: short }, "codex"), /FIX #302/, short);
    afterTool(rename("short", "FIX #302: filterimage layers", "set_thread_title"), "codex");
  } else console.log("SKIP: 8.3 short names are unavailable for " + repo);
}

afterTool(shell("a", "git worktree add -b feat/9-second-thing ../y origin/main"), "claude");
assert.match(gate(inWt("a", "ls", "Bash", wtY), "claude"), /FEAT #9: second thing/);

const codexContext = afterTool(shell("c", create), "codex");
assert.match(codexContext, /set_thread_title/);
const ack = codexContext.match(/`(node [^`]+ confirm [^`]+)`/)?.[1];
assert.ok(ack, codexContext);
assert.ok(gate(inWt("c", "git status"), "codex"));
assert.equal(gate(inWt("c", ack), "codex"), null);
for (const [tool, prefix] of [["Bash", "CLAUDE_EFFORT=medium "], ["Bash", "CLAUDE_EFFORT='medium' OTHER=two "], ["PowerShell", "$env:CLAUDE_EFFORT='medium'; "], ["PowerShell", '$env:CLAUDE_EFFORT = "medium"; $env:OTHER=\'two\'; ']]) {
  assert.equal(gate(inWt("c", prefix + ack, tool), "codex"), null, prefix);
  for (const suffix of [" && git status", "; git status", " extra", " | cat"]) assert.ok(gate(inWt("c", prefix + ack + suffix, tool), "codex"), prefix + suffix);
  assert.ok(gate(inWt("c", prefix + ack.replace(sessionKey("c"), sessionKey("other")), tool), "codex"));
  assert.ok(gate(inWt("c", prefix + ack.replace(worktreeId(wt302), worktreeId(wtY)), tool), "codex"));
  assert.ok(gate(inWt("c", prefix + ack.replace(/"[^"]+"/, '"C:/elsewhere/session-title.mjs"'), tool), "codex"));
}
for (const [tool, prefix] of [["Bash", "echo medium; "], ["Bash", "CLAUDE_EFFORT=$(echo medium) "], ["Bash", 'CLAUDE_EFFORT="$(echo medium)" '], ["Bash", "CLAUDE_EFFORT=medium; "], ["PowerShell", "$env:OTHER=Get-Location; "], ["PowerShell", "$env:CLAUDE_EFFORT='medium'; $env:OTHER=Get-Location; "], ["PowerShell", "$env:CLAUDE_EFFORT=(Write-Output medium); "], ["PowerShell", '$env:CLAUDE_EFFORT="$(Write-Output medium)"; '], ["PowerShell", "$env:CLAUDE_EFFORT='medium'; Get-ChildItem; "]]) {
  assert.ok(gate(inWt("c", prefix + ack, tool), "codex"), prefix);
}
for (const harness of ["claude", "codex"]) {
  const message = afterTool({ ...shell("subagent-" + harness, create), agent_id: "writer" }, harness);
  assert.match(message, /rename tool.*unavailable or refuses/i);
  assert.ok(message.includes(ackCommand("subagent-" + harness, wt302)));
  assert.match(gate(inWt("subagent-" + harness, "git status"), harness), /rename tool.*unavailable or refuses/i);
}
for (const prefix of smartPrefixes) assert.ok(gate(inWt("c", prefix + ack, "PowerShell"), "codex"), prefix);
const hookPath = path.join(root, ".agents/hooks/session-title.mjs");
const keyC = sessionKey("c");
const idC = worktreeId(wt302);
assert.equal(gate(inWt("c", `node ${hookPath.replaceAll("\\", "/")} confirm ${keyC} ${idC}`), "codex"), null, "an unquoted path to the same script is accepted");
for (const other of [`node "C:/elsewhere/session-title.mjs" confirm ${keyC} ${idC}`, `node ./session-title.mjs confirm ${keyC} ${idC}`, `node "${hookPath}" confirm ${sessionKey("d")} ${idC}`, `node "${hookPath}" confirm c ${idC}`, `node "${hookPath}" confirm ${keyC}`, `node "${hookPath}" confirm ${keyC} ${worktreeId(wtY)}`, `${ack} && git status`, `${ack}; git status`, `node "${hookPath}" confirm ${keyC} ${idC} extra`]) {
  assert.ok(gate(inWt("c", other), "codex"), other);
}
assert.equal(afterTool(rename("c", "FIX #302: filterimage layers", "set_thread_title"), "codex"), null);
assert.equal(gate(inWt("c", "git status"), "codex"), null);

afterTool(shell("d", create), "codex");
afterTool(shell("e", create), "codex");
const cli = path.join(root, ".agents/hooks/session-title.mjs");
const confirm = (key, id = worktreeId(wt302)) => spawnSync(process.execPath, [cli, "confirm", key, id], { encoding: "utf8", env: process.env, windowsHide: true });
assert.equal(confirm(sessionKey("d"), worktreeId(wtY)).status, 1, "a worktree with no pending title is not acknowledged");
assert.ok(gate(inWt("d", "git status"), "codex"));
const confirmed = confirm(sessionKey("d"));
assert.equal(confirmed.status, 0, confirmed.stderr);
assert.equal(gate(inWt("d", "git status"), "codex"), null);
assert.ok(gate(inWt("e", "git status"), "codex"));
assert.equal(confirm(sessionKey("unknown")).status, 1);
assert.equal(confirm("d").status, 2, "only a session key is accepted");
assert.equal(spawnSync(process.execPath, [cli, "confirm", sessionKey("e")], { encoding: "utf8", env: process.env, windowsHide: true }).status, 2, "a worktree id is required");

const bashShell = process.platform === "win32" ? testShell() : "bash";
for (const [tool, executable, args, prefix] of [
  ["Bash", bashShell, ["-c"], "CLAUDE_EFFORT=medium "],
  ...(process.platform === "win32" ? [["PowerShell", "powershell.exe", ["-NoProfile", "-NonInteractive", "-Command"], "$env:CLAUDE_EFFORT='medium'; "]] : []),
]) {
  const session = "prefix-" + tool;
  afterTool(shell(session, create, tool), "codex");
  if (tool === "PowerShell") {
    const bare = "$env:IMPOWER_TITLE_PROBE=Get-Location; ";
    const evaluated = spawnSync(executable, [...args, bare + "[Console]::Write($env:IMPOWER_TITLE_PROBE)"], { cwd: repo, encoding: "utf8", env: process.env, windowsHide: true });
    assert.equal(evaluated.status, 0, evaluated.stderr);
    assert.equal(fs.realpathSync.native(evaluated.stdout), fs.realpathSync.native(repo));
    assert.ok(gate(inWt(session, bare + ackCommand(session, wt302), tool), "codex"));
    for (const smart of smartPrefixes) {
      const extra = spawnSync(executable, [...args, smart], { cwd: repo, encoding: "utf8", env: process.env, windowsHide: true });
      assert.equal(extra.status, 0, extra.stderr);
      assert.match(extra.stdout, /IMPOWER_EXTRA/);
      assert.ok(gate(inWt(session, smart + ackCommand(session, wt302), tool), "codex"));
    }
  }
  const command = prefix + ackCommand(session, wt302);
  assert.equal(gate(inWt(session, command, tool), "codex"), null);
  const result = spawnSync(executable, [...args, command], { encoding: "utf8", env: process.env, windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /acknowledged/);
  assert.equal(gate(inWt(session, "git status", tool), "codex"), null);
}
if (process.platform !== "win32") console.log("SKIP: native PowerShell environment-prefix confirmation requires Windows");
for (const odd of ["space id", "x;echo${IFS}INJECTED", "q'uote\"d"]) {
  const message = afterTool(shell(odd, create), "codex");
  const command = message.match(/`(node [^`]+ confirm [^`]+)`/)[1];
  assert.equal(command, ackCommand(odd, wt302));
  assert.ok(!command.includes(odd), command);
  assert.equal(gate(inWt(odd, command), "codex"), null, odd);
  const ran = spawnSync(bashShell, ["-c", command], { encoding: "utf8", env: process.env, windowsHide: true });
  assert.equal(ran.status, 0, ran.stderr);
  assert.doesNotMatch(ran.stdout, /INJECTED/);
  assert.equal(gate(inWt(odd, "git status"), "codex"), null, "the prescribed command clears the gate for " + odd);
}

assert.equal(path.dirname(statePath("../../evil")), stateDir);

afterTool(shell("x/y", create), "claude");
afterTool(shell("x?y", "git worktree add -b feat/9-second-thing ../y origin/main"), "claude");
afterTool(shell("X/Y", create), "claude");
assert.notEqual(statePath("x/y"), statePath("x?y"));
assert.notEqual(statePath("x/y").toLowerCase(), statePath("X/Y").toLowerCase());
assert.match(gate(inWt("x/y", "ls"), "claude"), /FIX #302/);
assert.match(gate(inWt("x?y", "ls", "Bash", wtY), "claude"), /FEAT #9/);
afterTool(rename("x?y", "FEAT #9: second thing"), "claude");
assert.match(gate(inWt("x/y", "ls"), "claude"), /FIX #302/);
assert.match(gate(inWt("X/Y", "ls"), "claude"), /FIX #302/);

{
  const wt9 = wtY;
  const at = (cwd, command) => ({ ...shell("shared", command), cwd });
  afterTool(shell("shared", create), "claude");
  afterTool(shell("shared", "git worktree add -b feat/9-second-thing ../y origin/main"), "claude");
  assert.match(gate(at(wt302, "git status"), "claude"), /FIX #302: filterimage layers/);
  assert.doesNotMatch(gate(at(wt302, "git status"), "claude"), /FEAT #9/, "a writer is told only about its own worktree");
  assert.match(gate(at(wt9, "git status"), "claude"), /FEAT #9: second thing/);
  assert.doesNotMatch(gate(at(wt9, "git status"), "claude"), /FIX #302/);
  assert.equal(gate(at(repo, "git status"), "claude"), null, "a writer outside every pending worktree is never refused");
  assert.equal(gate(at(tmp, "git status"), "claude"), null);
  assert.match(gate(at(repo, `cd ${wt9.replaceAll("\\", "/")} && git status`), "claude"), /FEAT #9/, "entering a pending worktree from elsewhere is gated");
  assert.equal(gate(at(repo, "git -C ../y-other status"), "claude"), null, "a sibling directory with a longer name is not the worktree");
  assert.equal(afterTool(rename("shared", "FIX #302: filterimage layers"), "claude"), null);
  assert.equal(gate(at(wt302, "git status"), "claude"), null);
  assert.match(gate(at(wt9, "git status"), "claude"), /FEAT #9/);
  afterTool(shell("shared", create), "claude");
  const siblingRename = afterTool({ ...rename("shared", "FIX #302: filterimage layers"), cwd: wt9 }, "claude");
  assert.match(siblingRename, /FEAT #9: second thing/, "the sibling is told its own title");
  assert.match(gate(at(wt302, "git status"), "claude"), /FIX #302/, "the rename from another worktree left this one pending");
  assert.equal(afterTool({ ...rename("shared", "FIX #302: filterimage layers"), cwd: wt302 }, "claude"), null);
  assert.equal(gate(at(wt302, "git status"), "claude"), null, "a rename from its own worktree acknowledges it");
  afterTool(shell("shared", create), "claude");
  assert.equal(afterTool({ ...rename("shared", "FEAT #9: second thing"), cwd: repo }, "claude"), null);
  assert.equal(gate(at(wt9, "git status"), "claude"), null);
  assert.match(gate(at(wt302, "git status"), "claude"), /FIX #302/, "the other worktree stays pending");
  afterTool(shell("shared", "git worktree add -b feat/9-second-thing ../y origin/main"), "claude");
  afterTool(shell("shared", create), "claude");
  assert.equal(gate(at(wt9, ackCommand("shared", wt302)), "claude") === null, false, "the sibling's acknowledgement does not clear this worktree");
  const ackWt9 = ackCommand("shared", wt9);
  assert.equal(gate(at(wt9, ackWt9), "claude"), null);
  const cli = path.join(root, ".agents/hooks/session-title.mjs");
  assert.equal(spawnSync(process.execPath, [cli, "confirm", sessionKey("shared"), worktreeId(wt9)], { encoding: "utf8", env: process.env, windowsHide: true }).status, 0);
  assert.equal(gate(at(wt9, "git status"), "claude"), null);
  assert.match(gate(at(wt302, "git status"), "claude"), /FIX #302/, "confirming one worktree leaves the sibling pending");
  afterTool(rename("shared", "FIX #302: filterimage layers"), "claude");
}

{
  const post = path.join(root, ".agents/hooks/post-tool-use.mjs");
  const runPost = (payload) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [post, "claude"], { env: process.env, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`post hook exited ${code}: ${stderr}`))));
    child.stdin.end(JSON.stringify({ ...payload, hook_event_name: "PostToolUse" }));
  });
  const creation = (i) => {
    const branch = `fix/${600 + i}-race-${i}`;
    const target = path.join(fixture, "race", String(i));
    ok(git("worktree", "add", "-q", "-b", branch, target));
    return { target, title: `FIX #${600 + i}: race ${i}`, payload: shell("race", `git worktree add -b ${branch} ../race/${i} origin/main`) };
  };
  const [first, second, ...rest] = [0, 1, 2, 3, 4, 5, 6, 7].map(creation);
  const lock = statePath("race") + ".lock";
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(lock, "held");
  const waiting = runPost(first.payload);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(fs.existsSync(statePath("race")), false, "an update does not write while the session's lock is held");
  fs.rmSync(lock);
  await waiting;
  assert.match(gate(inWt("race", "ls", "Bash", first.target), "claude"), new RegExp(first.title));
  await Promise.all([second, ...rest].map((created) => runPost(created.payload)));
  for (const created of [first, second, ...rest]) assert.match(gate(inWt("race", "ls", "Bash", created.target), "claude"), new RegExp(created.title), created.title);
}

{
  const wt = path.join(fixture, "spelling");
  ok(git("worktree", "add", "-q", "-b", "docs/700-spelled-path", wt));
  afterTool(shell("spelling", "git worktree add -b docs/700-spelled-path ../spelling origin/main"), "claude");
  const cwdElsewhere = (command) => ({ ...shell("spelling", command), cwd: repo });
  assert.match(gate(cwdElsewhere("cd ../spelling && git status"), "claude"), /DOCS #700/, "a relative operand resolves against the working directory");
  assert.match(gate(cwdElsewhere(`git -C "${path.join(wt, "..", "spelling").replaceAll("\\", "/")}" status`), "claude"), /DOCS #700/, "a path with a parent segment resolves to the worktree");
  assert.equal(gate(cwdElsewhere("git -C ../spelling-other status"), "claude"), null);
  if (process.platform === "win32") {
    const short = spawnSync("cmd.exe", ["/d", "/c", `for %I in ("${wt}") do @echo %~sI`], { encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true }).stdout.trim();
    if (short && short.toLowerCase() !== wt.toLowerCase()) assert.match(gate(cwdElsewhere(`cd ${short.replaceAll("\\", "/")} && git status`), "claude"), /DOCS #700/, "the 8.3 spelling names the same worktree");
  }
}

{
  const records = fs.mkdtempSync(path.join(tmp, "impower-title-orch-"));
  const record = path.join(records, "run.json");
  const title = "ORCH #1775: resumable feature orchestration";
  const init = `node .agents/skills/orchestrate-issues/issue-run.mjs init --record "${record}" --checkout C:/work/impower --repo acme/widgets --issue 1775 --coordinator local_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d --harness claude --coordinator-mode bypassPermissions --slug resumable-feature-orchestration`;
  const at = (session, command, cwd = repo) => ({ ...shell(session, command), cwd });
  assert.equal(afterTool(at("orch", init), "claude"), null, "an init that wrote no record records nothing");
  assert.equal(gate(at("orch", "git status"), "claude"), null);
  fs.writeFileSync(record, JSON.stringify({ version: 2, revision: 1, issue: 1775, title, coordinator: { session: "local_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" } }));
  assert.equal(afterTool(at("orch", `node .agents/skills/orchestrate-issues/issue-run.mjs plan --record "${record}" --snapshot s.json`), "claude"), null, "only the command that writes the record names the title");
  const told = afterTool(at("orch", init), "claude");
  assert.match(told, new RegExp(title));
  assert.match(told, /set_session_title/);
  for (const [command, cwd] of [["git status", repo], ["Get-ChildItem", tmp], [`node .agents/skills/orchestrate-issues/issue-run.mjs plan --record "${record}"`, repo]]) {
    assert.match(gate(at("orch", command, cwd), "claude"), new RegExp(title), `${command} in ${cwd} waits for the rename`);
  }
  assert.equal(gate(at("not-orch", "git status"), "claude"), null, "another session is unaffected");
  assert.match(afterTool(rename("orch", "ORCH #1775: something else"), "claude"), new RegExp(title));
  assert.equal(afterTool(rename("orch", title), "claude"), null);
  assert.equal(gate(at("orch", "git status"), "claude"), null, "the rename clears the gate");
  assert.equal(afterTool(at("orch", init), "claude"), null, "a resumed coordinator on the titled session is not asked again");
  assert.equal(gate(at("orch", "git status", tmp), "claude"), null);
  assert.equal(afterTool(rename("orch", "Something unrelated"), "claude"), null);
  assert.match(afterTool(at("orch", init), "claude"), new RegExp(title), "a session no longer carrying the title is asked again");
  assert.match(gate(at("orch", "git status"), "claude"), new RegExp(title));
  assert.equal(afterTool(rename("orch", title), "claude"), null);
  assert.equal(gate(at("orch", "git status"), "claude"), null);
  afterTool(rename("orch", "Another session's name", undefined, "local_other"), "claude");
  assert.equal(afterTool(at("orch", init), "claude"), null);
  const resume = `node .agents/skills/orchestrate-issues/checkpoint.mjs resume --record ${record.replaceAll("\\", "/")} --checkout C:/work/impower --repo acme/widgets --issue 1775`;
  const codexTold = afterTool(at("orch-next", resume), "codex");
  assert.match(codexTold, new RegExp(title));
  const orchAck = codexTold.match(/`(node [^`]+ confirm [^`]+)`/)?.[1];
  assert.ok(orchAck, codexTold);
  assert.ok(gate(at("orch-next", "git status"), "codex"));
  assert.equal(gate(at("orch-next", orchAck), "codex"), null, "the acknowledgement itself is let through");
  const acked = spawnSync(process.execPath, [path.join(root, ".agents/hooks/session-title.mjs"), ...orchAck.split(" ").slice(2)], { encoding: "utf8", env: process.env, windowsHide: true });
  assert.equal(acked.status, 0, acked.stderr);
  assert.equal(gate(at("orch-next", "git status"), "codex"), null);
  assert.equal(afterTool(at("orch-next", resume), "codex"), null, "an acknowledged title is not asked again");
  fs.writeFileSync(record, JSON.stringify({ version: 2, revision: 1, issue: 1775, coordinator: { session: "x" } }));
  assert.equal(afterTool(at("orch-plain", init), "claude"), null);
  fs.rmSync(records, { recursive: true, force: true });
}

const bash = process.platform === "win32" ? testShell() : "bash";
const settings = JSON.parse(fs.readFileSync(path.join(root, ".claude/settings.json"), "utf8"));
const run = (command, payload) => spawnSync(bash, ["-c", command], { cwd: path.join(root, "scripts"), input: typeof payload === "string" ? payload : JSON.stringify(payload), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: "utf8", windowsHide: true });
const claudePre = settings.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.includes("session-title-hook")));
const claudePost = settings.hooks.PostToolUse;
assert.ok(new RegExp(`^(?:${claudePre.matcher})$`).test("Bash") && new RegExp(`^(?:${claudePre.matcher})$`).test("PowerShell"));
const postShell = claudePost.find((g) => new RegExp(`^(?:${g.matcher})$`).test("Bash"));
const postRename = claudePost.find((g) => new RegExp(`^(?:${g.matcher})$`).test("mcp__ccd_session_mgmt__set_session_title"));
assert.ok(postShell && postRename, "Claude PostToolUse covers shell commands and the rename tool");
let out = run(postShell.hooks[0].command, { ...shell("f", create), hook_event_name: "PostToolUse" });
assert.equal(out.status, 0, out.stderr);
assert.match(JSON.parse(out.stdout).hookSpecificOutput.additionalContext, /FIX #302/);
out = run(claudePre.hooks[0].command, inWt("f", "git status"));
assert.equal(out.status, 0, out.stderr);
assert.equal(JSON.parse(out.stdout).hookSpecificOutput.permissionDecision, "deny");
out = run(postRename.hooks[0].command, rename("f", "FIX #302: filterimage layers"));
assert.equal(out.status, 0, out.stderr);
out = run(claudePre.hooks[0].command, inWt("f", "git status"));
assert.equal(out.status, 0, out.stderr);
assert.equal(out.stdout.trim(), "");
assert.equal(run(claudePre.hooks[0].command, "{broken").status, 2, "a broken gate blocks");
{
  const records = fs.mkdtempSync(path.join(tmp, "impower-title-native-"));
  const record = path.join(records, "run.json");
  fs.writeFileSync(record, JSON.stringify({ version: 2, revision: 1, issue: 1814, title: "ORCH #1814: coordinator contact", coordinator: { session: "local_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" } }));
  const init = { ...shell("native-orch", `node .agents/skills/orchestrate-issues/issue-run.mjs init --record "${record}" --checkout "${repo}" --repo acme/widgets --issue 1814`), cwd: repo, hook_event_name: "PostToolUse" };
  assert.ok(!JSON.stringify(init).toLowerCase().includes("worktree"), "the event names no worktree");
  out = run(postShell.hooks[0].command, init);
  assert.equal(out.status, 0, out.stderr);
  assert.match(JSON.parse(out.stdout).hookSpecificOutput.additionalContext, /ORCH #1814: coordinator contact/);
  out = run(claudePre.hooks[0].command, { ...shell("native-orch", "git status"), cwd: repo });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).hookSpecificOutput.permissionDecision, "deny");
  out = run(postRename.hooks[0].command, rename("native-orch", "ORCH #1814: coordinator contact"));
  assert.equal(out.status, 0, out.stderr);
  out = run(claudePre.hooks[0].command, { ...shell("native-orch", "git status"), cwd: repo });
  assert.equal(out.stdout.trim(), "", "the rename clears the gate");
  fs.rmSync(records, { recursive: true, force: true });
}

const codex = JSON.parse(fs.readFileSync(path.join(root, ".codex/hooks.json"), "utf8"));
const codexPost = codex.hooks.PostToolUse[0];
assert.ok(new RegExp(codexPost.matcher).test("Bash") && new RegExp(codexPost.matcher).test("set_thread_title"));
const codexPre = codex.hooks.PreToolUse[0].hooks[0];
const native = process.platform === "win32" ? ["powershell.exe", (c) => ["-NoProfile", "-NonInteractive", "-Command", c], "commandWindows"] : ["bash", (c) => ["-c", c], "command"];
const runCodex = (hook, payload) => spawnSync(native[0], native[1](hook[native[2]]), { cwd: path.join(root, "scripts"), input: JSON.stringify(payload), encoding: "utf8", env: process.env, windowsHide: true });
out = runCodex(codexPost.hooks[0], { ...shell("h", "git worktree add -b fix/1-probe-failure Z:/none/probe no-such-ref"), hook_event_name: "PostToolUse", tool_response: "Preparing worktree (new branch 'fix/1-probe-failure')\nfatal: not a valid object name: 'no-such-ref'\n" });
assert.equal(out.status, 0, out.stderr);
assert.equal(out.stdout.trim(), "");
out = runCodex(codexPre, inWt("h", "git status"));
assert.equal(out.status, 0, out.stderr);
assert.equal(out.stdout.trim(), "", "a failed worktree command leaves the session ungated");
out = runCodex(codexPost.hooks[0], shell("g", create));
assert.equal(out.status, 0, out.stderr);
assert.match(JSON.parse(out.stdout).hookSpecificOutput.additionalContext, /set_thread_title/);
out = runCodex(codexPre, inWt("g", "git status"));
assert.equal(out.status, 0, out.stderr);
assert.equal(JSON.parse(out.stdout).hookSpecificOutput.permissionDecision, "deny");
out = runCodex(codexPost.hooks[0], rename("g", "FIX #302: filterimage layers", "set_thread_title"));
assert.equal(out.status, 0, out.stderr);
out = runCodex(codexPre, inWt("g", "git status"));
assert.equal(out.status, 0, out.stderr);
assert.equal(out.stdout.trim(), "");

{
  const agy = JSON.parse(fs.readFileSync(path.join(root, ".agents/hooks.json"), "utf8")).impower;
  const agents = path.join(root, ".agents");
  const runAgy = (hook, payload) => spawnSync(hook.command, { cwd: agents, shell: true, input: JSON.stringify(payload), encoding: "utf8", env: process.env, windowsHide: true });
  const agyPre = agy.PreToolUse[0].hooks[0], agyPost = agy.PostToolUse[0].hooks[0];
  const agyEvent = (conversationId, CommandLine, cwd = repo, hookEventName = "PreToolUse") => ({ conversationId, rootConversationId: conversationId, cwd, hookEventName, modelName: "gemini-4-neon-low", stepIdx: 3, toolCall: { id: "call_1", name: "run_command", args: { CommandLine, WaitMsBeforeAsync: 5000 } } });
  out = runAgy(agyPost, { ...agyEvent("agy-1", "git worktree add -b fix/303-agy-probe ../agy-probe origin/main", repo, "PostToolUse"), error: "", result: "Command exited with code 128." });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), "", "the post entry prints nothing");
  out = runAgy(agyPre, agyEvent("agy-1", "git status", path.join(fixture, "agy-probe")));
  assert.equal(out.stdout.trim(), "", "a failed worktree command leaves the Antigravity session ungated");
  out = runAgy(agyPost, { ...agyEvent("agy-2", create, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), "");
  out = runAgy(agyPre, agyEvent("agy-2", "git status", wt302));
  assert.equal(out.status, 0, out.stderr);
  const denied = JSON.parse(out.stdout);
  assert.equal(denied.decision, "deny");
  assert.match(denied.reason, /FIX #302: filterimage layers/);
  assert.match(denied.reason, /UpdateConversation/);
  const agyAck = denied.reason.match(/`(node [^`]+ confirm [^`]+)`/)?.[1];
  assert.ok(agyAck, denied.reason);
  assert.equal(runAgy(agyPre, agyEvent("agy-other", "git status", wt302)).stdout.trim(), "", "another conversation is not gated");
  assert.equal(runAgy(agyPre, agyEvent("agy-2", agyAck, wt302)).stdout.trim(), "", "the acknowledgement itself is let through");
  const acked = spawnSync(process.execPath, [path.join(root, ".agents/hooks/session-title.mjs"), ...agyAck.split(" ").slice(2)], { encoding: "utf8", env: process.env, windowsHide: true });
  assert.equal(acked.status, 0, acked.stderr);
  assert.equal(runAgy(agyPre, agyEvent("agy-2", "git status", wt302)).stdout.trim(), "", "the acknowledgement clears the gate");
  out = runAgy(agyPost, "{broken");
  assert.notEqual(out.status, 0, "a broken post event is reported through the exit code");

  const requests = [];
  let statusToReturn = 200;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(body) });
      res.writeHead(statusToReturn, { "Content-Type": "application/json" });
      res.end(JSON.stringify(statusToReturn === 200 ? { id: "agy-rename" } : { error: "boom" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const address = `127.0.0.1:${port}`;
  const runConfirm = (key, id, env) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, ".agents/hooks/session-title.mjs"), "confirm", key, id], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
  try {
    out = runAgy(agyPost, { ...agyEvent("agy-rename", create, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
    assert.equal(out.status, 0, out.stderr);
    const renameResult = await runConfirm(sessionKey("agy-rename"), worktreeId(wt302), { ...process.env, ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: "test-csrf", ANTIGRAVITY_CONVERSATION_ID: "agy-rename" });
    assert.equal(renameResult.status, 0, renameResult.stderr);
    assert.match(renameResult.stdout, /renamed and acknowledged/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "POST");
    assert.equal(requests[0].url, "/product.v1.ConversationService/UpdateConversation");
    assert.equal(requests[0].headers["content-type"], "application/json");
    assert.equal(requests[0].headers["connect-protocol-version"], "1");
    assert.equal(requests[0].headers["x-antigravity-csrf-token"], "test-csrf");
    assert.deepEqual(requests[0].body, { conversationId: "agy-rename", annotations: { title: "FIX #302: filterimage layers" } });
    assert.equal(runAgy(agyPre, agyEvent("agy-rename", "git status", wt302)).stdout.trim(), "", "renamed session clears the gate");

    out = runAgy(agyPost, { ...agyEvent("agy-mismatch", create, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
    assert.equal(out.status, 0, out.stderr);
    const mismatchResult = await runConfirm(sessionKey("agy-mismatch"), worktreeId(wt302), { ...process.env, ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: "test-csrf", ANTIGRAVITY_CONVERSATION_ID: "different-session" });
    assert.equal(mismatchResult.status, 0, mismatchResult.stderr);
    assert.match(mismatchResult.stdout, /acknowledged/);
    assert.doesNotMatch(mismatchResult.stdout, /renamed/);
    assert.equal(requests.length, 1, "mismatched ANTIGRAVITY_CONVERSATION_ID does not call UpdateConversation");
    assert.equal(runAgy(agyPre, agyEvent("agy-mismatch", "git status", wt302)).stdout.trim(), "", "mismatched confirm still clears the gate");

    out = runAgy(agyPost, { ...agyEvent("agy-headless", create, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
    assert.equal(out.status, 0, out.stderr);
    const headlessEnv = { ...process.env, ANTIGRAVITY_CONVERSATION_ID: "agy-headless" };
    delete headlessEnv.ANTIGRAVITY_LS_ADDRESS;
    delete headlessEnv.ANTIGRAVITY_CSRF_TOKEN;
    const headlessResult = await runConfirm(sessionKey("agy-headless"), worktreeId(wt302), headlessEnv);
    assert.equal(headlessResult.status, 0, headlessResult.stderr);
    assert.match(headlessResult.stdout, /acknowledged/);
    assert.doesNotMatch(headlessResult.stdout, /renamed/);
    assert.equal(requests.length, 1, "headless confirm does not call UpdateConversation");
    assert.equal(runAgy(agyPre, agyEvent("agy-headless", "git status", wt302)).stdout.trim(), "", "headless confirm clears the gate");

    out = runAgy(agyPost, { ...agyEvent("agy-no-csrf", create, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
    assert.equal(out.status, 0, out.stderr);
    const noCsrfEnv = { ...process.env, ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CONVERSATION_ID: "agy-no-csrf" };
    delete noCsrfEnv.ANTIGRAVITY_CSRF_TOKEN;
    const noCsrfResult = await runConfirm(sessionKey("agy-no-csrf"), worktreeId(wt302), noCsrfEnv);
    assert.equal(noCsrfResult.status, 0, noCsrfResult.stderr);
    assert.match(noCsrfResult.stdout, /acknowledged/);
    assert.doesNotMatch(noCsrfResult.stdout, /renamed/);
    assert.equal(requests.length, 1, "missing CSRF token skips UpdateConversation");

    statusToReturn = 500;
    out = runAgy(agyPost, { ...agyEvent("agy-fail", create, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
    assert.equal(out.status, 0, out.stderr);
    const failResult = await runConfirm(sessionKey("agy-fail"), worktreeId(wt302), { ...process.env, ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: "test-csrf", ANTIGRAVITY_CONVERSATION_ID: "agy-fail" });
    assert.equal(failResult.status, 0, failResult.stderr);
    assert.match(failResult.stderr, /UpdateConversation failed/);
    assert.match(failResult.stdout, /acknowledged/);
    assert.doesNotMatch(failResult.stdout, /renamed/);
    assert.equal(requests.length, 2, "HTTP 500 attempt sent UpdateConversation");
    assert.equal(runAgy(agyPre, agyEvent("agy-fail", "git status", wt302)).stdout.trim(), "", "failed UpdateConversation degrades cleanly and clears the gate");

    statusToReturn = 200;
    const agyRecords = fs.mkdtempSync(path.join(tmp, "impower-title-agy-orch-"));
    const agyRecord = path.join(agyRecords, "run.json");
    const agyOrchTitle = "ORCH #3720: antigravity rename";
    fs.writeFileSync(agyRecord, JSON.stringify({ version: 2, revision: 1, issue: 3720, title: agyOrchTitle, coordinator: { session: "agy-orch" } }));
    const agyInit = `node .agents/skills/orchestrate-issues/issue-run.mjs init --record "${agyRecord}" --checkout "${repo}" --repo acme/widgets --issue 3720`;
    out = runAgy(agyPost, { ...agyEvent("agy-orch", agyInit, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
    assert.equal(out.status, 0, out.stderr);
    out = runAgy(agyPre, agyEvent("agy-orch", "git status", repo));
    const orchDenied = JSON.parse(out.stdout);
    assert.equal(orchDenied.decision, "deny");
    assert.match(orchDenied.reason, /ORCH #3720: antigravity rename/);
    assert.match(orchDenied.reason, /UpdateConversation/);
    const orchConfirmArgs = orchDenied.reason.match(/`node "[^"]+" confirm ([0-9a-f]{64}) ([0-9a-f]{16})`/)?.slice(1);
    assert.ok(orchConfirmArgs, orchDenied.reason);
    const orchResult = await runConfirm(orchConfirmArgs[0], orchConfirmArgs[1], { ...process.env, ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: "test-csrf", ANTIGRAVITY_CONVERSATION_ID: "agy-orch" });
    assert.equal(orchResult.status, 0, orchResult.stderr);
    assert.match(orchResult.stdout, /renamed and acknowledged/);
    assert.equal(requests.length, 3);
    assert.deepEqual(requests[2].body, { conversationId: "agy-orch", annotations: { title: agyOrchTitle } });
    assert.equal(runAgy(agyPre, agyEvent("agy-orch", "git status", repo)).stdout.trim(), "", "ORCH confirm clears the gate");
    fs.rmSync(agyRecords, { recursive: true, force: true });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  out = runAgy(agyPost, { ...agyEvent("agy-neterr", create, repo, "PostToolUse"), error: "", result: "Command exited with code 0." });
  assert.equal(out.status, 0, out.stderr);
  const netErrResult = await runConfirm(sessionKey("agy-neterr"), worktreeId(wt302), { ...process.env, ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: "test-csrf", ANTIGRAVITY_CONVERSATION_ID: "agy-neterr" });
  assert.equal(netErrResult.status, 0, netErrResult.stderr);
  assert.match(netErrResult.stderr, /UpdateConversation failed/);
  assert.match(netErrResult.stdout, /acknowledged/);
  assert.doesNotMatch(netErrResult.stdout, /renamed/);
  assert.equal(runAgy(agyPre, agyEvent("agy-neterr", "git status", wt302)).stdout.trim(), "", "network error degrades cleanly and clears the gate");
}

fs.rmSync(stateDir, { recursive: true });
fs.rmSync(fixture, { recursive: true, force: true });
console.log("PASS: session title derivation, per-session gate, rename confirmation, acknowledgement fallback and native hook wiring");
