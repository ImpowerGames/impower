import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readRepos, ticketsRepo } from "../repos.mjs";

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const ACTIONS_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\s?/gm;
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);
const TEST_STEP_PATTERN = /\b(vitest|check-agent-tooling|test-suite|require summary lines)\b/i;

export const stripAnsi = (text) => String(text ?? "").replace(ANSI, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

export function parseRunId(input) {
  const raw = String(input ?? "").trim();
  if (/^[1-9]\d*$/.test(raw)) return Number(raw);
  const match = /\/actions\/runs\/([1-9]\d*)/.exec(raw);
  if (match) return Number(match[1]);
  throw new Error(`Expected a GitHub Actions run ID or run URL; received ${JSON.stringify(input)}`);
}

export function attemptUrlOf(codeRepo, runId, attempt) {
  return `https://github.com/${codeRepo}/actions/runs/${runId}/attempts/${attempt}`;
}

export function isPreVitestInfraFailure(job) {
  if (!job || !FAILED_CONCLUSIONS.has(String(job.conclusion ?? "").toLowerCase())) return false;
  if (String(job.conclusion ?? "").toLowerCase() === "startup_failure") return true;
  const steps = Array.isArray(job.steps) ? job.steps : [];
  if (!steps.length) return true;
  let sawFailureBeforeTests = false;
  for (const step of steps) {
    const name = String(step?.name ?? "");
    const conclusion = String(step?.conclusion ?? "").toLowerCase();
    if (TEST_STEP_PATTERN.test(name)) {
      if (FAILED_CONCLUSIONS.has(conclusion)) return false;
      return sawFailureBeforeTests && (conclusion === "skipped" || conclusion === "" || conclusion === "cancelled");
    }
    if (FAILED_CONCLUSIONS.has(conclusion) || conclusion === "cancelled") sawFailureBeforeTests = true;
  }
  return sawFailureBeforeTests;
}

function inferPackageFromJobName(jobName) {
  const trimmed = String(jobName ?? "").replace(/\s*\(\d+\/\d+\)\s*$/, "").trim();
  if (/^(?:packages\/[A-Za-z0-9._-]+|impower-dev|vscode-sparkdown|sparkdown-player-app)$/.test(trimmed)) return trimmed;
  return null;
}

function normalizeTestFile(rawFile, currentPkg) {
  const cleaned = String(rawFile ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!cleaned) return null;
  if (/^(?:packages\/[A-Za-z0-9._-]+\/|impower-dev\/|vscode-sparkdown\/|sparkdown-player-app\/|\.agents\/|scripts\/)/.test(cleaned)) return cleaned;
  if (currentPkg) return `${currentPkg}/${cleaned}`;
  return cleaned;
}

export function parseFailedTests(rawLog, jobName = "") {
  const plain = stripAnsi(rawLog).replace(ACTIONS_TS, "");
  const lines = plain.split("\n");
  let currentPkg = inferPackageFromJobName(jobName);
  const tests = [];
  const seen = new Set();
  const excerptLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const pkgMatch = /^===\s+([A-Za-z0-9._/-]+)\s+===\s*$/.exec(line);
    if (pkgMatch) {
      currentPkg = pkgMatch[1];
      continue;
    }
    const vitestFail = /^\s*(?:FAIL|❯|×)\s+(?:\[[^\]]+\]\s+)?([^\s>]+\.(?:test|spec)\.[cm]?[jt]sx?)(?:\s+>\s+(.+?))?\s*$/.exec(line);
    if (vitestFail) {
      const file = normalizeTestFile(vitestFail[1], currentPkg);
      const name = (vitestFail[2] ?? "").trim();
      const key = `${file}::${name}`;
      if (file && !seen.has(key)) {
        seen.add(key);
        tests.push({ file, name });
      }
      for (let k = i; k < Math.min(lines.length, i + 12); k++) {
        if (lines[k].trim()) excerptLines.push(lines[k]);
      }
      continue;
    }
    const toolingFail = /^\s*(?:FAIL|FAILED):\s+([^\s:]+\.test\.(?:[cm]?js|sh))(?:\s*(?:—|-|:)\s*(.*))?$/.exec(line);
    if (toolingFail) {
      const file = normalizeTestFile(toolingFail[1], null);
      const name = (toolingFail[2] ?? "").trim();
      const key = `${file}::${name}`;
      if (file && !seen.has(key)) {
        seen.add(key);
        tests.push({ file, name });
      }
      for (let k = Math.max(0, i - 3); k < Math.min(lines.length, i + 8); k++) {
        if (lines[k].trim()) excerptLines.push(lines[k]);
      }
      continue;
    }
    if (/Worker exited unexpectedly|heap out of memory|Unhandled (?:Error|Rejection)|Some tests are still running|Missing 'Test Files' summary line/i.test(line)) {
      const target = currentPkg ?? (jobName || "unknown-package");
      const key = `${target}::worker-or-teardown:${line.trim().slice(0, 80)}`;
      if (!seen.has(key)) {
        seen.add(key);
        tests.push({ file: target, name: line.trim().slice(0, 120) });
      }
      for (let k = Math.max(0, i - 4); k < Math.min(lines.length, i + 8); k++) {
        if (lines[k].trim()) excerptLines.push(lines[k]);
      }
    }
  }

  const dedupExcerpt = [];
  for (const line of excerptLines) {
    if (dedupExcerpt.at(-1) !== line) dedupExcerpt.push(line);
    if (dedupExcerpt.length >= 30) break;
  }
  const excerpt = (dedupExcerpt.length ? dedupExcerpt : lines.filter((l) => l.trim()).slice(-25)).join("\n").slice(0, 3500);
  return { tests, excerpt };
}

