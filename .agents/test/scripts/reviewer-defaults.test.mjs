import "./fixtures/own-temp.mjs";
import "./fixtures/ready-pull.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runHandoff as actualRunHandoff, checkCrossVendor } from "../../scripts/agent-handoff.mjs";
import { readReviewerDefaults, resolveReviewer, applyResolvedReviewer, validateReviewerDefaults, usageLimitWindowMs, modelId, familyOf, canonicalPlanModels, readUsageLimits, writerEfforts } from "../../scripts/reviewer-defaults.mjs";
import { readRepos } from "../../repos.mjs";

const reposDir = fs.mkdtempSync(path.join(os.tmpdir(), "impower-repos-off-"));
fs.writeFileSync(path.join(reposDir, "repos.json"), JSON.stringify({ ...readRepos(), cutover: false }));
const OFF = readRepos(path.join(reposDir, "repos.json"));
fs.rmSync(reposDir, { recursive: true, force: true });
const runHandoff = (file, options) => actualRunHandoff(file, { repos: OFF, ...options });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const defaults = readReviewerDefaults(root);
const { table } = defaults;
const registry = JSON.parse(fs.readFileSync(path.join(root, ".claude", "reviewer-models.json"), "utf8"));
const windows = { platform: "win32" };
const limit = (vendor) => ({ vendor, usageLimitJournal: `/fixture/${vendor}.jsonl`, usageLimitRoute: `${vendor}-route`, usageLimitReason: "You've hit your usage limit", usageLimitTime: new Date().toISOString() });
const pick = (writer, writerEffort, blocked = [], setting = windows) => { const { reviewer, reviewerEffort } = resolveReviewer({ writer, writerEffort }, root, { usageLimits: blocked.map(limit), setting }); return `${reviewer}/${reviewerEffort}`; };
const order = { claude: ["gemini", "codex"], gemini: ["claude", "codex"], codex: ["claude", "gemini"] };

const expected = {
  fable: ["low medium high xhigh max", "gemini-4-carbon low medium high high high", "gpt-6.2-astra low medium high xhigh max", "claude-opus-5-6 low medium high xhigh max"],
  opus: ["low medium high xhigh max", "gemini-4-neon low medium high xhigh xhigh", "gpt-6.2-sol low medium high xhigh max", "claude-sonnet-5-5 low medium high xhigh max"],
  sonnet: ["low medium high xhigh max", "gemini-4-hydrogen low medium high xhigh xhigh", "gpt-6.1-terra low medium high xhigh max", "claude-opus-5-6 low medium high xhigh max"],
  carbon: ["low medium high", "claude-fable-5-2 low medium high", "gpt-6.2-astra low medium high", "gemini-4-neon low medium high"],
  neon: ["low medium high xhigh", "claude-opus-5-6 low medium high xhigh", "gpt-6.2-sol low medium high xhigh", "gemini-4-hydrogen low medium high xhigh"],
  hydrogen: ["low medium high xhigh", "claude-sonnet-5-5 low medium high xhigh", "gpt-6.1-terra low medium high xhigh", "gemini-4-neon low medium high xhigh"],
  astra: ["low medium high xhigh max ultra", "claude-fable-5-2 low medium high xhigh max max", "gemini-4-carbon low medium high high high high", "gpt-6.2-sol low medium high xhigh max max"],
  sol: ["low medium high xhigh max ultra", "claude-opus-5-6 low medium high xhigh max max", "gemini-4-neon low medium high xhigh xhigh xhigh", "gpt-6.1-terra low medium high xhigh max max"],
  terra: ["low medium high xhigh max ultra", "claude-sonnet-5-5 low medium high xhigh max max", "gemini-4-hydrogen low medium high xhigh xhigh xhigh", "gpt-6.2-sol low medium high xhigh max max"],
};
assert.deepEqual(Object.keys(expected).sort(), Object.keys(table.families).sort(), "every family has expected routes");
let checked = 0;
for (const [name, [writerEfforts, ...columns]] of Object.entries(expected)) {
  const family = table.families[name];
  const [first, second] = order[family.vendor];
  const efforts = writerEfforts.split(" ");
  assert.deepEqual(family.writerEfforts, efforts, `${name} writer efforts`);
  for (const writer of [name, ...family.ids]) {
    efforts.forEach((writerEffort, at) => {
      columns.forEach((column, index) => {
        const [id, ...reviewerEfforts] = column.split(" ");
        const blocked = [[], [first], [first, second]][index];
        assert.equal(pick(writer, writerEffort, blocked), `${id}/${reviewerEfforts[at]}`, `${writer} at ${writerEffort}, ${["first vendor", "second vendor", "same-vendor neighbour"][index]}`);
        checked++;
      });
    });
  }
}
console.log(`PASS: ${checked} resolutions: every family in every tier, by family name and by each of its ids, at every effort it writes at, for the first vendor, the second vendor and the same-vendor neighbour`);

