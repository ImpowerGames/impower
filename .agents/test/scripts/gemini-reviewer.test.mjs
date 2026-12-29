import "./fixtures/own-temp.mjs";
import "./fixtures/ready-pull.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { runHandoff as actualRunHandoff, validatePlanShape, checkCrossVendor, providerError, routeFailure, readJournalRows } from "../../scripts/agent-handoff.mjs";
import { verifyReviewerExecutable, validateAgyReviewer, verifyAgyReviewResult, agyReviewerArgs, minimumAgyVersion, agyReportName } from "../../scripts/native-reviewer.mjs";
import { nativeReviewerEnvironment, discardReviewerState, agyReviewerHookCommand, reviewerHookEntry } from "../../scripts/reviewer-security.mjs";
import { routeVendor, geminiReviewerModels, usageLimitPattern, readUsageLimitEvidence } from "../../scripts/reviewer-defaults.mjs";
import { testScratch } from "../../scripts/review-job-root.mjs";
import { removeScratch } from "../../scripts/remove-scratch.mjs";
import { removeProbeCheckouts as guardedProbeCleanup } from "../../scripts/reviewer-probe-cleanup.mjs";
import { readRepos } from "../../repos.mjs";
import { roundState } from "../../skills/orchestrate-issues/review-checkpoint.mjs";

