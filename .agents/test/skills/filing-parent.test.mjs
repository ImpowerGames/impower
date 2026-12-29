import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");
const STEP = "place-a-filed-ticket";
const PARENT_READ_BACK = "gh api repos/<tickets>/issues/<N>/parent --jq .number";
const MILESTONE_READ_BACK = "gh api repos/<tickets>/issues/<N> --jq .milestone.number";
const PROJECT_READ_BACK = "gh issue view <N> -R <tickets> --json projectItems --jq '[.projectItems[].title]'";
const PROJECT_ADD = "gh project item-add <project-number> --owner ImpowerGames --url https://github.com/<tickets-owner>/<tickets-repo>/issues/<N>";
const PROJECT_ITEM_ID = `${PROJECT_ADD} --format json --jq .id`;
const PROJECT_REMOVE = "gh project item-delete <project-number> --owner ImpowerGames --id <item-id>";
const MILESTONE_PROJECTS = `gh issue list -R <tickets> --milestone "<milestone>" --state all --limit 1000 --json projectItems --jq '[.[].projectItems[].title] | group_by(.) | map({project: .[0], tickets: length})'`;
const SLICE_ATTACH = "gh api -X POST repos/<tickets>/issues/<under>/sub_issues -F sub_issue_id=<id>";
const SLICE_PARENT_READ_BACK = PARENT_READ_BACK.replace("<N>", "<slice>");
const SLICE_PROJECT_READ_BACK = PROJECT_READ_BACK.replace("<N>", "<slice>");
const UNDER_PROJECT_READ_BACK = PROJECT_READ_BACK.replace("<N>", "<under>");

