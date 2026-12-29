import "../../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { cleanRemoteBranches, liveDeps } from "../../../skills/clean-worktrees/clean-worktrees.mjs";

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "remote-branches-")));
console.log(`scratch: ${tmp}`);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  const remote = path.join(tmp, "remote.git"), main = path.join(tmp, "impower");
  git(tmp, "init", "-q", "--bare", "-b", "main", remote);
  git(tmp, "clone", "-q", remote, main);
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.invalid"]]) git(main, "config", k, v);
  git(main, "checkout", "-q", "-B", "main");
  git(main, "commit", "-q", "--allow-empty", "-m", "base");
  git(main, "push", "-q", "origin", "main");
  git(main, "remote", "set-head", "origin", "main");
  const tips = {};
  const branch = (name, onMain) => {
    git(main, "checkout", "-q", "-b", name, "main");
    git(main, "commit", "-q", "--allow-empty", "-m", name);
    tips[name] = git(main, "rev-parse", "HEAD");
    git(main, "push", "-q", "origin", name);
    git(main, "checkout", "-q", "main");
    if (onMain) git(main, "merge", "-q", "--no-ff", "-m", `merge ${name}`, name);
    git(main, "branch", "-D", name);
  };
  for (const [name, onMain] of [["feat/1-merged", true], ["feat/2-squashed", false], ["feat/3-unmerged", false], ["feat/4-no-pull", true], ["feat/5-open", true], ["feat/6-stacked-on", true], ["feat/7-moved-on", false], ["feat/8-raced", true], ["feat/9-reused", true], ["feat/10-stacked", false], ["deploy/live", true]]) branch(name, onMain);
  git(main, "push", "-q", "origin", "main");
  git(main, "fetch", "-q", "--prune", "origin");

  const merged = (number, name, head = tips[name]) => ({ number, state: "MERGED", head, base: "main" });
  const pulls = {
    "feat/1-merged": [merged(1, "feat/1-merged")], "feat/2-squashed": [merged(2, "feat/2-squashed")], "feat/5-open": [merged(5, "feat/5-open"), { number: 50, state: "OPEN", head: tips["feat/5-open"] }],
    "feat/6-stacked-on": [merged(6, "feat/6-stacked-on")], "feat/7-moved-on": [merged(7, "feat/7-moved-on", tips["feat/1-merged"])], "feat/8-raced": [merged(8, "feat/8-raced")], "feat/9-reused": [merged(9, "feat/9-reused")], "feat/10-stacked": [{ ...merged(11, "feat/10-stacked"), base: "feat/3-unmerged" }], "deploy/live": [merged(10, "deploy/live")],
  };
  const gh = { fail: null, late: null, calls: [] };
  const answer = (args) => {
    const text = args.join(" ");
    gh.calls.push(text);
    if (gh.fail && text.includes(gh.fail)) return { status: 1, out: "", err: "HTTP 502" };
    const ok = (rows) => ({ status: 0, out: rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n"), err: "" });
    if (args[1] === "graphql") return ok(Object.entries(tips).map(([name, tip]) => ({ name, tip, protected: name === "deploy/live", pulls: pulls[name] ?? [] })));
    if (text.includes("state=closed")) { const name = decodeURIComponent(/head=[^&\s]+/.exec(text)[0]).split(":")[1]; return ok(pulls[name].filter((p) => p.state === "MERGED").map((p) => [p.number, p.head, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"].join("\t"))); }
    if (args.includes("--paginate")) return ok([{ number: 60, head: "feat/61-top", headRepo: "acme/widgets", base: "feat/6-stacked-on" }, { number: 70, head: "feat/1-merged", headRepo: "someone/fork", base: "main" }]);
    return ok(gh.late && decodeURIComponent(text).includes(gh.late) ? ["90"] : []);
  };
  const lines = [], logged = [];
  const deps = { ...liveDeps, log: (...a) => lines.push(a.join(" ")), exec: (cmd, args, cwd, t) => (cmd === "gh" ? answer(args) : liveDeps.exec(cmd, args, cwd, t)), execAsync: async (cmd, args, cwd, t) => (cmd === "gh" ? answer(args) : liveDeps.exec(cmd, args, cwd, t)) };
  const clean = async (apply) => { lines.length = 0; return cleanRemoteBranches({ mainRoot: main, defaultBranches: new Set(["main"]), github: { owner: "acme", name: "widgets" } }, deps, apply, (o) => logged.push(o)); };
  const remotes = () => git(main, "ls-remote", "--heads", "origin").split(/\r?\n/).map((l) => l.split("refs/heads/")[1]).sort();
  const all = remotes();
  const decisions = (r) => Object.fromEntries(r.rows.map((x) => [x.branch, x.decision]));
  const reason = (r, name) => r.rows.find((x) => x.branch === name).reason;

  for (const fail of ["graphql", "--paginate repos"]) {
    gh.fail = fail;
    const blind = await clean(true);
    assert.deepEqual([blind.rows, remotes()], [[], all], `nothing is judged when ${fail} fails`);
    assert.match(lines.join("\n"), /remote branches were not judged: .*HTTP 502/);
  }
  gh.fail = null;

  const dry = await clean(false);
  const expected = { "deploy/live": "keep", "feat/10-stacked": "keep", "feat/1-merged": "remove", "feat/2-squashed": "remove", "feat/3-unmerged": "keep", "feat/4-no-pull": "keep", "feat/5-open": "keep", "feat/6-stacked-on": "keep", "feat/7-moved-on": "keep", "feat/8-raced": "remove", "feat/9-reused": "remove" };
  assert.deepEqual(decisions(dry), expected);
  assert.deepEqual([remotes(), logged], [all, []], "the dry run deletes and records nothing");
  assert.match(reason(dry, "feat/1-merged"), /head of merged pull request #1, and every commit on it is on origin\/main/);
  assert.match(reason(dry, "feat/2-squashed"), /head of merged pull request #2, squashed or rebased/);
  assert.match(reason(dry, "feat/3-unmerged"), /1 commit not on origin\/main that no pull request merged into it carried; the remote holds it/);
  assert.match(reason(dry, "feat/7-moved-on"), /1 commit not on origin\/main that no pull request merged into it carried; the remote holds it/);
  assert.match(reason(dry, "feat/4-no-pull"), /no pull request merged into it came from this tip, which the approval to delete merged branches does not cover/);
  assert.match(reason(dry, "feat/5-open"), /open pull request #50 uses it/);
  assert.match(reason(dry, "feat/6-stacked-on"), /open pull request #60 uses it/);
  assert.match(reason(dry, "deploy/live"), /a branch protection rule or ruleset covers it/);
  for (const row of dry.rows) assert.ok(lines.some((l) => l.startsWith(row.decision) && l.includes(row.branch) && l.includes(row.reason)), `${row.branch} has a printed row`);

  const other = path.join(tmp, "other");
  git(tmp, "clone", "-q", remote, other);
  git(other, "push", "-q", "origin", `${tips["feat/3-unmerged"]}:refs/heads/feat/8-raced`, "--force");
  gh.late = "feat/9-reused";
  const applied = await clean(true);
  assert.deepEqual(decisions(applied), { "deploy/live": "kept", "feat/10-stacked": "kept", "feat/1-merged": "removed", "feat/2-squashed": "removed", "feat/3-unmerged": "kept", "feat/4-no-pull": "kept", "feat/5-open": "kept", "feat/6-stacked-on": "kept", "feat/7-moved-on": "kept", "feat/8-raced": "failed", "feat/9-reused": "kept" });
  assert.equal(applied.failed, 1);
  assert.match(reason(applied, "feat/9-reused"), /changed since it was classified: open pull request #90 uses it/);
  assert.deepEqual(remotes(), all.filter((b) => !["feat/1-merged", "feat/2-squashed"].includes(b)));
  assert.equal(git(main, "ls-remote", "origin", "refs/heads/feat/8-raced").split("\t")[0], tips["feat/3-unmerged"], "work pushed after the listing survives");
  assert.ok(logged.some((o) => o.decision === "removed" && o.remoteBranch === "feat/1-merged" && o.tip === tips["feat/1-merged"]), "the log keeps the tip a deleted branch had");
  const asked = gh.calls.filter((text) => text.includes("/pulls?"));
  assert.ok(asked.length > 3 && asked.every((text) => text.includes("repos/acme/widgets/pulls?")), "every pull request is read from origin's own repository, whatever gh takes as its default");
  console.log("PASS: remote branches are listed with a reason and only a merged pull request's unused head is deleted");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