assert.equal(pick("claude-opus-5-5", "max"), "gemini-4-neon/xhigh", "Opus at max is reviewed by Neon at xhigh");
assert.equal(pick("claude-fable-5-2", "xhigh"), "gemini-4-carbon/high", "Fable at xhigh is reviewed by Carbon at high");
assert.equal(pick("gemini-4-carbon", "high"), "claude-fable-5-2/high", "Carbon at high is reviewed by Fable at high");
assert.equal(pick("gpt-6.2-astra", "ultra"), "claude-fable-5-2/max", "a Codex writer at ultra gets its Claude reviewer at max");
assert.equal(pick("claude-opus-4-8", "medium"), "gemini-4-neon/medium", "an older id resolves through its family to the mapped family's latest id");
assert.equal(pick("gpt-5.6-sol", "high"), "claude-opus-5-6/high", "an older Codex id resolves through its family");
assert.equal(pick("claude-opus-5-5[1m]", "medium"), "gemini-4-neon/medium", "a context-window suffix does not change the writer's family");
const writerDefaults = JSON.parse(fs.readFileSync(path.join(root, ".claude", "writer-defaults.json"), "utf8"));
assert.equal(writerDefaults.orchestrators.claude.model, "claude-opus-5-6", "a Claude orchestrator's default writer is Opus 5.6");
const orchestratorVendor = { claude: "claude", codex: "codex", antigravity: "gemini" };
for (const [harness, { model }] of Object.entries(writerDefaults.orchestrators)) {
  const family = familyOf(defaults, model);
  assert.equal(family?.ids[0], model, `the ${harness} orchestrator's default writer ${model} is its family's latest id in the reviewer table`);
  assert.equal(family.vendor, orchestratorVendor[harness], `the ${harness} orchestrator's default writer ${model} belongs to its own vendor`);
}
for (const [effort, field] of [["low", "Low"], ["medium", "Medium"], ["high", "High"]]) {
  assert.equal(pick("claude-opus-5-6", effort), `gemini-4-neon/${effort}`, `ticket Effort ${field} runs the default writer at ${effort} with Neon at ${effort}`);
  assert.equal(pick("gemini-4-neon", effort), `claude-opus-5-6/${effort}`, `a Neon writer at ${effort} is reviewed by Opus 5.6 at ${effort}`);
}
const ceiling = resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "max" }, root, { setting: windows });
assert.deepEqual([ceiling.writerEffort, ceiling.reviewerEffort, ceiling.effortCeiling, ceiling.writerFamily, ceiling.reviewerFamily, ceiling.tier], ["max", "xhigh", "xhigh", "opus", "neon", "middle"], "the selection records both efforts and the reviewer family's ceiling");
assert.equal(resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "high" }, root, { setting: windows }).effortCeiling, undefined, "no ceiling is recorded when the efforts match");
assert.throws(() => pick("gemini-4-carbon", "xhigh"), /Supply writerEffort for gemini-4-carbon \(low, medium, high\)/);
assert.deepEqual(writerEfforts("gemini-4-carbon"), ["low", "medium", "high"], "a writer's efforts come from its family in the table, for the orchestrator and route preflight too");
assert.deepEqual(writerEfforts("gpt-6.2-sol"), ["low", "medium", "high", "xhigh", "max", "ultra"]);
assert.deepEqual(writerEfforts("gpt-7-unlisted"), ["low", "medium", "high", "xhigh", "max", "ultra"], "a model the table does not list takes its vendor's efforts");
assert.throws(() => pick("claude-opus-5-5", "ultra"), /writerEffort for claude-opus-5-5 \(low, medium, high, xhigh, max\)/);
console.log("PASS: the reviewer runs at the writer's effort within its family's ceiling, older ids and context suffixes resolve through their families, and ticket Effort sets only the writer's effort");

{
  const resolve = (blocked, setting = windows) => resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "high" }, root, { usageLimits: blocked.map(limit), setting });
  assert.throws(() => resolve(["codex"]), /records a limit on codex, which this writer's vendor order does not reach: gemini then codex/, "the second vendor is refused without evidence for the first");
  assert.throws(() => resolve(["claude"]), /limit on the writer's own vendor/);
  const second = resolve(["gemini"]);
  assert.deepEqual([second.reviewer, second.skipped.map(({ vendor, reason }) => `${vendor}:${reason}`)], ["gpt-6.2-sol", ["gemini:usage-limit"]], "evidence for the first vendor takes the second, and the selection names why");
  assert.equal(second.skipped[0].usageLimitJournal, "/fixture/gemini.jsonl");
  for (const [setting, pattern] of [[{ platform: "linux" }, /no linux route \(ImpowerGames\/impower-internal#3217\)/], [{ platform: "win32", supervised: true }, /supervised route has no Gemini reviewer \(ImpowerGames\/impower-internal#3218\)/], [{ platform: "win32", coordinatorPosts: true }, /no coordinator-posted route/]]) {
    const taken = resolve([], setting);
    assert.equal(taken.reviewer, "gpt-6.2-sol", `the second vendor is taken without evidence when the first has no route: ${JSON.stringify(setting)}`);
    assert.equal(taken.skipped[0].reason, "no-route");
    assert.match(taken.skipped[0].detail, pattern);
  }
  const neighbour = resolve(["gemini", "codex"]);
  assert.deepEqual([neighbour.reviewer, neighbour.reviewerEffort, neighbour.sameVendor], ["claude-sonnet-5-5", "high", true], "evidence for both other vendors takes the same-vendor neighbour");
  assert.throws(() => resolve(["codex"], { platform: "linux" }), /No cross-vendor reviewer for claude-opus-5-5 here: a Gemini reviewer has no linux route .*codex is blocked by a usage limit .*needs usage-limit evidence for both gemini and codex, so name the reviewer the user asked for with sameVendorAuthorization/, "on Linux the codex evidence alone does not reach the same-vendor neighbour, since Gemini has no evidence, only no route");
  assert.throws(() => resolveReviewer({ writer: "gpt-6.2-sol", writerEffort: "high" }, root, { setting: { platform: "win32", coordinatorPosts: true } }), /No cross-vendor reviewer for gpt-6.2-sol here: a coordinator-posted report runs a native Codex reviewer only, so a Claude reviewer has no route there; a Gemini reviewer has no coordinator-posted route/, "a Codex writer whose report the coordinator posts has no cross-vendor route, and says so before launch");
  assert.equal(resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "high" }, root, { setting: { platform: "win32", coordinatorPosts: true } }).reviewer, "gpt-6.2-sol", "a Claude writer whose report the coordinator posts takes Codex, the transport that mode runs");
  assert.equal(resolveReviewer({ writer: "gemini-4-neon", writerEffort: "low" }, root, { usageLimits: [limit("claude")], setting: { platform: "linux" } }).reviewer, "gpt-6.2-sol", "a Gemini writer's second vendor is Codex");
  assert.equal(resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "medium", reviewer: "gpt-6.2-astra" }, root).reviewer, "gpt-6.2-astra", "a named reviewer overrides the table");
  assert.equal(resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "medium", reviewer: "gpt-6.2-astra" }, root).resolved, false);
  for (const reviewer of ["gpt-6.2-astra", undefined]) assert.throws(() => resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "medium", reviewer, reviewerEffort: "high" }, root), (error) => /^Remove reviewerEffort/.test(error.message) && /named reviewer's effort comes from its step's own arguments/.test(error.message) && /resolved reviewer runs at the writer's effort/.test(error.message), `reviewerEffort with ${reviewer ? "a named" : "no"} reviewer is refused with the one rule for both cases`);
  assert.throws(() => resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "medium", sameVendorAuthorization: "use Sonnet" }, root), /applies only to a named reviewer of the writer's vendor/);
  assert.throws(() => resolveReviewer({ writer: "claude-opus-5-5", writerEffort: "medium", reviewer: null }, root), /Omit reviewer/);
  console.log("PASS: the second vendor is taken on evidence for the first or when the first has no route, the neighbour only on evidence for both, and a named reviewer overrides");
}