export function packageScopeOf(filePath) {
  const normalized = String(filePath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  const pkg = /^packages\/([^/]+)(?:\/|$)/.exec(normalized);
  if (pkg) return `packages/${pkg[1]}`;
  for (const top of ["impower-dev", "vscode-sparkdown", "sparkdown-player-app", ".agents", "scripts", ".claude", ".codex", ".github"]) {
    if (normalized === top || normalized.startsWith(`${top}/`)) return top;
  }
  return normalized;
}

export function areaLabelsFor(files) {
  const labels = new Set(["workflow: testing", "workflow: ci"]);
  for (const file of files) {
    const f = String(file ?? "");
    if (f.startsWith("packages/sparkdown") || f.startsWith("packages/spark-engine")) labels.add("system: sparkdown");
    if (f.startsWith("packages/impower-ui") || f.startsWith("packages/sparkle")) labels.add("system: sparkle-ui");
    if (f.startsWith("impower-dev/") || f.startsWith("packages/spark-web-player")) labels.add("app: web-editor");
    if (f.startsWith("vscode-sparkdown/")) labels.add("app: vscode-extension");
    if (f.startsWith(".agents/") || f.startsWith("scripts/")) labels.add("workflow: skills");
  }
  return [...labels];
}

function findMatchingFlakeBugs(existingIssues, testFiles, flakeLabel) {
  const openMatches = [];
  const closedMatches = [];
  for (const issue of existingIssues) {
    const isFlakeLabeled = (issue.labels ?? []).some((l) => (typeof l === "string" ? l : l?.name) === flakeLabel);
    const haystack = `${issue.title ?? ""}\n${issue.body ?? ""}`;
    const matched = testFiles.some((file) => {
      const base = path.posix.basename(file);
      return haystack.includes(file) || (base.includes(".test.") && haystack.includes(base));
    });
    if (!matched) continue;
    if (!isFlakeLabeled && issue.type?.name && issue.type.name !== "Bug") continue;
    if (String(issue.state ?? "").toLowerCase() === "open") openMatches.push(issue);
    else closedMatches.push(issue);
  }
  openMatches.sort((a, b) => a.number - b.number);
  closedMatches.sort((a, b) => b.number - a.number);
  return { openMatches, closedMatches };
}

function buildFlakeBugBody({ codeRepo, run, attempt, job, parsed, pr, closedPrior }) {
  const attemptUrl = attemptUrlOf(codeRepo, run.id, attempt);
  const primary = parsed.tests[0];
  const list = parsed.tests.map((t) => `- \`${t.file}\`${t.name ? ` — \`${t.name}\`` : ""}`).join("\n");
  const priorLine = closedPrior
    ? `Recurrence of closed flake Bug #${closedPrior.number} (${closedPrior.html_url ?? `#${closedPrior.number}`}).`
    : "Filed automatically by `node .agents/scripts/rerun-ci.mjs` before rerunning failed CI jobs.";
  return [
    "## Description",
    "",
    `Intermittent CI test failure in \`${primary.file}\`${primary.name ? ` (\`${primary.name}\`)` : ""} during job \`${job.name}\`.`,
    "",
    list,
    "",
    "## Reproduction",
    "",
    `1. Inspect failed CI run attempt: ${attemptUrl}`,
    `2. Inspect failed job \`${job.name}\`: ${job.html_url ?? attemptUrl}`,
    `3. Run the failing specification repeatedly under load at commit \`${run.head_sha}\`.`,
    "",
    "```sparkdown",
    "// Not a Sparkdown script defect; intermittent test suite failure captured from CI logs.",
    "```",
    "",
    "## Expected behavior",
    "",
    `\`${primary.file}\` passes deterministically on every CI run without retries or timing races.`,
    "",
    "## Actual behavior",
    "",
    `Job \`${job.name}\` failed on attempt ${attempt} of run ${run.id} (${attemptUrl}):`,
    "",
    "```text",
    parsed.excerpt || "(no log excerpt available)",
    "```",
    "",
    "## Environment",
    "",
    `- Surface: CI workflow \`${run.name ?? "Test Suite"}\` job \`${job.name}\``,
    `- Version or commit: \`${run.head_sha}\`${pr ? ` (PR ${codeRepo}#${pr})` : ` (branch \`${run.head_branch ?? "unknown"}\`)`}`,
    `- OS and browser, or VS Code version: GitHub Actions runner`,
    "",
    "## Analysis",
    "",
    "Confirmed intermittent failure from preserved CI job logs on code untouched by the triggering change. Root-cause nondeterminism mechanism (async race, cross-test state leak, clock/RAF assumption, port/temp collision, or worker teardown race) to be isolated during `resolve-issue`.",
    "",
    "## Additional context",
    "",
    priorLine,
    "",
  ].join("\n");
}

function buildRecurrenceComment({ codeRepo, run, attempt, job, parsed, pr }) {
  const attemptUrl = attemptUrlOf(codeRepo, run.id, attempt);
  const testsLine = parsed.tests.map((t) => `\`${t.file}\`${t.name ? ` (\`${t.name}\`)` : ""}`).join(", ");
  return [
    "### CI flake recurrence",
    "",
    `- Run attempt: ${attemptUrl}`,
    `- Job: \`${job.name}\` (${job.html_url ?? attemptUrl})`,
    `- Commit: \`${run.head_sha}\`${pr ? ` (PR ${codeRepo}#${pr})` : ` (branch \`${run.head_branch ?? "unknown"}\`)`}`,
    `- Failing test(s): ${testsLine}`,
    "",
    "```text",
    parsed.excerpt || "(no log excerpt available)",
    "```",
    "",
  ].join("\n");
}

export function readMachineClaimedBugs(checkout = process.cwd()) {
  const claimed = new Set();
  try {
    const commonRaw = execFileSync("git", ["-C", checkout, "rev-parse", "--git-common-dir"], {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const commonDir = path.resolve(checkout, commonRaw);
    const pointerDir = path.join(commonDir, "orchestrate-issues");
    if (!fs.existsSync(pointerDir)) return claimed;
    for (const entry of fs.readdirSync(pointerDir, { withFileTypes: true })) {
      if (!entry.name.endsWith(".json")) continue;
      try {
        const pointer = JSON.parse(fs.readFileSync(path.join(pointerDir, entry.name), "utf8"));
        if (!pointer?.record || !fs.existsSync(pointer.record)) continue;
        const record = JSON.parse(fs.readFileSync(pointer.record, "utf8"));
        for (const [n, f] of Object.entries(record?.flakes ?? {})) {
          if (f && (f.claimed || f.owner || record?.tickets?.[n]?.owner || record?.tickets?.[n]?.pending)) claimed.add(Number(n));
        }
        for (const [n, t] of Object.entries(record?.tickets ?? {})) {
          if (t && (t.owner || t.pending)) claimed.add(Number(n));
        }
      } catch {}
    }
  } catch {}
  return claimed;
}

export function ghTracker(repos = readRepos()) {
  const code = repos.code;
  const tickets = ticketsRepo(repos);
  const gh = (args) => execFileSync("gh", args, { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const ghJson = (args) => JSON.parse(gh(args));
  const pages = (endpoint) => ghJson(["api", "--paginate", "--slurp", endpoint]).flat();

  return {
    getRun: (id) => ghJson(["api", `repos/${code}/actions/runs/${id}`]),
    getAttemptJobs: (id, attempt) => {
      const chunks = ghJson(["api", "--paginate", "--slurp", `repos/${code}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`]);
      return chunks.flatMap((c) => c?.jobs ?? []);
    },
    getJobLog: (jobId) => gh(["api", "--allow-escape-sequences", `repos/${code}/actions/jobs/${jobId}/logs`]),
    findPrForHead: (headSha) => {
      const pulls = pages(`repos/${code}/pulls?state=open&per_page=100`);
      return pulls.find((p) => p?.head?.sha === headSha)?.number ?? null;
    },
    getPrFiles: (pr) => pages(`repos/${code}/pulls/${pr}/files?per_page=100`),
    getCommitFiles: (sha) => ghJson(["api", `repos/${code}/commits/${sha}`])?.files ?? [],
    listFlakeIssues: (failingFiles = []) => {
      const byNumber = new Map();
      for (const issue of pages(`repos/${tickets}/issues?state=all&labels=${encodeURIComponent(repos.flakeLabel)}&per_page=100`)) {
        if (!issue.pull_request) byNumber.set(issue.number, issue);
      }
      const basenames = [...new Set(failingFiles.map((f) => path.posix.basename(String(f))).filter((b) => b.includes(".test.") || b.includes(".spec.")))];
      for (const base of basenames) {
        try {
          const q = encodeURIComponent(`repo:${tickets} is:issue "${base}"`);
          const found = ghJson(["api", `search/issues?q=${q}&per_page=30`])?.items ?? [];
          for (const issue of found) {
            if (!issue.pull_request && !byNumber.has(issue.number)) byNumber.set(issue.number, issue);
          }
        } catch {}
      }
      return [...byNumber.values()];
    },
    getIssueComments: (number) => pages(`repos/${tickets}/issues/${number}/comments?per_page=100`),
    getIssue: (number) => ghJson(["api", `repos/${tickets}/issues/${number}`]),
    createIssue: ({ title, bodyFile, labels }) => {
      const args = ["api", "-X", "POST", `repos/${tickets}/issues`, "-f", `title=${title}`, "-F", `body=@${bodyFile}`, "-f", "type=Bug"];
      for (const label of labels) args.push("-f", `labels[]=${label}`);
      return ghJson(args);
    },
    updateIssue: (number, patch, scratchDir) => {
      if (patch.body !== undefined) {
        const file = path.join(scratchDir, `issue-edit-${number}-${Date.now()}.md`);
        fs.writeFileSync(file, patch.body, "utf8");
        gh(["issue", "edit", String(number), "-R", tickets, "--body-file", file]);
      }
      if (patch.milestone !== undefined) {
        gh(["api", "-X", "PATCH", `repos/${tickets}/issues/${number}`, "-F", `milestone=${patch.milestone}`]);
      }
      if (patch.labels !== undefined) {
        const args = ["api", "-X", "PATCH", `repos/${tickets}/issues/${number}`];
        for (const label of patch.labels) args.push("-f", `labels[]=${label}`);
        gh(args);
      }
      return ghJson(["api", `repos/${tickets}/issues/${number}`]);
    },
    attachSubIssue: (parentNumber, subIssueId) => {
      gh(["api", "-X", "POST", `repos/${tickets}/issues/${parentNumber}/sub_issues`, "-F", `sub_issue_id=${subIssueId}`]);
    },
    getParent: (number) => ghJson(["api", `repos/${tickets}/issues/${number}/parent`]),
    createComment: (number, body, bodyFile) => {
      const url = gh(["issue", "comment", String(number), "-R", tickets, "--body-file", bodyFile]).trim();
      const id = Number(/issuecomment-(\d+)/.exec(url)?.[1]);
      if (!id) throw new Error(`Could not parse comment ID from gh issue comment output: ${url}`);
      return { id, html_url: url, body };
    },
    getComment: (id) => ghJson(["api", `repos/${tickets}/issues/comments/${id}`]),
    triggerRerunFailed: (id) => {
      gh(["run", "rerun", String(id), "-R", code, "--failed"]);
    },
  };
}

function verifyPreexistingMainFailure(tracker, mainRunId, failedJobName, failingFiles) {
  const mainId = parseRunId(mainRunId);
  const mainRun = tracker.getRun(mainId);
  if (mainRun?.event !== "push" || mainRun?.head_branch !== "main") {
    throw new Error(`--preexisting-main-run ${mainId} is not a push run on main (found event=${mainRun?.event ?? "unknown"}, branch=${mainRun?.head_branch ?? "unknown"})`);
  }
  const attempt = mainRun.run_attempt ?? 1;
  const mainJobs = tracker.getAttemptJobs(mainId, attempt);
  const matchingJob = mainJobs.find((j) => j.name === failedJobName && FAILED_CONCLUSIONS.has(String(j.conclusion ?? "").toLowerCase()));
  if (!matchingJob) {
    throw new Error(`--preexisting-main-run ${mainId} did not fail job "${failedJobName}" on main`);
  }
  const log = tracker.getJobLog(matchingJob.id);
  const parsed = parseFailedTests(log, matchingJob.name);
  const mainFiles = new Set(parsed.tests.map((t) => t.file));
  const allPresent = failingFiles.every((f) => mainFiles.has(f));
  if (!allPresent) {
    throw new Error(`--preexisting-main-run ${mainId} job "${failedJobName}" failed [${[...mainFiles].join(", ")}], which does not match [${failingFiles.join(", ")}]`);
  }
  return true;
}

export function rerunCi({
  runId: rawRun,
  pr: explicitPr = null,
  infra = false,
  reason = "",
  preexistingMainRun = null,
  dryRun = false,
  checkout = process.cwd(),
  repos = readRepos(),
  tracker = ghTracker(repos),
  claimedBugs = null,
  scratchDir = null,
} = {}) {
  const id = parseRunId(rawRun);
  const run = tracker.getRun(id);
  const attempt = run.run_attempt ?? 1;
  const jobs = tracker.getAttemptJobs(id, attempt);
  const failedJobs = jobs.filter((j) => FAILED_CONCLUSIONS.has(String(j.conclusion ?? "").toLowerCase()));
  if (!failedJobs.length) {
    throw new Error(`Run ${id} (attempt ${attempt}) has no failed jobs to rerun`);
  }

  if (infra) {
    if (!String(reason ?? "").trim()) {
      throw new Error("--infra requires --reason naming the pre-Vitest runner or network outage");
    }
    for (const job of failedJobs) {
      if (!isPreVitestInfraFailure(job)) {
        throw new Error(`Refusing --infra rerun for run ${id}: job "${job.name}" failed during or after test execution rather than in a pre-Vitest setup step`);
      }
    }
    if (!dryRun) tracker.triggerRerunFailed(id);
    return {
      runId: id,
      attempt,
      attemptUrl: attemptUrlOf(repos.code, id, attempt),
      infra: true,
      reason: String(reason).trim(),
      reran: !dryRun,
      failedJobs: failedJobs.map((j) => j.name),
      bugs: [],
    };
  }

  const isMainPush = run.event === "push" && run.head_branch === "main";
  let prNumber = explicitPr ?? run.pull_requests?.[0]?.number ?? null;
  if (!isMainPush && !prNumber && typeof tracker.findPrForHead === "function") {
    prNumber = tracker.findPrForHead(run.head_sha);
  }

  const changedFiles = isMainPush
    ? (tracker.getCommitFiles(run.head_sha) ?? []).map((f) => f.filename ?? f)
    : prNumber
      ? (tracker.getPrFiles(prNumber) ?? []).map((f) => f.filename ?? f)
      : [];
  const changedSet = new Set(changedFiles.map((f) => String(f).replace(/\\/g, "/")));
  const changedScopes = new Set([...changedSet].map(packageScopeOf));

  const jobDiagnostics = [];
  for (const job of failedJobs) {
    if (job.name === "test-suite" || job.name === "hook-tests") continue;
    const rawLog = tracker.getJobLog(job.id);
    const parsed = parseFailedTests(rawLog, job.name);
    if (!parsed.tests.length) {
      throw new Error(`Could not extract a failing test file or worker crash diagnostic from job "${job.name}" (${job.html_url ?? job.id}); inspect the job log before rerunning`);
    }
    const failingFiles = [...new Set(parsed.tests.map((t) => t.file))];
    const touched = failingFiles.filter((f) => changedSet.has(f) || changedScopes.has(packageScopeOf(f)));
    if (touched.length) {
      if (isMainPush) {
        throw new Error(`Refusing flake rerun on red main run ${id}: merge commit ${run.head_sha} touched the failing test or package (${touched.join(", ")}); keep this failure under repair-main`);
      }
      if (!preexistingMainRun) {
        throw new Error(`Refusing flake rerun for run ${id}: PR${prNumber ? ` #${prNumber}` : ""} touched the failing test or package (${touched.join(", ")}); diagnose and fix the regression, or supply --preexisting-main-run <main-run-id> proving the exact failure already existed on origin/main`);
      }
      verifyPreexistingMainFailure(tracker, preexistingMainRun, job.name, failingFiles);
    }
    jobDiagnostics.push({ job, parsed, failingFiles });
  }

  if (!jobDiagnostics.length) {
    throw new Error(`Run ${id} failed only summary gate jobs without an underlying failed test job; inspect the workflow before rerunning`);
  }

  const ownScratch = !scratchDir;
  const workDir = scratchDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "rerun-ci-"));
  try {
    const allFailingFiles = [...new Set(jobDiagnostics.flatMap((d) => d.failingFiles))];
    const existing = tracker.listFlakeIssues(allFailingFiles);
    const umbrella = tracker.getIssue(repos.testFlakesUmbrella);
    if (String(umbrella?.state ?? "").toLowerCase() !== "open") {
      throw new Error(`Standing Test Flakes umbrella #${repos.testFlakesUmbrella} is ${umbrella?.state ?? "unreadable"}, not open; never attach flake Bugs under a closed umbrella`);
    }

    const bugs = [];
    const attemptUrl = attemptUrlOf(repos.code, id, attempt);

    for (const { job, parsed, failingFiles } of jobDiagnostics) {
      const { openMatches, closedMatches } = findMatchingFlakeBugs(existing, failingFiles, repos.flakeLabel);
      if (openMatches.length) {
        const openBug = openMatches[0];
        const currentLabels = (openBug.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
        if (!currentLabels.includes(repos.flakeLabel) && !dryRun) {
          tracker.updateIssue(openBug.number, { labels: [...currentLabels, repos.flakeLabel] }, workDir);
        }
        const existingComments = typeof tracker.getIssueComments === "function" ? tracker.getIssueComments(openBug.number) : [];
        const alreadyRecorded = [openBug.body ?? "", ...existingComments.map((c) => c?.body ?? "")].some(
          (text) => text.includes(attemptUrl) && text.includes(job.name),
        );
        if (alreadyRecorded) {
          bugs.push({ number: openBug.number, action: "already-recorded", job: job.name, files: failingFiles, commentUrl: null });
          continue;
        }
        const commentBody = buildRecurrenceComment({ codeRepo: repos.code, run, attempt, job, parsed, pr: prNumber });
        let commentUrl = null;
        if (!dryRun) {
          const commentFile = path.join(workDir, `flake-comment-${openBug.number}-${job.id}.md`);
          fs.writeFileSync(commentFile, commentBody, "utf8");
          const createdComment = tracker.createComment(openBug.number, commentBody, commentFile);
          const readBack = tracker.getComment(createdComment.id);
          if (!String(readBack?.body ?? "").includes(attemptUrl)) {
            throw new Error(`Read-back verification failed for recurrence comment ${createdComment.id} on #${openBug.number}`);
          }
          commentUrl = createdComment.html_url ?? null;
        }
        bugs.push({ number: openBug.number, action: "commented", job: job.name, files: failingFiles, commentUrl });
      } else {
        const closedPrior = closedMatches[0] ?? null;
        const primary = parsed.tests[0];
        const shortFile = path.posix.basename(primary.file);
        const title = `${shortFile} fails intermittently in CI${primary.name ? `: ${primary.name}` : ""}`.slice(0, 200);
        const body = buildFlakeBugBody({ codeRepo: repos.code, run, attempt, job, parsed, pr: prNumber, closedPrior });
        const labels = [repos.flakeLabel, ...areaLabelsFor(failingFiles)];
        if (dryRun) {
          bugs.push({ number: null, action: "would-create", title, job: job.name, files: failingFiles, recurrenceOf: closedPrior?.number ?? null });
          continue;
        }
        const bodyFile = path.join(workDir, `flake-bug-${job.id}.md`);
        fs.writeFileSync(bodyFile, body, "utf8");
        const created = tracker.createIssue({ title, body, bodyFile, type: "Bug", labels });
        const verifyCreated = tracker.getIssue(created.number);
        if (verifyCreated.type?.name !== "Bug" || !String(verifyCreated.body ?? "").includes(attemptUrl)) {
          throw new Error(`Read-back verification failed for newly created flake Bug #${created.number}`);
        }
        tracker.attachSubIssue(repos.testFlakesUmbrella, created.id);
        if (umbrella.milestone?.number) {
          tracker.updateIssue(created.number, { milestone: umbrella.milestone.number }, workDir);
        }
        const verifyParent = tracker.getParent(created.number);
        const verifyAfter = tracker.getIssue(created.number);
        if (verifyParent?.number !== repos.testFlakesUmbrella) {
          throw new Error(`Parent read-back failed for flake Bug #${created.number}: expected #${repos.testFlakesUmbrella}, got ${verifyParent?.number ?? "none"}`);
        }
        if (umbrella.milestone?.number && verifyAfter.milestone?.number !== umbrella.milestone.number) {
          throw new Error(`Milestone read-back failed for flake Bug #${created.number}: expected ${umbrella.milestone.number}, got ${verifyAfter.milestone?.number ?? "none"}`);
        }
        const today = new Date().toISOString().slice(0, 10);
        const scopeAddition = `Added on ${today} from ${repos.code} CI run ${id}: #${created.number} (${shortFile})`;
        const currentUmbrella = tracker.getIssue(repos.testFlakesUmbrella);
        if (typeof currentUmbrella.body === "string" && !currentUmbrella.body.includes(`#${created.number} (`)) {
          const updatedUmbrellaBody = currentUmbrella.body.includes("## Acceptance criteria")
            ? currentUmbrella.body.replace("\n## Acceptance criteria", `\n- ${scopeAddition}\n\n## Acceptance criteria`)
            : `${currentUmbrella.body.trimEnd()}\n- ${scopeAddition}\n`;
          tracker.updateIssue(repos.testFlakesUmbrella, { body: updatedUmbrellaBody }, workDir);
          const verifyUmbrella = tracker.getIssue(repos.testFlakesUmbrella);
          if (!String(verifyUmbrella.body ?? "").includes(`#${created.number}`)) {
            throw new Error(`Umbrella Scope read-back failed on #${repos.testFlakesUmbrella} for #${created.number}`);
          }
        }
        existing.push(verifyAfter);
        bugs.push({
          number: created.number,
          action: "created",
          url: created.html_url ?? null,
          job: job.name,
          files: failingFiles,
          recurrenceOf: closedPrior?.number ?? null,
        });
      }
    }

    if (isMainPush && !dryRun) {
      const claims = claimedBugs ?? readMachineClaimedBugs(checkout);
      const unclaimed = bugs.map((b) => b.number).filter((n) => n && !claims.has(n));
      if (unclaimed.length) {
        throw new Error(`Flake Bug(s) ${unclaimed.map((n) => `#${n}`).join(", ")} are recorded, but rerunning a red main run requires every flake Bug to be claimed by a coordinator first (claim via orchestrate-issues issue-run.mjs, then rerun run ${id})`);
      }
    }

    if (!dryRun) {
      try {
        tracker.triggerRerunFailed(id);
      } catch (error) {
        const bugRefs = bugs.map((b) => `#${b.number}`).filter(Boolean).join(", ");
        throw new Error(`Flake evidence recorded on ${bugRefs || "tracker"}, but triggering the rerun of run ${id} failed (${error.message}); if other shards in run ${id} are still in_progress, re-run this command once the run completes (recorded occurrences are deduplicated)`);
      }
    }

    return {
      runId: id,
      attempt,
      attemptUrl,
      event: run.event,
      headSha: run.head_sha,
      pr: prNumber,
      infra: false,
      reran: !dryRun,
      failedJobs: jobDiagnostics.map((d) => d.job.name),
      bugs,
    };
  } finally {
    if (ownScratch) fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function parseCli(argv) {
  const opts = { runId: null, pr: null, infra: false, reason: "", preexistingMainRun: null, dryRun: false, checkout: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--run") opts.runId = argv[++i];
    else if (a === "--pr") opts.pr = Number(argv[++i]);
    else if (a === "--infra") opts.infra = true;
    else if (a === "--reason") opts.reason = argv[++i] ?? "";
    else if (a === "--preexisting-main-run") opts.preexistingMainRun = argv[++i];
    else if (a === "--checkout") opts.checkout = argv[++i];
    else if (a === "--dry-run") opts.dryRun = true;
    else if (!a.startsWith("-") && !opts.runId) opts.runId = a;
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.runId) {
    throw new Error("Usage: node .agents/scripts/rerun-ci.mjs --run <run-id-or-url> [--pr <number>] [--preexisting-main-run <run-id-or-url>] [--infra --reason <pre-Vitest-outage>] [--checkout <dir>] [--dry-run]");
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const opts = parseCli(process.argv.slice(2));
    const result = rerunCi(opts);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`rerun-ci: ${error.message}`);
    process.exitCode = 1;
  }
}