const section = (text, heading) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.notEqual(start, -1, `the section "${heading}" exists`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

export function checkSharedStep(publishing) {
  const step = section(publishing, "Place a filed ticket");
  for (const [command, what] of [
    ["gh api repos/<tickets>/issues/<N> --jq .id", "the database id read"],
    ["gh api -X POST repos/<tickets>/issues/<parent>/sub_issues -F sub_issue_id=<id>", "the attach call"],
    ["gh api repos/<tickets>/issues/<parent> --jq .milestone.number", "the parent's milestone read"],
    ["gh api -X PATCH repos/<tickets>/issues/<N> -F milestone=<number>", "the milestone call"],
    [PARENT_READ_BACK, "the parent read-back"],
    [MILESTONE_READ_BACK, "the milestone read-back"],
    [PROJECT_READ_BACK, "the project read-back"],
    [PROJECT_ADD, "the project add call"],
    [PROJECT_ITEM_ID, "the item id read"],
    [PROJECT_REMOVE, "the project removal call"],
    [MILESTONE_PROJECTS, "the listing of a milestone's projects"],
  ]) assert.ok(step.includes(command), `the step names ${what}: ${command}`);
}

export function checkRoute(text, link) {
  assert.ok(text.includes(`](${link}#${STEP})`), `the route links ${link}#${STEP}`);
}

export function checkCoordinatedRoute(text) {
  const rules = text.split("\n").filter((line) => line.includes("coordinated parent"));
  assert.ok(rules.length > 0, "the route says what it does when its prompt names a coordinated parent");
  assert.ok(rules.some((line) => line.includes(PROJECT_READ_BACK)), `the route reads a coordinated ticket's projects back: ${PROJECT_READ_BACK}`);
}

export function checkCoordinator(writerReports) {
  checkRoute(writerReports, "../../references/publishing.md");
  const triage = section(writerReports, "Tickets filed during the run");
  assert.ok(triage.includes(PARENT_READ_BACK), `the coordinator's placement reads the parent back: ${PARENT_READ_BACK}`);
  assert.ok(triage.includes(MILESTONE_READ_BACK), `the coordinator's placement reads the milestone back: ${MILESTONE_READ_BACK}`);
  assert.ok(triage.includes(PROJECT_READ_BACK), `the coordinator's placement reads the project back: ${PROJECT_READ_BACK}`);
  assert.ok(triage.includes(UNDER_PROJECT_READ_BACK), `the coordinator's placement reads the projects of the ticket it attached under: ${UNDER_PROJECT_READ_BACK}`);
  assert.ok(triage.includes(PROJECT_REMOVE), `the coordinator's placement takes the ticket off a project: ${PROJECT_REMOVE}`);
  assert.ok(triage.includes("`separate --under U --reason`"), "the separate outcome takes the umbrella that triage requires");
}

export function checkSlicing(slicing) {
  checkRoute(slicing, "../../references/publishing.md");
  const filing = section(slicing, "Filing and re-parenting");
  assert.ok(filing.includes(SLICE_ATTACH), `the coordinator's slicing attaches the slice: ${SLICE_ATTACH}`);
  assert.ok(filing.includes(SLICE_PARENT_READ_BACK), `the coordinator's slicing reads the slice's parent back: ${SLICE_PARENT_READ_BACK}`);
  assert.ok(filing.includes(SLICE_PROJECT_READ_BACK), `the coordinator's slicing reads the slice's project back: ${SLICE_PROJECT_READ_BACK}`);
  assert.ok(filing.includes(UNDER_PROJECT_READ_BACK), `the coordinator's slicing reads the projects of the ticket the slice went under: ${UNDER_PROJECT_READ_BACK}`);
  assert.ok(filing.indexOf(SLICE_PARENT_READ_BACK) < filing.indexOf(SLICE_PROJECT_READ_BACK), "the coordinator's slicing settles the slice's parent before it reads the slice's project");
}

test("the shared step attaches the ticket under a parent, copies its milestone, puts it on a project and reads all three back", () => {
  checkSharedStep(read(".agents/skills/references/publishing.md"));
});

test("every filing route links the shared step", () => {
  for (const skill of [".agents/skills/file-bug/SKILL.md", ".agents/skills/file-task/SKILL.md", ".agents/skills/file-feature/SKILL.md"]) {
    checkRoute(read(skill), "../references/publishing.md");
  }
  checkRoute(read(".agents/skills/references/runner-filing.md"), "publishing.md");
  checkRoute(read(".claude/agents/filer-sonnet-5-5-low.md"), "../../.agents/skills/references/publishing.md");
});

test("a filing route whose prompt names a coordinated parent reads the ticket's projects back", () => {
  checkCoordinatedRoute(read(".agents/skills/references/runner-filing.md"));
  checkCoordinatedRoute(read(".claude/agents/filer-sonnet-5-5-low.md"));
});

test("the coordinator's triage places a ticket, reads its parent, milestone and project back and takes it off a project its parent is not on", () => {
  checkCoordinator(read(".agents/skills/orchestrate-issues/references/writer-reports.md"));
});

test("the coordinator's slicing attaches a slice and reads its parent and project back", () => {
  checkSlicing(read(".agents/skills/orchestrate-issues/references/slicing.md"));
});

test("the checks refuse a read-back without the parent or the project and a route without the step", () => {
  const publishing = read(".agents/skills/references/publishing.md");
  assert.throws(() => checkSharedStep(publishing.split(PARENT_READ_BACK).join("")), /parent read-back/);
  assert.throws(() => checkSharedStep(publishing.split(PROJECT_READ_BACK).join("")), /project read-back/);
  assert.throws(() => checkSharedStep(publishing.split(PROJECT_ADD).join("")), /project add call/);
  assert.throws(() => checkSharedStep(publishing.split(" --format json --jq .id").join("")), /item id read/);
  assert.throws(() => checkSharedStep(publishing.split(PROJECT_REMOVE).join("")), /project removal call/);
  assert.throws(() => checkSharedStep(publishing.split(" --state all --limit 1000").join("")), /listing of a milestone's projects/);
  const slicing = read(".agents/skills/orchestrate-issues/references/slicing.md");
  assert.throws(() => checkSlicing(slicing.split(SLICE_ATTACH).join("")), /attaches the slice/);
  assert.throws(() => checkSlicing(slicing.split(SLICE_PARENT_READ_BACK).join("")), /reads the slice's parent back/);
  assert.throws(() => checkSlicing(slicing.split(SLICE_PROJECT_READ_BACK).join("")), /reads the slice's project back/);
  assert.throws(() => checkSlicing(slicing.split(UNDER_PROJECT_READ_BACK).join("")), /ticket the slice went under/);
  assert.throws(() => checkSlicing(slicing.split(SLICE_PARENT_READ_BACK).join("").replace(SLICE_PROJECT_READ_BACK, `${SLICE_PROJECT_READ_BACK} ${SLICE_PARENT_READ_BACK}`)), /settles the slice's parent before/);
  assert.throws(() => checkRoute(read(".agents/skills/file-task/SKILL.md").split(`#${STEP}`).join(""), "../references/publishing.md"), /links/);
  for (const route of [".agents/skills/references/runner-filing.md", ".claude/agents/filer-sonnet-5-5-low.md"]) {
    assert.throws(() => checkCoordinatedRoute(read(route).split(PROJECT_READ_BACK).join("")), /reads a coordinated ticket's projects back/);
    assert.throws(() => checkCoordinatedRoute(read(route).split("coordinated parent").join("parent")), /names a coordinated parent/);
  }
  const writerReports = read(".agents/skills/orchestrate-issues/references/writer-reports.md");
  assert.throws(() => checkCoordinator(writerReports.split(PARENT_READ_BACK).join("")), /reads the parent back/);
  assert.throws(() => checkCoordinator(writerReports.split(PROJECT_READ_BACK).join("")), /reads the project back/);
  assert.throws(() => checkCoordinator(writerReports.split(UNDER_PROJECT_READ_BACK).join("")), /ticket it attached under/);
  assert.throws(() => checkCoordinator(writerReports.split(PROJECT_REMOVE).join("")), /takes the ticket off a project/);
  assert.throws(() => checkCoordinator(writerReports.split("`separate --under U --reason`").join("`separate --reason [--under U]`")), /takes the umbrella/);
});