{
  assert.equal(modelId("neon", defaults), "gemini-4-neon");
  assert.equal(modelId("opus[1m]", defaults), "claude-opus-5-6[1m]");
  assert.equal(modelId("claude-opus-4-8", defaults), "claude-opus-4-8", "an id is stored as given");
  const plan = { writer: "opus", reviewer: "neon", steps: { review: { role: "review", model: "neon" }, fix: { role: "implement", model: "opus" } }, reviews: [{ model: "neon" }] };
  canonicalPlanModels(plan, root);
  assert.equal(plan.reviews[0].model, "gemini-4-neon", "a supervised plan's reviews are stored by id too");
  assert.deepEqual([plan.writer, plan.reviewer, plan.steps.review.model, plan.steps.fix.model], ["claude-opus-5-6", "gemini-4-neon", "gemini-4-neon", "claude-opus-5-6"], "family names in a plan are stored as the family's latest id");
  assert.equal(pick("sonnet", "low"), "gemini-4-hydrogen/low", "the resolver accepts a family name");
  assert.throws(() => pick("quartz", "low"), /Writer quartz is not a known model id or family; known families: fable, opus, sonnet, carbon, neon, hydrogen, astra, sol, terra/);
  assert.throws(() => pick("claude-haiku-4-5", "low"), /not a known model id or family/);
  console.log("PASS: family names resolve to their latest id in plans and in the resolver, and an unknown writer is refused with the known families");
}