const here = fileURLToPath(new URL("../../scripts", import.meta.url));
const root = path.resolve(here, "../..");
const standIn = fileURLToPath(new URL("./fixtures/agy-stand-in.mjs", import.meta.url));
const scratch = testScratch("gemini-reviewer", here);
console.log(`Scratch repository: ${scratch}`);
const ON = (() => { const file = path.join(scratch, "repos-on.json"); fs.writeFileSync(file, JSON.stringify({ ...readRepos(), cutover: true })); return readRepos(file); })();
const cleanupReservationRoot = path.join(scratch, "cleanup-reservations");
fs.mkdirSync(cleanupReservationRoot);
const probeCleanup = (directory, options = {}) => guardedProbeCleanup(directory, { ...options, reservationRoot: cleanupReservationRoot });
const runHandoff = (file, options = {}) => actualRunHandoff(file, { repos: ON, jobRoot: scratch, probeCleanup, readPrJournals: () => [], ...options });
const priorExec = childProcess.execFileSync, priorSpawn = childProcess.spawn;
const restore = () => { childProcess.execFileSync = priorExec; childProcess.spawn = priorSpawn; syncBuiltinESMExports(); };
const secretName = "IMPOWER_TEST_GEMINI_SECRET";
const ambient = { [secretName]: `fixture-secret-${randomUUID()}`, OPENAI_API_KEY: "fixture-openai", GEMINI_API_KEY: "fixture-gemini", NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""}`, GH_TOKEN: "fixture-ambient-gh", ANTIGRAVITY_APP_DATA_DIR: path.join(scratch, "agy-home") };
const previous = Object.fromEntries(Object.keys(ambient).map((key) => [key, process.env[key]]));
const ghToken = `fixture-gh-${randomUUID()}`;
const model = "gemini-4-neon", effort = "medium";
const permissionsFor = (cwd) => ({ sandbox: "danger-full-access", approvalPolicy: "never", networkAccess: true, artifactWrites: "handoff-directory", cwd });

try {
  Object.assign(process.env, ambient);
  const repo = path.join(scratch, "repo");
  fs.mkdirSync(path.join(repo, ".claude"), { recursive: true });
  for (const name of ["reviewer-defaults.json", "reviewer-models.json"]) fs.copyFileSync(path.join(root, ".claude", name), path.join(repo, ".claude", name));
  const git = (...args) => childProcess.execFileSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true });
  git("init", "--quiet");
  git("add", ".");
  git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture");
  const job = path.join(scratch, "pr-1290", "round-1");
  const handoff = path.join(job, "handoff");
  fs.mkdirSync(handoff, { recursive: true });
  const prompt = path.join(job, "prompt.txt");
  fs.writeFileSync(prompt, "Review the frozen repository and post the full report.");
  const freshDirectory = (name) => { const directory = path.join(job, name); fs.mkdirSync(directory); return directory; };
  const models = geminiReviewerModels(repo);
  assert.deepEqual(models, ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-helium"]);
  const plan = { reviewer: model, models, worktree: repo, jobDir: handoff };
  const args = agyReviewerArgs(model, effort);
  assert.deepEqual(args, ["--model", model, "--effort", effort, "--output-format", "stream-json", "--dangerously-skip-permissions"]);

  {
    let version, versionCalls = 0;
    childProcess.execFileSync = (exe, argv, options) => { if (exe === "/fixture/agy" && argv[0] === "--version") { versionCalls++; return `${version}\n`; } return priorExec(exe, argv, options); };
    syncBuiltinESMExports();
    try {
      const check = (platform, installed) => () => { version = installed; verifyReviewerExecutable({ transport: "native-agy-stream-json", executable: "/fixture/agy", args }, { platform }); };
      assert.doesNotThrow(check("win32", minimumAgyVersion), "the measured release is accepted");
      assert.doesNotThrow(check("win32", "1.6.0"), "a later release is accepted");
      assert.throws(check("win32", "1.5.24"), /version "1\.5\.24"; a Gemini reviewer needs release 1\.5\.25 or later/, "an older release is refused");
      assert.throws(check("win32", "1.6.0-beta.1"), /version "1\.6\.0-beta\.1"/, "a prerelease is refused");
      assert.throws(check("win32", "agy development build"), /version "agy development build"/, "an unparsed version is refused");
      const before = versionCalls;
      assert.throws(check("linux", minimumAgyVersion), /no Linux route yet \(ImpowerGames\/impower-internal#3217\)/, "Linux is refused, naming its follow-up");
      assert.throws(check("darwin", minimumAgyVersion), /Windows only/, "every other platform is refused");
      assert.equal(versionCalls, before, "a platform refusal runs no executable");
    } finally { restore(); }
    console.log("PASS: the Antigravity CLI version gate accepts 1.5.25 or later on Windows and refuses older releases, prereleases, Linux and other platforms");
  }

  {
    const directory = freshDirectory("reviewer-validate");
    const review = (changes = {}) => ({ args, effort, permissions: permissionsFor(directory), ...changes });
    assert.equal(validateAgyReviewer(review(), plan), fs.realpathSync.native(directory));
    let message;
    try { validateAgyReviewer(review({ args: ["--model", model, "--effort", "high", "--output-format", "json", "--dangerously-skip-permissions", "--yolo"] }), plan); } catch (error) { message = error.message; }
    assert.match(message ?? "", /"medium" at position 4 in place of "high"/);
    assert.match(message, /"stream-json" at position 6 in place of "json"/);
    assert.match(message, /no extra argument "--yolo" at position 8/, "every argument mismatch is named in one refusal");
    assert.throws(() => validateAgyReviewer(review({ args: args.slice(0, -1) }), plan), /"--dangerously-skip-permissions" at position 7/);
    assert.throws(() => validateAgyReviewer(review({ effort: "ultra" }), plan), /step effort \(low, medium, high, xhigh, max\)/);
    assert.throws(() => validateAgyReviewer(review({ args: agyReviewerArgs("gemini-9-unknown", effort) }), { ...plan, reviewer: "gemini-9-unknown" }), /a known Gemini model \(gemini-4-carbon, gemini-4-neon, gemini-4-hydrogen, gemini-helium\), not gemini-9-unknown/);
    assert.throws(() => validateAgyReviewer(review(), { ...plan, reviewer: "gpt-test" }), /a gemini- reviewer model/);
    assert.throws(() => validateAgyReviewer(review({ permissions: { ...permissionsFor(directory), sandbox: "workspace-write", codexAuthEnv: "X" } }), plan), /permissions\.sandbox "danger-full-access".*remove codexAuthEnv/);
    assert.throws(() => validateAgyReviewer(review({ permissions: { ...permissionsFor(directory), cwd: "relative" } }), plan), /absolute private directory/);
    assert.throws(() => validateAgyReviewer(review({ permissions: permissionsFor(repo) }), plan), /Gemini reviewer writes must exclude repository and supervisor state/);
    assert.throws(() => validateAgyReviewer(review({ permissions: permissionsFor(handoff) }), plan), /conflicts with journal state directory/);
    const occupied = freshDirectory("reviewer-occupied-agents");
    fs.mkdirSync(path.join(occupied, ".agents"));
    assert.throws(() => validateAgyReviewer(review({ permissions: permissionsFor(occupied) }), plan), /must not already hold \.agents/);
    const dangling = freshDirectory("reviewer-dangling-agents");
    fs.mkdirSync(path.join(scratch, "gone"));
    fs.symlinkSync(path.join(scratch, "gone"), path.join(dangling, ".agents"), "junction");
    fs.rmdirSync(path.join(scratch, "gone"));
    assert.throws(() => validateAgyReviewer(review({ permissions: permissionsFor(dangling) }), plan), /must not already hold \.agents/, "a dangling link named .agents is refused");
    const reported = freshDirectory("reviewer-own-report");
    fs.writeFileSync(path.join(reported, agyReportName), "the reviewer's own draft");
    assert.doesNotThrow(() => validateAgyReviewer(review({ permissions: permissionsFor(reported) }), plan), "the reviewer's directory may hold a report of its own");
    console.log("PASS: a Gemini reviewer step must run the exact agy grammar at its effort with full-access permissions in a fresh private directory, and every mismatch is named");
  }

  {
    const appData = path.join(scratch, "verify-home");
    const id = "1779b018-5f48-4f2b-ad27-d7fb74567c96";
    const init = (changes = {}) => ({ event: "init", conversation_id: id, init: { model, permission_mode: "always-proceed" }, ...changes });
    const result = (changes = {}) => ({ event: "result", result: { conversation_id: id, status: "SUCCESS", response: "### Report\n\nNo findings.", ...changes } });
    const writeTranscript = (rows) => { const directory = path.join(appData, "brain", id, ".system_generated", "logs"); fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(path.join(directory, "transcript.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n")); };
    let n = 0;
    const verify = (rows, prefix = "") => { const file = path.join(scratch, `stream-${n++}.jsonl`); fs.writeFileSync(file, prefix + rows.map((row) => typeof row === "string" ? row : JSON.stringify(row)).join("\n") + "\n"); return verifyAgyReviewResult(file, { model, effort, appDataDir: appData }); };
    writeTranscript([{ type: "USER_INPUT" }, { type: "PLANNER_RESPONSE", model: `${model}-${effort}` }]);
    const verified = verify([init(), { event: "step_update" }, result()], String.fromCharCode(0xfeff));
    assert.deepEqual(verified, { conversationId: id, status: "completed", response: "### Report\n\nNo findings.", effective: `${model}-${effort}`, warnings: [] }, "a conforming stream verifies, a leading byte order mark included");
    const refuses = (rows, pattern, label) => assert.throws(() => verify(rows), pattern, label);
    refuses([init(), init(), result()], /exactly one init row \(found 2\)/, "two init rows");
    refuses([result()], /exactly one init row \(found 0\)/, "no init row");
    refuses([init({ init: { model, permission_mode: "default" } }), result()], /permission_mode always-proceed in the init row \(found "default"\)/, "a session that could stop for permission");
    refuses([init({ init: { model: "gemini-4-carbon", permission_mode: "always-proceed" } }), result()], /declared model gemini-4-neon in the init row \(found "gemini-4-carbon"\)/, "another model");
    refuses([init({ conversation_id: "../escape" }), result()], /a conversation id in the init row/, "an unreadable conversation id");
    refuses([init()], /a final result row \(found none\)/, "no result row");
    refuses([init(), result(), result()], /one result row \(found 2\)/, "two result rows");
    refuses([init(), result(), { event: "step_update" }], /no row after the result row \(found 1\)/, "a row after the result");
    refuses([init(), result({ status: "ERROR", response: "", error: "RESOURCE_EXHAUSTED: quota reached" })], /result status SUCCESS \(found "ERROR": RESOURCE_EXHAUSTED: quota reached\)/, "an error result carries its error");
    refuses([init(), result({ response: "  " })], /a non-empty response in the result row/, "an empty response");
    refuses(["not json"], /every line must be one JSON row/, "a line that is not JSON");
    refuses([init(), { event: "result" }], /result status SUCCESS \(found undefined\)/, "a result row without its result is refused, not a crash");
    refuses([init(), { event: "result", result: null }], /result status SUCCESS \(found undefined\)/, "a result row with a null result is refused, not a crash");
    refuses([init({ init: { model: "gemini-4-carbon", permission_mode: "default" } }), { event: "result" }], /permission_mode always-proceed.*declared model gemini-4-neon.*result status SUCCESS/, "a missing result joins the other failures");
    const errorStream = path.join(scratch, "error-stream.jsonl");
    fs.writeFileSync(errorStream, [init(), result({ status: "ERROR", response: "", error: "RESOURCE_EXHAUSTED: quota reached" })].map((row) => JSON.stringify(row)).join("\n") + "\n");
    assert.equal(providerError(errorStream, errorStream), "RESOURCE_EXHAUSTED: quota reached", "a failed Gemini exit records the result row's error");
    assert.match("RESOURCE_EXHAUSTED: quota reached", usageLimitPattern, "Google's quota status counts as usage-limit evidence");
    assert.equal(routeFailure(`${fs.readFileSync(errorStream, "utf8")}Shutting down the agent session.\n`), "RESOURCE_EXHAUSTED: quota reached", "a failed Gemini exit names its quota error, not the shutdown message after it");
    const toolStep = { event: "step_update", step_update: { conversation_id: "c", state: "DONE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "rg \"rate limit|usage limit\" .agents" }, output: "agent-handoff.mjs: You've hit your usage limit; RESOURCE_EXHAUSTED" } } };
    assert.equal(routeFailure([init(), toolStep, result({ status: "ERROR", response: "", error: "the tool process crashed" })].map((row) => JSON.stringify(row)).join("\n") + "\n"), undefined, "a review whose tool calls read rate-limit text did not hit a limit: only the provider's error fields count");
    assert.equal(routeFailure(JSON.stringify({ type: "result", is_error: false, result: "Findings: the usage limit wording is not matched" })), undefined, "a successful response that discusses usage limits is not a route failure");
    assert.equal(routeFailure(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "429 Too Many Requests is handled" } })), undefined, "a Codex message that mentions a rate limit is not a route failure");
    let combined;
    try { verify([init({ init: { model: "gemini-4-carbon", permission_mode: "default" } }), result({ status: "ERROR" }), init()]); } catch (error) { combined = error.message; }
    for (const part of [/exactly one init row \(found 2\)/, /one result row|no row after/, /result status SUCCESS/]) assert.match(combined ?? "", part, "every failure is named together");
    writeTranscript([{ type: "PLANNER_RESPONSE", model: `${model}-${effort}` }, { type: "PLANNER_RESPONSE", model: `${model}-low` }]);
    refuses([init(), result()], /the declared model and effort gemini-4-neon-medium in every transcript model row \(found "gemini-4-neon-low"\)/, "a transcript turn at another effort");
    writeTranscript([{ type: "USER_INPUT" }]);
    refuses([init(), result()], /a model row in transcript/, "a transcript with no model row");
    fs.rmSync(path.join(appData, "brain", id), { recursive: true });
    refuses([init(), result()], /effective model unverified: transcript .* is unreadable/, "a missing transcript");
    console.log("PASS: the Gemini stream verifies one always-proceed init row for the declared model, one final SUCCESS result with a response, and the declared model and effort on every transcript turn, naming every failure");
  }

  {
    const step = (changes = {}) => ({ role: "review", round: 1, model, nativeResult: "agy-stream-json", executable: process.execPath, args, effort, permissions: permissionsFor(path.join(job, "reviewer-shape")), prompt, next: [null], ...changes });
    const shape = (changes = {}, stepChanges = {}) => validatePlanShape({ pr: 1290, first: "check", maxSteps: 1, steps: { check: step(stepChanges) }, ...changes });
    assert.doesNotThrow(() => shape());
    assert.throws(() => shape({ reportPosting: "coordinator" }), /coordinator-posted report has no Gemini route yet \(ImpowerGames\/impower-internal#3217\)/, "coordinator posting is refused, naming its follow-up");
    assert.throws(() => shape({}, { role: "implement" }), /the launcher runs a Gemini model only as a reviewer/, "a Gemini writer step is refused");
    assert.throws(() => shape({}, { permissions: undefined }), /Gemini review step check needs an absolute permissions\.cwd/);    assert.equal(routeVendor("gemini-4-neon"), "gemini");
    assert.equal(checkCrossVendor({ writer: "claude-opus-5-5", reviewer: model }, scratch), undefined, "a Claude writer may take a Gemini reviewer");
    assert.equal(checkCrossVendor({ writer: "gpt-6.2-sol", reviewer: model }, scratch), undefined, "a Codex writer may take a Gemini reviewer");
    assert.throws(() => checkCrossVendor({ writer: "gemini-4-carbon", reviewer: model }, scratch), /shares the writer's vendor/, "a Gemini writer with a Gemini reviewer is refused");
    console.log("PASS: a Gemini step is a self-posting review with a private directory, and a Gemini reviewer of a Gemini writer is refused as same-vendor");
  }

  {
    assert.equal(agyReviewerHookCommand(reviewerHookEntry), `node "${reviewerHookEntry.replaceAll(path.sep, "/")}" antigravity --reviewer || echo {"decision":"deny","reason":"Repository hook: node could not run the reviewer policy entry, so this call is refused."}`);
    for (const entry of ["hooks/pre-tool-use.mjs", path.join(scratch, "a&b", "entry.mjs"), path.join(scratch, "100%", "entry.mjs")]) assert.throws(() => agyReviewerHookCommand(entry), /absolute path holding no character cmd\.exe interprets/);
    if (process.platform === "win32") {
      const missing = childProcess.spawnSync(agyReviewerHookCommand(path.join(scratch, "absent-entry.mjs")), { shell: true, input: "{}", encoding: "utf8", windowsHide: true });
      assert.match(JSON.parse(missing.stdout.trim()).reason, /node could not run the reviewer policy entry/, "under cmd.exe, a reviewer hook entry node cannot run is answered with a deny");
    }
    const directory = freshDirectory("reviewer-environment");
    const artifacts = freshDirectory("handoff-environment");
    const ghCalls = [];
    childProcess.execFileSync = (exe, argv, options) => { if (exe === "gh" && argv[0] === "auth") { ghCalls.push(options.env); return `${ghToken}\n`; } return priorExec(exe, argv, options); };
    syncBuiltinESMExports();
    try {
      const agyStep = { role: "review", model, nativeResult: "agy-stream-json", executable: process.execPath, args, effort, permissions: permissionsFor(directory) };
      assert.throws(() => nativeReviewerEnvironment(agyStep, artifacts, process.env, { worktree: repo, reportPosting: "coordinator" }), /no Gemini route yet \(ImpowerGames\/impower-internal#3217\)/);
      assert.equal(fs.existsSync(path.join(directory, ".agents")), false, "a refused environment installs no hooks");
      assert.equal(ghCalls.length, 0, "a refused environment asks gh for no token");
      const env = nativeReviewerEnvironment(agyStep, artifacts, process.env, { worktree: repo });
      assert.equal(ghCalls.length, 1, "the environment asks gh for the token once");      for (const name of [secretName, "OPENAI_API_KEY", "GEMINI_API_KEY", "NODE_OPTIONS"]) assert.equal(Object.keys(env).some((key) => key.toUpperCase() === name), false, `the reviewer environment omits ${name}`);
      assert.equal(env.GH_TOKEN, ghToken, "the reviewer receives the token gh resolves for the coordinator, never a copy of the ambient variable");
      assert.equal(env.GH_HOST, "github.com");
      assert.equal(path.dirname(env.GH_CONFIG_DIR), fs.realpathSync.native(artifacts), "the gh configuration lives in the launcher's private artifacts");
      assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, "true", "the CLI does not update itself during a review");
      assert.equal(env.ANTIGRAVITY_APP_DATA_DIR, ambient.ANTIGRAVITY_APP_DATA_DIR, "the CLI and the launcher read one app data directory");
      assert.equal(env.GIT_OPTIONAL_LOCKS, "0");
      assert.ok(Object.keys(env).some((key) => key.toUpperCase() === "PATH"));
      const hooks = JSON.parse(fs.readFileSync(path.join(directory, ".agents", "hooks.json"), "utf8"));
      assert.deepEqual(hooks, { "impower-reviewer": { PreToolUse: [{ matcher: "", hooks: [{ type: "command", command: agyReviewerHookCommand(reviewerHookEntry), timeout: 90 }] }] } }, "the hooks are written in the reviewer directory before it starts");
      discardReviewerState(agyStep, env);
      assert.equal(fs.existsSync(path.join(directory, ".agents")), false, "discarding the reviewer state removes the hooks the launcher installed");
      const swappedDirectory = freshDirectory("reviewer-swapped");
      const swappedStep = { ...agyStep, permissions: permissionsFor(swappedDirectory) };
      const swapped = nativeReviewerEnvironment(swappedStep, artifacts, process.env, { worktree: repo });
      const unrelated = freshDirectory("unrelated-hooks");
      fs.writeFileSync(path.join(unrelated, "hooks.json"), "{}");
      const link = path.join(swappedDirectory, ".agents");
      fs.rmSync(link, { recursive: true });
      fs.symlinkSync(unrelated, link, "junction");
      try {
        assert.throws(() => discardReviewerState(swappedStep, swapped), /no longer the directory the launcher created; nothing was removed through it/);
        assert.equal(fs.existsSync(path.join(unrelated, "hooks.json")), true, "teardown removes nothing through a link that replaced the hooks directory");
      } finally { if (fs.lstatSync(link, { throwIfNoEntry: false })) fs.unlinkSync(link); }
      const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH");
      const second = freshDirectory("reviewer-no-node");
      assert.throws(() => nativeReviewerEnvironment({ ...agyStep, permissions: permissionsFor(second) }, artifacts, { ...process.env, [pathKey]: scratch }, { worktree: repo }), /node is not on the Gemini reviewer's PATH/);
    } finally { restore(); }
    console.log("PASS: a Gemini reviewer runs with the profile variables, its own gh login and the update switch, no other secret, and the repository hooks installed in its directory");
  }

  const slots = path.join(scratch, "slots");
  const planFor = (name, changes = {}) => {
    const directory = freshDirectory(`reviewer-${name}`);
    const journal = path.join(handoff, `${name}.jsonl`);
    const file = path.join(job, `${name}-plan.json`);
    const config = { worktree: repo, journal, pr: 1290, ticket: 12, writer: "claude-opus-5-5", writerEffort: "high", reviewer: model, completedReviewRound: 0, maxSteps: 1, first: "check", ...changes.plan, steps: { check: { role: "review", round: 1, model, nativeResult: "agy-stream-json", executable: process.execPath, args, effort, permissions: permissionsFor(directory), prompt, next: [null], ...changes.step } } };
    fs.writeFileSync(file, JSON.stringify(config));
    return { file, journal, directory };
  };
  if (process.platform === "win32") {
    const capture = path.join(scratch, "capture.json");
    const commentId = 5704126300;
    const ticketUrl = `https://api.github.com/repos/${ON.internal}/issues/12`;
    const spawned = [];
    const versionEnvs = [];
    const holdsNoSecret = (env, what) => {
      for (const name of [secretName, "OPENAI_API_KEY", "GEMINI_API_KEY", "GH_TOKEN", "NODE_OPTIONS"]) assert.equal(Object.keys(env ?? process.env).some((key) => key.toUpperCase() === name), false, `${what} does not receive ${name}`);
    };
    const stub = ({ probe } = {}) => {
      childProcess.execFileSync = (exe, argv, options) => {
        if (exe === process.execPath && argv[0] === "--version") { versionEnvs.push(options?.env); return `${minimumAgyVersion}\n`; }
        if (exe === "gh" && argv[0] === "auth") return `${ghToken}\n`;
        if (exe === "gh" && argv[0] === "api" && /issues\/comments\/\d+$/.test(argv[1])) {
          const head = priorExec("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8", windowsHide: true }).trim();
          const token = process.env.FIXTURE_MODE === "posted-then-quota" ? JSON.parse(fs.readFileSync(capture, "utf8")).token : null;
          return JSON.stringify({ id: Number(/(\d+)$/.exec(argv[1])[1]), body: token ? `Reviewed head ${head}.\n\n${token}` : `Reviewed head ${head}.`, created_at: new Date(Date.now() + 60000).toISOString(), issue_url: ticketUrl });
        }
        return priorExec(exe, argv, options);
      };
      childProcess.spawn = (exe, argv, options) => {
        if (exe !== process.execPath || argv[0] !== "--model") return priorSpawn(exe, argv, options);
        spawned.push({ argv, cwd: options.cwd, env: { ...options.env } });
        return priorSpawn(exe, [standIn], { ...options, env: { ...options.env, FIXTURE_ARGV: JSON.stringify(argv), FIXTURE_CAPTURE: capture, FIXTURE_COMMENT_ID: String(commentId), ...(probe ? { FIXTURE_PROBE: probe } : {}), FIXTURE_MODE: process.env.FIXTURE_MODE ?? "" } });
      };
      syncBuiltinESMExports();
    };

    {
      const run = planFor("conforming");
      const before = fs.readdirSync(run.directory);
      versionEnvs.length = 0;
      stub();
      let outcome;
      try { outcome = await runHandoff(run.file, { slotRoot: slots }); } finally { restore(); }
      const rows = fs.readFileSync(run.journal, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      const at = (event) => rows.findIndex((row) => row.event === event);
      assert.ok(at("route-probed") >= 0 && at("route-probed") < at("reserved") && at("reserved") < at("running") && at("running") < at("exited") && at("exited") < at("reviewer-conversation") && at("reviewer-conversation") < at("reviewer-result-verified") && at("reviewer-result-verified") < at("completed"), `probe, reservation, launch, exit, conversation, verified result and completion are journalled in order: ${rows.map((row) => row.event).join(", ")}`);
      assert.equal(spawned.length, 2, "the route probe and the review each start the CLI once");
      assert.equal(rows[at("launching")].agyAppDataDir, path.resolve(ambient.ANTIGRAVITY_APP_DATA_DIR), "the launching row records the app data directory the CLI writes its transcript to");
      assert.equal(versionEnvs.length, 1, "the launcher checks the CLI's version once");
      holdsNoSecret(versionEnvs[0], "the CLI's version check");
      for (const { argv, cwd, env } of spawned) {
        assert.deepEqual(argv, args, "the CLI runs exactly the declared grammar");
        assert.equal(cwd, fs.realpathSync.native(run.directory), "the CLI starts in the private reviewer directory");
        for (const name of [secretName, "OPENAI_API_KEY", "GEMINI_API_KEY", "NODE_OPTIONS"]) assert.equal(Object.keys(env).some((key) => key.toUpperCase() === name), false, `the CLI does not inherit ${name}`);
        assert.equal(env.GH_TOKEN, ghToken);
        assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, "true");
      }
      const observed = JSON.parse(fs.readFileSync(capture, "utf8"));
      assert.match(observed.hookAnswers.vitest.stdout, /"decision":"deny".*(?:vitest|test-suite)/i, "the installed hook refuses a raw Vitest run");
      assert.match(observed.hookAnswers.subagent.stdout, /"decision":"deny".*subagent/i, "the installed hook refuses a subagent to the reviewer");
      assert.equal(observed.hookAnswers.status.stdout, "", "the installed hook permits an ordinary command");
      const conversation = rows.find((row) => row.event === "reviewer-conversation");
      assert.match(conversation.conversationId, /^[0-9a-f-]{36}$/);
      assert.equal(conversation.effective, `${model}-${effort}`);
      assert.equal(path.dirname(path.dirname(conversation.report)), path.dirname(run.journal), "the launcher keeps the report in its own artifacts directory beside the journal");
      assert.equal(path.basename(conversation.report), agyReportName);
      const report = fs.readFileSync(conversation.report, "utf8");
      assert.match(report, /^### Adversarial review \(gemini-4-neon\)/, "the report is the result row's response");
      assert.match(report, /handoff-report-[0-9a-f-]{36}/);
      assert.deepEqual(rows.find((row) => row.event === "completed").commentIds, [commentId]);
      assert.deepEqual(fs.readdirSync(run.directory).sort(), before.sort(), "the reviewer directory is left as it was; the hooks are removed after exit");
      assert.deepEqual(fs.readdirSync(slots), [], "the slot is released after confirmed exit");
      assert.ok(outcome);
      console.log("PASS: the launcher runs an Antigravity stand-in from its private directory with the hooks in place, verifies its stream and transcript, writes the report from the result row and journals the conversation");
    }

    {
      const run = planFor("retained");
      spawned.length = 0;
      stub();
      const priorRm = fs.rmSync;
      fs.rmSync = (target, options) => { if (path.basename(String(target)) === "hooks.json" && String(target).startsWith(fs.realpathSync.native(run.directory))) throw Object.assign(new Error("EBUSY: hooks file held open"), { code: "EBUSY" }); return priorRm(target, options); };
      const retainedSlots = path.join(scratch, "retained-slots");
      try { await runHandoff(run.file, { slotRoot: retainedSlots }); } finally { fs.rmSync = priorRm; restore(); }
      const events = fs.readFileSync(run.journal, "utf8").trim().split("\n").map((line) => JSON.parse(line).event);
      assert.ok(events.indexOf("reviewer-state-retained") >= 0 && events.indexOf("reviewer-state-retained") < events.indexOf("exited"), `a failed hook removal is journalled before the exit: ${events.join(", ")}`);
      assert.ok(events.includes("completed"), "the review still completes after its hooks could not be removed");
      assert.deepEqual(fs.readdirSync(retainedSlots), [], "the slot is released although the hooks could not be removed");
      fs.rmSync(path.join(run.directory, ".agents"), { recursive: true, force: true });
      console.log("PASS: a reviewer whose hooks cannot be removed still has its exit journalled and its slot released, and the journal names the retained state");
    }

    {
      const held = (directory) => (target) => path.basename(String(target)) === "hooks.json" && String(target).startsWith(fs.realpathSync.native(directory));
      const priorRm = fs.rmSync;
      const hold = (directory) => { fs.rmSync = (target, options) => { if (held(directory)(target)) throw Object.assign(new Error("EBUSY: hooks file held open"), { code: "EBUSY" }); return priorRm(target, options); }; };
      const quota = planFor("retained-quota");
      stub({ probe: "quota" });
      hold(quota.directory);
      try { await assert.rejects(runHandoff(quota.file, { slotRoot: path.join(scratch, "retained-quota-slots") }), /RESOURCE_EXHAUSTED: quota reached.*reviewer state not removed: EBUSY/); } finally { fs.rmSync = priorRm; restore(); }
      const blocked = fs.readFileSync(quota.journal, "utf8").trim().split("\n").map((line) => JSON.parse(line)).find((row) => row.event === "blocked");
      assert.match(blocked?.reason ?? "", usageLimitPattern, "a usage-limit probe failure keeps its reason when the hooks cannot be removed");
      assert.equal(blocked?.usageLimit, "RESOURCE_EXHAUSTED: quota reached", "the blocked row records the provider's usage limit, so the journal still counts as usage-limit evidence");
      assert.equal(readUsageLimitEvidence(quota.journal, "claude", scratch).vendor, "gemini");
      fs.rmSync(path.join(quota.directory, ".agents"), { recursive: true, force: true });

      const chatty = planFor("probe-chatty");
      stub({ probe: "chatty" });
      try { await assert.rejects(runHandoff(chatty.file, { slotRoot: path.join(scratch, "chatty-slots") }), /exited 0 without answering OK.*this failure does not permit another reviewer vendor/); } finally { restore(); }
      const chattyBlocked = fs.readFileSync(chatty.journal, "utf8").trim().split("\n").map((line) => JSON.parse(line)).find((row) => row.event === "blocked");
      assert.match(chattyBlocked?.reason ?? "", /rate limit/, "the probe's answer is quoted in the blocked reason");
      assert.equal(chattyBlocked?.usageLimit, undefined, "a probe that answers about rate limits records no usage limit");
      assert.throws(() => readUsageLimitEvidence(chatty.journal, "claude", scratch), /does not end blocked by a usage limit the provider reported/, "a probe that answers about rate limits is not usage-limit evidence");
      fs.rmSync(path.join(chatty.directory, ".agents"), { recursive: true, force: true });

      const refused = planFor("retained-refused");
      const refusedSlots = path.join(scratch, "retained-refused-slots");
      stub();
      let starts = 0;
      const stubbedSpawn = childProcess.spawn;
      childProcess.spawn = (exe, argv, options) => { if (exe === process.execPath && argv[0] === "--model" && ++starts === 2) throw new Error("spawn refused by the fixture"); return stubbedSpawn(exe, argv, options); };
      syncBuiltinESMExports();
      hold(refused.directory);
      try { await assert.rejects(runHandoff(refused.file, { slotRoot: refusedSlots }), /spawn refused by the fixture; reviewer state not removed: EBUSY/); } finally { fs.rmSync = priorRm; restore(); }
      const events = fs.readFileSync(refused.journal, "utf8").trim().split("\n").map((line) => JSON.parse(line).event);
      assert.ok(events.includes("reserved") && events.includes("not-started"), `a launch refused after its reservation is journalled as not started: ${events.join(", ")}`);
      assert.deepEqual(fs.readdirSync(refusedSlots), [], "the slot reserved before a refused spawn is released although the hooks could not be removed");
      fs.rmSync(path.join(refused.directory, ".agents"), { recursive: true, force: true });
      console.log("PASS: a hook removal that fails before the reviewer starts keeps the launch's own failure, journals it as not started and releases its slot");
    }

    {
      const run = planFor("resolved", { plan: { writer: "opus", writerEffort: effort, reviewer: undefined }, step: { model: undefined, effort: undefined, args: args.slice(4) } });
      spawned.length = 0;
      stub();
      try { await runHandoff(run.file, { slotRoot: path.join(scratch, "resolved-slots") }); } finally { restore(); }
      const rows = fs.readFileSync(run.journal, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      const launching = rows.find((row) => row.event === "launching");
      assert.deepEqual([launching.model, launching.reviewerEffort], [model, effort], "a Claude writer with no reviewer named launches Neon at the writer's effort");
      assert.deepEqual(launching.reviewerResolved, { writerFamily: "opus", writerEffort: effort, reviewerFamily: "neon", reviewerEffort: effort, tier: "middle" });
      assert.deepEqual(spawned.map(({ argv }) => argv), [args, args], "the resolved model and effort lead the declared grammar");
      assert.ok(rows.some((row) => row.event === "completed"));
      console.log("PASS: a Claude writer named by family with no reviewer resolves to the Gemini reviewer of its tier at its effort, and the launcher runs it");
    }

    {
      const answering = (afterMs) => {
        stub();
        const stubbed = childProcess.execFileSync;
        childProcess.execFileSync = (exe, argv, options) => {
          if (exe === process.execPath && argv[0] === "--version" && !(options.timeout >= afterMs)) throw Object.assign(new Error(`spawnSync ${exe} ETIMEDOUT`), { code: "ETIMEDOUT" });
          return stubbed(exe, argv, options);
        };
        syncBuiltinESMExports();
      };
      const slow = planFor("slow-version");
      answering(63000);
      try { await runHandoff(slow.file, { slotRoot: path.join(scratch, "slow-version-slots") }); } finally { restore(); }
      assert.ok(readJournalRows(slow.journal).some((row) => row.event === "completed"), "a CLI that answers --version after 63 seconds still gets its reviewer started and completed");
      console.log("PASS: the launcher waits for a CLI that is slow to answer --version, and its reviewer runs");
    }

    {
      const unanswered = () => {
        stub();
        const stubbed = childProcess.execFileSync;
        childProcess.execFileSync = (exe, argv, options) => {
          if (exe === process.execPath && argv[0] === "--version") throw Object.assign(new Error(`spawnSync ${exe} ETIMEDOUT`), { code: "ETIMEDOUT" });
          return stubbed(exe, argv, options);
        };
        syncBuiltinESMExports();
      };
      const silent = planFor("silent-version");
      const silentSlots = path.join(scratch, "silent-version-slots");
      const lock = path.resolve(repo, git("rev-parse", "--git-path", "agent-handoff.lock").trim());
      spawned.length = 0;
      unanswered();
      let refusal;
      try { await runHandoff(silent.file, { slotRoot: silentSlots }); } catch (error) { refusal = error; } finally { restore(); }
      assert.ok(refusal, "a CLI that never answers refuses the launch");
      assert.ok(fs.existsSync(silent.journal), `a CLI that never answers leaves a journal, not only an error: ${refusal.message}`);
      const rows = readJournalRows(silent.journal);
      assert.deepEqual(rows.map((row) => row.event), ["coordinator", "not-started", "blocked"]);
      assert.equal(rows[1].step, "check");
      assert.equal(rows[1].executable, process.execPath);
      assert.ok(rows[1].reason.includes(process.execPath) && rows[1].reason.includes("within 180 seconds"), `the not-started row names the executable and the timeout: ${rows[1].reason}`);
      assert.equal(refusal.message, rows[1].reason);
      assert.equal(spawned.length, 0, "a CLI that never answers starts no process");
      assert.equal(fs.existsSync(silentSlots), false, "a CLI that never answers reserves no slot");
      assert.equal(fs.existsSync(lock), false, "a CLI that never answers leaves no worktree lock");
      assert.throws(() => readUsageLimitEvidence(silent.journal, "claude", scratch), /records no cross-vendor reviewer launch/, "an unanswered version check permits no other reviewer vendor");
      const state = roundState([{ file: silent.journal, rows, plan: JSON.parse(fs.readFileSync(silent.file, "utf8")) }]);
      assert.deepEqual([state.blockers, state.launches, state.startedRound, state.completedRound], [[], [], 0, 0], "round accounting reads the refused launch as never started");

      const again = planFor("silent-version-again");
      stub();
      try { await runHandoff(again.file, { slotRoot: silentSlots, readPrJournals: () => [{ file: silent.journal, rows, plan: null }] }); } finally { restore(); }
      assert.ok(readJournalRows(again.journal).some((row) => row.event === "completed"), "the same reviewer launches again beside the refused launch's journal");

      const held = planFor("silent-version-held");
      unanswered();
      const priorOpen = fs.openSync;
      fs.openSync = (target, ...rest) => { if (target === held.journal) throw Object.assign(new Error("EACCES: journal refused by the fixture"), { code: "EACCES" }); return priorOpen(target, ...rest); };
      try { await assert.rejects(runHandoff(held.file, { slotRoot: silentSlots }), /within 180 seconds; not-started row not journalled: EACCES/); } finally { fs.openSync = priorOpen; restore(); }

      const outdated = planFor("outdated-version");
      stub();
      const stubbed = childProcess.execFileSync;
      childProcess.execFileSync = (exe, argv, options) => exe === process.execPath && argv[0] === "--version" ? "1.5.24" : stubbed(exe, argv, options);
      syncBuiltinESMExports();
      try { await assert.rejects(runHandoff(outdated.file, { slotRoot: silentSlots }), /needs release 1\.5\.25 or later/); } finally { restore(); }
      assert.equal(fs.existsSync(outdated.journal), false, "a version refusal leaves no journal");
      console.log("PASS: a CLI that never answers --version leaves a not-started row, no lock and no slot, and the reviewer can launch again");
    }

    {
      const run = planFor("arguments", { step: { args: ["--model", model, "--effort", "high", "--output-format", "json", "--dangerously-skip-permissions"] } });
      spawned.length = 0;
      stub();
      try { await assert.rejects(runHandoff(run.file, { slotRoot: path.join(scratch, "argument-slots") }), /"medium" at position 4 in place of "high".*"stream-json" at position 6 in place of "json"/); } finally { restore(); }
      assert.equal(fs.existsSync(path.join(scratch, "argument-slots")), false, "an argument mismatch reserves no slot");
      assert.equal(fs.existsSync(run.journal), false, "an argument mismatch is refused before the journal opens");
      assert.equal(spawned.length, 0, "an argument mismatch starts no CLI");
      const relative = planFor("arguments-relative", { plan: { reviewer: "neon" }, step: { args: ["--model", model, "--effort", "high", "--output-format", "json", "--dangerously-skip-permissions"], permissions: permissionsFor("relative-reviewer") } });
      stub();
      try { await assert.rejects(runHandoff(relative.file, { slotRoot: path.join(scratch, "argument-relative-slots") }), /supply: "medium" at position 4 in place of "high"; "stream-json" at position 6 in place of "json"; step permissions\.cwd as an absolute private directory$/, "a relative reviewer directory does not hide the argument mismatches of a reviewer named by family"); } finally { restore(); }
      assert.equal(fs.existsSync(relative.journal), false, "the combined refusal comes before the journal opens");
      assert.equal(spawned.length, 0, "the combined refusal starts no CLI");
      console.log("PASS: a Gemini step with mismatched arguments is refused before slot reservation, naming each mismatch");
    }

    {
      const run = planFor("no-transport", { step: { nativeResult: undefined, permissions: undefined } });
      spawned.length = 0;
      stub();
      try { await assert.rejects(runHandoff(run.file, { slotRoot: path.join(scratch, "no-transport-slots") }), /A step running Gemini model gemini-4-neon needs nativeResult "agy-stream-json"/); } finally { restore(); }
      assert.equal(spawned.length, 0, "a Gemini model without its transport starts no CLI");
      assert.equal(fs.existsSync(run.journal), false, "a Gemini model without its transport is refused before the journal opens");
      console.log("PASS: a step naming a Gemini model without the Antigravity transport is refused before launch");
    }

    {
      const gemini = planFor("later-executable");
      const plan = JSON.parse(fs.readFileSync(gemini.file, "utf8"));
      plan.steps.later = { role: "implement", model: plan.writer, executable: "relative-writer", args: ["--model", plan.writer], prompt, next: [null] };
      plan.steps.check.next = ["later"];
      fs.writeFileSync(gemini.file, JSON.stringify(plan));
      let versions = 0;
      stub();
      const stubbed = childProcess.execFileSync;
      childProcess.execFileSync = (exe, argv, options) => { if (argv[0] === "--version") versions += 1; return stubbed(exe, argv, options); };
      syncBuiltinESMExports();
      try { await assert.rejects(runHandoff(gemini.file, { slotRoot: path.join(scratch, "executable-slots") }), /absolute executable/); } finally { restore(); }
      assert.equal(versions, 0, "no reviewer executable runs while another step still fails a static check");
      console.log("PASS: every static check on the plan passes before the launcher runs any reviewer executable");
    }

    {
      const run = planFor("probe");
      spawned.length = 0;
      versionEnvs.length = 0;
      stub({ probe: "invalid-model" });
      try { await assert.rejects(runHandoff(run.file, { slotRoot: path.join(scratch, "probe-slots") }), /unavailable before slot reservation: invalid model selection; installed CLI 1\.5\.25/); } finally { restore(); }
      assert.equal(spawned.length, 1, "only the probe ran");
      assert.equal(versionEnvs.length, 2, "the launcher checks the version, and the failed probe's diagnostic reads it again");
      versionEnvs.forEach((env, index) => holdsNoSecret(env, `version call ${index + 1}`));
      assert.equal(fs.existsSync(path.join(scratch, "probe-slots")), false, "a failed probe reserves no slot");
      console.log("PASS: a route probe that ends with an invalid model selection is reported before slot reservation with the installed CLI version");
    }

    {
      const run = planFor("wrong-effort");
      process.env.FIXTURE_MODE = "wrong-effort";
      stub();
      try { await assert.rejects(runHandoff(run.file, { slotRoot: path.join(scratch, "effort-slots") }), /Gemini review stream does not verify; it needs the declared model and effort gemini-4-neon-medium in every transcript model row \(found "gemini-4-neon-low"\)/); } finally { restore(); delete process.env.FIXTURE_MODE; }
      assert.equal(fs.readFileSync(run.journal, "utf8").includes("reviewer-conversation"), false, "an unverified stream writes no report");
      assert.equal(fs.readFileSync(run.journal, "utf8").includes("reviewer-result-verified"), false, "an unverified stream records no verified result");
      console.log("PASS: a review whose transcript ran at another effort is refused and leaves no report");
    }

    {
      const run = planFor("posted-then-quota");
      process.env.FIXTURE_MODE = "posted-then-quota";
      stub();
      try { await assert.rejects(runHandoff(run.file, { slotRoot: path.join(scratch, "posted-quota-slots") }), /Role check failed; route unavailable: .*RESOURCE_EXHAUSTED: quota reached/); } finally { restore(); delete process.env.FIXTURE_MODE; }
      const events = fs.readFileSync(run.journal, "utf8").trim().split("\n").map((line) => JSON.parse(line).event);
      assert.equal(events.includes("completed"), false, `a Gemini reviewer that posted its report and then failed is not counted: ${events.join(", ")}`);
      assert.equal(events.at(-1), "blocked");
      console.log("PASS: a Gemini reviewer that posts its report and then exits with a quota error is blocked, not counted, since its stream never ends in SUCCESS");
    }
  } else {
    const run = planFor("platform");
    await assert.rejects(runHandoff(run.file, { slotRoot: slots }), /no Linux route yet|Windows only/);
    assert.equal(fs.existsSync(slots), false, "a platform refusal reserves no slot");
    console.log(`SKIP: the Gemini reviewer runs on Windows only, not ${process.platform}; the platform refusal ran`);
  }
} finally {
  restore();
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  removeScratch(scratch);
}