{
  const models = [{ name: "reviewer-a", model: "claude-a" }];
  const base = () => ({
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    vendors: { claude: { prefix: "claude-", reviewerVendors: ["gemini", "codex"] }, gemini: { prefix: "gemini-", reviewerVendors: ["claude", "codex"] }, codex: { prefix: "gpt-", reviewerVendors: ["claude", "gemini"] } },
    families: { ca: { vendor: "claude", ids: ["claude-a"], writerEfforts: ["low"], reviewerEfforts: ["low"] }, ga: { vendor: "gemini", ids: ["gemini-a"], writerEfforts: ["low"], reviewerEfforts: ["low"] }, xa: { vendor: "codex", ids: ["gpt-a"], writerEfforts: ["low"], reviewerEfforts: ["low"] }, cb: { vendor: "claude", ids: ["claude-a2"], writerEfforts: ["low"], reviewerEfforts: ["low"] }, gb: { vendor: "gemini", ids: ["gemini-b"], writerEfforts: ["low"], reviewerEfforts: ["low"] }, xb: { vendor: "codex", ids: ["gpt-b"], writerEfforts: ["low"], reviewerEfforts: ["low"] } },
    tiers: { one: { families: { claude: "ca", gemini: "ga", codex: "xa" }, neighbour: "two" }, two: { families: { claude: "cb", gemini: "gb", codex: "xb" }, neighbour: "one" } },
  });
  const twoModels = [...models, { name: "reviewer-a2", model: "claude-a2" }];
  assert.doesNotThrow(() => validateReviewerDefaults(base(), twoModels));
  const refuses = (change, pattern, label) => { const candidate = base(); change(candidate); assert.throws(() => validateReviewerDefaults(candidate, twoModels), pattern, label); };
  refuses((t) => { delete t.tiers.one.families.gemini; }, /tier one names no gemini family/, "a tier with a missing vendor");
  refuses((t) => { t.families.ga.ids = []; }, /family ga needs at least one id/, "an empty family");
  refuses((t) => { t.families.gb.ids = ["gemini-a"]; }, /id gemini-a is listed by both ga and gb/, "a duplicate id");
  refuses((t) => { t.families.xb.ids = ["claude-b"]; }, /family xb id claude-b must carry the codex prefix gpt-/, "an id with the wrong vendor prefix");
  refuses((t) => { t.families.ca.reviewerEfforts = ["extreme"]; }, /family ca reviewerEfforts names unknown effort extreme/, "an unknown effort");
  refuses((t) => { t.vendors.codex.reviewerVendors = ["claude"]; }, /vendor codex reviewerVendors must list each other vendor once \(claude, gemini\)/, "an incomplete vendor order");
  refuses((t) => { t.vendors.gemini.reviewerVendors = ["claude", "claude"]; }, /vendor gemini reviewerVendors must list each other vendor once/, "a repeated vendor in the order");
  assert.throws(() => validateReviewerDefaults(base(), models), /Claude family cb has no reviewer definition for its latest id claude-a2/, "a Claude family with no reviewer definition");
  refuses((t) => { t.tiers.two.families.claude = "ca"; }, /family ca is in both tiers one and two/);
  refuses((t) => { t.tiers.one.families.gemini = "xa"; }, /tier one gemini family xa is not a gemini family/);
  refuses((t) => { t.tiers.one.neighbour = "one"; }, /tier one needs a neighbour, another tier/);
  refuses((t) => { t.vendors.claude.defaultWriter = "ca"; }, /vendor claude holds unknown field defaultWriter; .*\.claude\/writer-defaults\.json/);
  refuses((t) => { t.families.gc = { vendor: "gemini", ids: ["gemini-c"], writerEfforts: ["low"], reviewerEfforts: ["low"] }; }, /family gc is in no tier/);
  refuses((t) => { t.families.ca.writerEfforts = []; }, /family ca needs writerEfforts/);
  assert.ok(table.families.fable.ids.every((id) => registry.some(({ model }) => model === id) || id !== table.families.fable.ids[0]), "the Fable family's latest id has a reviewer definition");
  assert.ok(registry.some(({ name, model }) => name === "reviewer-fable-5-2" && model === "claude-fable-5-2"));
  console.log("PASS: validation refuses a tier missing a vendor, an empty family, a duplicate id, a wrong prefix, an unknown effort, an incomplete vendor order and a Claude family with no reviewer definition");
}

{
  const codexStep = { role: "review", nativeResult: "codex-jsonl", args: ["exec", "--json", "-"] };
  const sol = { reviewer: "gpt-6.2-sol", reviewerEffort: "high" };
  assert.deepEqual(applyResolvedReviewer(codexStep, sol), { ...codexStep, model: "gpt-6.2-sol", effort: "high", args: ["exec", "--model", "gpt-6.2-sol", "-c", 'model_reasoning_effort="high"', "--json", "-"] });
  for (const selecting of [["-c", 'model_reasoning_effort="low"'], ["-cmodel_reasoning_effort=low"], ["-cmodel=\"gpt-6.2-astra\""], ["-c=model_reasoning_effort=low"], ["-c", ' model_reasoning_effort="low"'], ["-c", 'MODEL="gpt-6.2-astra"'], [" --model", "gpt-6.2-astra"], ["--model=gpt-6.2-astra"], ["-mgpt-6.2-astra"], ["-c", 'model="gpt-6.2-astra"'], ["--config=model_reasoning_effort=\"low\""], ["--effort", "low"]]) {
    assert.throws(() => applyResolvedReviewer({ ...codexStep, args: ["exec", ...selecting, "-"] }, sol), /must not select its own model or effort/, selecting.join(" "));
  }
  assert.doesNotThrow(() => applyResolvedReviewer({ ...codexStep, args: ["exec", "-c", 'model_provider="openai"', "-"] }, sol), "other config overrides stay allowed");
  assert.deepEqual(applyResolvedReviewer({ role: "review", args: ["exec", "-C", "/w", "--json", "-o", "/r/final.md", "-"] }, sol).args, ["exec", "--model", "gpt-6.2-sol", "-c", 'model_reasoning_effort="high"', "-C", "/w", "--json", "-o", "/r/final.md", "-"], "the awaited Codex exec route also receives the resolved model and effort");
  const agyStep = { role: "review", nativeResult: "agy-stream-json", args: ["--output-format", "stream-json", "--dangerously-skip-permissions"] };
  const neon = { reviewer: "gemini-4-neon", reviewerEffort: "xhigh" };
  assert.deepEqual(applyResolvedReviewer(agyStep, neon), { ...agyStep, model: "gemini-4-neon", effort: "xhigh", args: ["--model", "gemini-4-neon", "--effort", "xhigh", "--output-format", "stream-json", "--dangerously-skip-permissions"] }, "a Gemini step left to the defaults receives its model and effort");
  assert.throws(() => applyResolvedReviewer({ ...agyStep, args: ["--effort", "low", ...agyStep.args] }, neon), /must not select its own model or effort/);
  assert.throws(() => applyResolvedReviewer({ ...agyStep, effort: "low" }, neon), /must not declare its own effort/);
  assert.throws(() => applyResolvedReviewer({ role: "review", effort: "low", args: ["claude", "-p"] }, { reviewer: "claude-opus-5-5", reviewerEffort: "high", agent: "reviewer-opus-5-5" }), /must not declare its own effort/, "a Claude step left to the defaults may not declare its own effort either");
  assert.throws(() => applyResolvedReviewer(codexStep, neon), /needs a Gemini review step with nativeResult "agy-stream-json"/);
  assert.throws(() => applyResolvedReviewer(agyStep, sol), /needs a Codex exec reviewer step/);
  assert.throws(() => applyResolvedReviewer(agyStep, { reviewer: "claude-opus-5-5", reviewerEffort: "high", agent: "reviewer-opus-5-5" }), /needs a Claude reviewer step/);
  assert.throws(() => applyResolvedReviewer(codexStep, { reviewer: "claude-sonnet-5-5", reviewerEffort: "high", agent: "reviewer-sonnet-5-5" }), /needs a Claude reviewer step/);
  assert.deepEqual(applyResolvedReviewer({ role: "review", args: ["child.mjs"] }, { reviewer: "claude-opus-5-5", reviewerEffort: "high", agent: "reviewer-opus-5-5" }).args, ["child.mjs", "--agent", "reviewer-opus-5-5", "--effort", "high"]);
  console.log("PASS: a step left to the defaults receives the resolved model and effort in its vendor's grammar, and a step of another vendor's shape is refused");
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-reviewer-defaults-"));
console.log(`Scratch repository: ${scratch}`);
try {
  const generatorRoot = path.join(scratch, "generator");
  fs.mkdirSync(path.join(generatorRoot, ".agents", "scripts"), { recursive: true });
  fs.mkdirSync(path.join(generatorRoot, ".claude", "agents"), { recursive: true });
  execFileSync("git", ["init", generatorRoot], { stdio: "pipe", windowsHide: true });
  for (const file of ["generate-reviewer-agents.mjs", "reviewer-defaults.mjs", "review-job-root.mjs"]) fs.copyFileSync(path.join(root, ".agents", "scripts", file), path.join(generatorRoot, ".agents", "scripts", file));
  fs.copyFileSync(path.join(root, ".claude", "reviewer-models.json"), path.join(generatorRoot, ".claude", "reviewer-models.json"));
  for (const { name } of registry) fs.copyFileSync(path.join(root, ".claude", "agents", `${name}.md`), path.join(generatorRoot, ".claude", "agents", `${name}.md`));
  const generatorCheck = (candidate) => {
    fs.writeFileSync(path.join(generatorRoot, ".claude", "reviewer-defaults.json"), JSON.stringify(candidate));
    return execFileSync(process.execPath, [path.join(generatorRoot, ".agents", "scripts", "generate-reviewer-agents.mjs"), "--check"], { encoding: "utf8", stdio: "pipe", windowsHide: true });
  };
  assert.match(generatorCheck(table), /PASS/);
  assert.throws(() => generatorCheck({ ...table, families: { ...table.families, fable: { ...table.families.fable, ids: ["claude-fable-6-0", "claude-fable-5-2"] } } }), (error) => /Claude family fable has no reviewer definition for its latest id claude-fable-6-0/.test(String(error.stderr)));
  console.log("PASS: the generator check validates the table against the reviewer definitions");

  const worktree = path.join(scratch, "repo");
  const jobs = path.join(scratch, "repo.review-jobs");
  fs.mkdirSync(jobs);
  fs.mkdirSync(path.join(worktree, ".claude", "agents"), { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: worktree, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" } });
  const fixtureTable = {
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    vendors: { claude: { prefix: "claude-", reviewerVendors: ["gemini", "codex"] }, gemini: { prefix: "gemini-", reviewerVendors: ["claude", "codex"] }, codex: { prefix: "gpt-", reviewerVendors: ["claude", "gemini"] } },
    families: {
      c1: { vendor: "claude", ids: ["claude-fixture-one"], writerEfforts: ["low", "medium", "high", "xhigh", "max"], reviewerEfforts: ["high", "low", "medium"] },
      c2: { vendor: "claude", ids: ["claude-fixture-two"], writerEfforts: ["low", "medium", "high", "xhigh", "max"], reviewerEfforts: ["low", "medium", "high", "xhigh", "max"] },
      g1: { vendor: "gemini", ids: ["gemini-fixture-one"], writerEfforts: ["low", "medium"], reviewerEfforts: ["low", "medium"] },
      g2: { vendor: "gemini", ids: ["gemini-fixture-two"], writerEfforts: ["low", "medium"], reviewerEfforts: ["low", "medium"] },
      x1: { vendor: "codex", ids: ["gpt-fixture-one"], writerEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"], reviewerEfforts: ["low", "medium", "high", "xhigh", "max"] },
      x2: { vendor: "codex", ids: ["gpt-fixture-two"], writerEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"], reviewerEfforts: ["low", "medium", "high", "xhigh", "max"] },
    },
    tiers: { one: { families: { claude: "c1", gemini: "g1", codex: "x1" }, neighbour: "two" }, two: { families: { claude: "c2", gemini: "g2", codex: "x2" }, neighbour: "one" } },
  };
  fs.writeFileSync(path.join(worktree, ".claude", "reviewer-defaults.json"), JSON.stringify(fixtureTable));
  fs.writeFileSync(path.join(worktree, ".claude", "reviewer-models.json"), JSON.stringify([{ name: "reviewer-fixture-one", model: "claude-fixture-one" }, { name: "reviewer-fixture-two", model: "claude-fixture-two" }]));
  for (const [name, model] of [["reviewer-fixture-one", "claude-fixture-one"], ["reviewer-fixture-two", "claude-fixture-two"]]) fs.writeFileSync(path.join(worktree, ".claude", "agents", `${name}.md`), `---\nname: ${name}\nmodel: ${model}\n---\n`);
  git("init");
  git("add", "-A");
  git("commit", "-m", "fixture configuration");
  const child = path.join(scratch, "child.mjs");
  fs.writeFileSync(child, `import fs from "node:fs"; let p=""; for await (const chunk of process.stdin) p+=chunk; if(p.startsWith('Reviewer route probe')){if(process.argv.includes('limited')){console.error("You've hit your usage limit. Try again at 3:15 PM.");process.exit(1);}if(process.argv.includes('unauthorized')){console.error('401 Unauthorized: Incorrect API key provided');process.exit(1);}console.log('OK');process.exit(0);} const file=/Write (.*?) with the editor tool/.exec(p)[1]; const head=/reviewed head=([a-f0-9]+)/.exec(p)[1]; fs.writeFileSync(file, JSON.stringify({head,next:null,commentIds:[],summary:"complete"}));`);
  const prompt = path.join(jobs, "prompt.txt");
  fs.writeFileSync(prompt, "test fixture");
  const file = path.join(jobs, "plan.json");
  let attempt = 0;
  const plan = (fields, step = {}) => ({ worktree, pr: 531, completedReviewRound: 0, maxSteps: 1, first: "review", journal: path.join(jobs, `journal-${++attempt}.jsonl`), ...fields, steps: { review: { role: "review", round: 1, executable: process.execPath, args: [child], prompt, next: [null], ...step } } });
  const launch = async (config) => {
    fs.writeFileSync(file, JSON.stringify(config));
    let error;
    try { await runHandoff(file, { jobRoot: jobs, slotRoot: path.join(scratch, "slots") }); } catch (caught) { error = caught; }
    const rows = fs.existsSync(config.journal) ? fs.readFileSync(config.journal, "utf8").trim().split("\n").map(JSON.parse) : [];
    return { error, launching: rows.find((row) => row.event === "launching") };
  };

  let result = await launch(plan({ writer: "gpt-fixture-one", writerEffort: "medium" }));
  assert.match(result.error.message, /posted comment IDs/, "the resolved reviewer launches before the fixture's empty report is rejected");
  assert.equal(result.launching.model, "claude-fixture-one");
  assert.equal(result.launching.reviewerEffort, "medium");
  assert.deepEqual(result.launching.reviewerResolved, { writerFamily: "x1", writerEffort: "medium", reviewerFamily: "c1", reviewerEffort: "medium", tier: "one" }, "the journal records the writer's effort and the reviewer's effort");
  assert.deepEqual(result.launching.args, [child, "--agent", "reviewer-fixture-one", "--effort", "medium"]);
  result = await launch(plan({ writer: "x1", writerEffort: "ultra" }));
  assert.match(result.error.message, /posted comment IDs/);
  assert.deepEqual(result.launching.reviewerResolved, { writerFamily: "x1", writerEffort: "ultra", reviewerFamily: "c1", reviewerEffort: "high", tier: "one", effortCeiling: "high" }, "the journal records the reviewer family's ceiling when the efforts differ");
  assert.deepEqual(result.launching.args, [child, "--agent", "reviewer-fixture-one", "--effort", "high"]);
  result = await launch(plan({ writer: "claude-fixture-two", writerEffort: "medium" }));
  assert.match(result.error.message, process.platform === "win32" ? /Resolved reviewer gemini-fixture-two needs a Gemini review step/ : /Resolved reviewer gpt-fixture-two needs a Codex exec reviewer step/, "a Claude writer's reviewer is Gemini where Gemini has a route, else Codex");
  assert.equal(result.launching, undefined);

  const blockedJournal = (name, reason, { model, time = new Date().toISOString(), usageLimit = reason }) => {
    const evidence = path.join(jobs, `${name}.jsonl`);
    fs.writeFileSync(evidence, [{ event: "launching", role: "review", model }, { event: "blocked", reason, ...(usageLimit === null ? {} : { usageLimit }), time }].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
    return evidence;
  };
  const limitReason = "Reviewer route unavailable before slot reservation: You've hit your usage limit; wait for the limit to reset";
  const geminiLimited = blockedJournal("blocked-gemini", limitReason, { model: "gemini-fixture-two" });
  const codexLimited = blockedJournal("blocked-codex", limitReason, { model: "gpt-fixture-two" });
  const claudeLimited = blockedJournal("blocked-claude", limitReason, { model: "claude-fixture-one" });
  result = await launch(plan({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: [geminiLimited, codexLimited] }));
  assert.match(result.error.message, /posted comment IDs/, "with both other vendors limited the same-vendor neighbour launches");
  assert.equal(result.launching.model, "claude-fixture-one");
  assert.deepEqual(result.launching.reviewerResolved.skipped.map(({ vendor, reason, usageLimitJournal }) => [vendor, reason, usageLimitJournal]), [["gemini", "usage-limit", geminiLimited], ["codex", "usage-limit", codexLimited]], "the journal names each skipped vendor and its evidence");
  assert.equal(result.launching.reviewerResolved.sameVendor, true);
  const refused = async (fields, pattern, message, step) => {
    const config = plan(fields, step);
    const outcome = await launch(config);
    assert.match(outcome.error?.message ?? "", pattern, message);
    assert.equal(fs.existsSync(config.journal), false, `refused before the journal opens: ${message}`);
  };
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: blockedJournal("blocked-credential", "401 Unauthorized: Incorrect API key provided", { model: "gemini-fixture-two", usageLimit: null }) }, /does not end blocked by a usage limit the provider reported \(401 Unauthorized/, "a rejected credential is not a usage limit");
  const answered = `Reviewer route gemini-fixture-two unavailable before slot reservation: exited 0 without answering OK: ${JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "I can explain the rate limit" } })}; repair the route or wait for it to recover`;
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: blockedJournal("blocked-response", answered, { model: "gemini-fixture-two", usageLimit: null }) }, /does not end blocked by a usage limit the provider reported/, "limit wording in a blocked reason is not evidence without the provider-reported usageLimit field");
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: blockedJournal("blocked-stale", limitReason, { model: "gemini-fixture-two", time: new Date(Date.now() - usageLimitWindowMs - 60000).toISOString() }) }, /more than 6 hours ago/, "a stale usage limit is retried, not assumed");
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: claudeLimited }, /records no cross-vendor reviewer launch/, "a limit on the writer's own vendor is not evidence");
  const adjudicatorLimited = path.join(jobs, "blocked-adjudicator.jsonl");
  fs.writeFileSync(adjudicatorLimited, [{ event: "launching", index: 0, role: "review", model: "gemini-fixture-two" }, { event: "completed", index: 0 }, { event: "launching", index: 1, role: "adjudicate", model: "claude-fixture-two" }, { event: "blocked", reason: limitReason, usageLimit: limitReason, time: new Date().toISOString() }].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: adjudicatorLimited }, /records no cross-vendor reviewer launch as the step it ends on \(adjudicate claude-fixture-two\)/, "a limit on a later step of the writer's vendor is not evidence against the reviewer that completed before it");
  const recordedLimited = path.join(jobs, "blocked-recorded.jsonl");
  fs.writeFileSync(recordedLimited, [{ event: "launching", index: 0, role: "review", model: "gemini-fixture-two" }, { event: "exited", index: 0, code: 1 }, { event: "blocked", reason: `Role review failed; route unavailable: ${limitReason}; inspect output.log`, usageLimit: limitReason, time: new Date().toISOString() }, { event: "completed", index: 0, postedBy: "reviewer" }, { event: "report-posted", index: 0 }, { event: "finished" }].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: recordedLimited }, /counts launch 0's review as completed, so its usage limit did not stop that reviewer/, "a limit on a launch whose report record-report later counted is not evidence");
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: path.join(jobs, "absent.jsonl") }, /is unreadable/, "a missing journal is refused");
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: path.join(os.tmpdir(), "outside.jsonl") }, /Review job paths must lie under/, "evidence outside the job root is refused");
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: [geminiLimited, blockedJournal("blocked-gemini-again", limitReason, { model: "gemini-fixture-one" })] }, /two journals for gemini/, "one journal per vendor");
  if (process.platform === "win32") await refused({ writer: "claude-fixture-two", writerEffort: "medium", usageLimitJournal: codexLimited }, /records a limit on codex, which this writer's vendor order does not reach: gemini then codex/, "evidence for the second vendor alone is refused");

  const sameVendorStep = { model: "claude-fixture-one", args: [child, "--model", "claude-fixture-one"] };
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", reviewer: "claude-fixture-one" }, /shares the writer's vendor.*launch the cross-vendor default first/, "a named same-vendor reviewer is refused without evidence", sameVendorStep);
  await refused({ writer: "claude-fixture-two", writerEffort: "medium", reviewer: "claude-fixture-one", usageLimitJournal: geminiLimited }, /no usage-limit evidence for codex/, "a named same-vendor reviewer needs evidence for both other vendors", sameVendorStep);
  result = await launch(plan({ writer: "claude-fixture-two[1m]", writerEffort: "medium", reviewer: "claude-fixture-one", usageLimitJournal: [geminiLimited, codexLimited] }, sameVendorStep));
  assert.match(result.error.message, /posted comment IDs/, "a named same-vendor reviewer launches with evidence for both other vendors");
  assert.deepEqual(result.launching.sameVendor.usageLimits.map(({ vendor }) => vendor), ["gemini", "codex"]);
  const userRequest = "Use the same-vendor reviewer for this PR.";
  result = await launch(plan({ writer: "claude-fixture-two", writerEffort: "medium", reviewer: "claude-fixture-one", sameVendorAuthorization: userRequest }, sameVendorStep));
  assert.match(result.error.message, /posted comment IDs/, "the user's named same-vendor reviewer launches without a journal");
  assert.deepEqual(result.launching.sameVendor, { sameVendorAuthorization: userRequest });
  result = await launch(plan({ writer: "claude-fixture-two", writerEffort: "medium", reviewer: "gpt-fixture-one" }, { model: "gpt-fixture-one", args: [child, "--model", "gpt-fixture-one"] }));
  assert.match(result.error.message, /posted comment IDs/, "a named cross-vendor reviewer of the second vendor overrides the vendor order");
  assert.equal(result.launching.reviewerResolved, undefined);
  assert.deepEqual(result.launching.args, [child, "--model", "gpt-fixture-one"]);
  for (const [fields, pattern] of [
    [{ writer: "claude-fixture-two", reviewer: "claude-fixture-one", sameVendorAuthorization: "  " }, /must carry the user's request/],
    [{ writer: "claude-fixture-two", reviewer: "claude-fixture-one", sameVendorAuthorization: userRequest, usageLimitJournal: geminiLimited }, /not both/],
    [{ writer: "gpt-fixture-one", reviewer: "claude-fixture-one", sameVendorAuthorization: userRequest }, /apply only to a reviewer of the writer's vendor/],
  ]) await refused({ writerEffort: "medium", ...fields }, pattern, String(pattern), sameVendorStep);
  for (const reason of ["You've hit your weekly limit - resets Sep 28", "Role review failed; route unavailable: HTTP 429 from the API; inspect process.log", "429 Too Many Requests", "rate limit reached", "quota exceeded"]) {
    assert.equal(readUsageLimits({ writer: "claude-w", usageLimitJournal: blockedJournal("blocked-wording", reason, { model: "gpt-r" }) }, jobs)[0].vendor, "codex", `a usage limit is recognised: ${reason}`);
  }
  assert.equal(checkCrossVendor({ writer: "writer-test", reviewer: "reviewer-test" }, scratch), undefined, "routes of neither known vendor are not judged");
  assert.throws(() => checkCrossVendor({ writer: "claude-fixture-two", reviewer: "claude-fixture-one", usageLimitJournal: codexLimited }, jobs, Date.now(), { platform: "linux" }), /no usage-limit evidence for gemini \(a Gemini reviewer has no linux route .*so no evidence can exist for it here\)/, "on Linux a named same-vendor reviewer still needs evidence for Gemini, which has no route there, or the user's request");
  assert.throws(() => checkCrossVendor({ writer: "gpt-fixture-one", reviewer: "gpt-fixture-two" }, jobs, Date.now(), { platform: "win32", coordinatorPosts: true }), /launch the cross-vendor default first/, "both other vendors lacking a route is not evidence for a same-vendor reviewer");
  console.log("PASS: usage-limit journals move the resolved reviewer along the vendor order and gate a named same-vendor reviewer on evidence for both other vendors or the user's request");

  const probeBlocked = async (mode) => {
    const config = plan({ writer: "gpt-fixture-one", writerEffort: "medium" }, { args: [child, mode] });
    const blocked = await launch(config);
    assert.match(blocked.error.message, /Reviewer route claude-fixture-one unavailable before slot reservation/);
    return [config.journal, blocked.error.message];
  };
  const printed = (config) => { fs.writeFileSync(file, JSON.stringify(config)); return JSON.parse(execFileSync(process.execPath, [path.join(root, ".agents", "scripts", "reviewer-defaults.mjs"), file], { encoding: "utf8", windowsHide: true })); };
  const [limitJournal, limitMessage] = await probeBlocked("limited");
  assert.match(limitMessage, /hit your usage limit.*add this plan's journal to usageLimitJournal/);
  const nextPlan = plan({ writer: "gpt-fixture-one", writerEffort: "medium", usageLimitJournal: limitJournal });
  if (process.platform === "win32") {
    const next = printed(nextPlan);
    assert.equal(next.reviewer, "gemini-fixture-one", "the launcher's usage-limit journal moves the reviewer to the next vendor");
    assert.equal(next.skipped[0].usageLimitRoute, "claude-fixture-one");
  } else assert.throws(() => printed(nextPlan), (error) => /No cross-vendor reviewer for gpt-fixture-one here: claude is blocked by a usage limit .*a Gemini reviewer has no linux route/.test(String(error.stderr)), "where the next vendor has no route, the launcher's usage-limit journal is refused rather than taken to the same-vendor neighbour");
  const [credentialJournal, credentialMessage] = await probeBlocked("unauthorized");
  assert.match(credentialMessage, /401 Unauthorized.*does not permit another reviewer vendor/);
  await refused({ writer: "gpt-fixture-one", writerEffort: "medium", usageLimitJournal: credentialJournal }, /does not end blocked by a usage limit/, "the launcher's credential refusal does not move the reviewer");
  assert.deepEqual(printed(plan({ writer: "x1", writerEffort: "medium" })), { reviewer: "claude-fixture-one", reviewerEffort: "medium", agent: "reviewer-fixture-one", writerFamily: "x1", writerEffort: "medium", reviewerFamily: "c1", tier: "one" }, "the selection is printed before launch");

  for (const [fields, step, pattern] of [
    [{ writer: "gpt-fixture-one" }, {}, /writerEffort/],
    [{ writer: "gpt-fixture-one", reviewer: "explicit-reviewer" }, { model: "explicit-reviewer", args: [child, "--model", "explicit-reviewer"] }, /writerEffort/],
    [{ writer: "gpt-unlisted-writer", writerEffort: "low" }, {}, /not a known model id or family; known families: c1, c2, g1, g2, x1, x2/],
    [{ writer: "gpt-fixture-one", writerEffort: "medium" }, { model: "claude-fixture-one" }, /must not declare its own model/],
    [{ writer: "gpt-fixture-one", writerEffort: "medium" }, { args: [child, "--effort", "low"] }, /must not select its own model or effort/],
    [{ writer: "gpt-fixture-one", writerEffort: "medium", reviewerEffort: "high" }, {}, /Remove reviewerEffort/],
  ]) await refused({ ...fields }, pattern, String(pattern), step);
  console.log("PASS: the launcher resolves, records and prints the reviewer from the tier table, and refuses an unresolvable plan before its journal opens");
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
