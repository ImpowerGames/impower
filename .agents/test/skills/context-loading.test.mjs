import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const words = (text) => text.trim().split(/\s+/).length;
const withoutFences = (text) => {
  let fence = null;
  return text.split(/\r?\n/).filter((line) => {
    const mark = line.match(/^\s*(`{3,}|~{3,})/);
    if (mark) {
      if (!fence) fence = mark[1];
      else if (mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = null;
      return false;
    }
    return !fence;
  }).join("\n");
};
function resolvedLinks(file, text) {
  const targets = [];
  for (const match of withoutFences(text).matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
    const target = match[1].split("#")[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
    if (resolved.endsWith(".md")) targets.push(resolved);
  }
  return targets;
}
function inspect(files) {
  const errors = [], visited = new Set(), edges = new Set();
  const visit = (file) => {
    if (visited.has(file)) return;
    visited.add(file);
    const text = files.get(file);
    if (text === undefined) { errors.push("missing: " + file); return; }
    for (const resolved of resolvedLinks(file, text)) {
      edges.add(file + " -> " + resolved);
      visit(resolved);
    }
  };
  visit("AGENTS.md");
  visit(".agents/skills/RUNNERS.md");
  for (const [file, text] of files) {
    if (!/^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(file)) continue;
    visit(file);
    if (words(text) > 1200) errors.push("oversize skill: " + file);
    const description = text.match(/^description: (.*)$/m)?.[1] ?? "";
    if (!description || words(description) > 80) errors.push("discovery description: " + file);
    if (/Read \[runner notes\].*(?:before proceeding|repository's agent instructions)/.test(text)) errors.push("unconditional reread: " + file);
  }
  if (words(files.get("AGENTS.md") ?? "") > 810) errors.push("oversize: AGENTS.md");
  if (words(files.get(".agents/skills/RUNNERS.md") ?? "") > 455) errors.push("oversize: RUNNERS.md");
  for (const file of files.keys()) {
    if (file.includes("/references/") && file.endsWith(".md") && !visited.has(file)) errors.push("unreachable: " + file);
  }
  for (const mode of ["service-worker", "performance"]) {
    const route = ".agents/skills/drive-web-editor/references/" + mode + ".md -> .agents/skills/drive-web-editor/references/asset-cache.md";
    if (!edges.has(route)) errors.push("missing pre-action route: " + mode);
  }
  const featureLinks = resolvedLinks(".agents/skills/file-feature/SKILL.md", files.get(".agents/skills/file-feature/SKILL.md") ?? "");
  const featureRoutes = [
    ["interview", ".agents/skills/file-feature/references/interview.md"],
    ["architecture", ".agents/skills/file-feature/references/architecture.md"],
    ["slicing", ".agents/skills/file-feature/references/slicing.md"],
    ["publishing", ".agents/skills/file-feature/references/publishing.md"],
  ];
  const [interviewAt, architectureAt, slicingAt, publishingAt] = featureRoutes.map(([, target]) => featureLinks.indexOf(target));
  for (const [label, target] of featureRoutes) {
    if (!featureLinks.includes(target)) errors.push("missing pre-filing route: " + label);
  }
  if (interviewAt !== -1 && architectureAt !== -1 && slicingAt !== -1 && publishingAt !== -1 && (architectureAt <= interviewAt || architectureAt >= slicingAt || architectureAt >= publishingAt)) {
    errors.push("misordered pre-filing route: architecture");
  }
  return errors;
}
function readDocs(dir, prefix = "") {
  const result = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory() && !entry.name.startsWith(".")) {
      for (const pair of readDocs(path.join(dir, entry.name), name + "/")) result.set(...pair);
    } else if (entry.isFile() && name.endsWith(".md")) result.set(name, fs.readFileSync(path.join(dir, entry.name), "utf8"));
  }
  return result;
}
const docs = new Map([["AGENTS.md", fs.readFileSync(path.join(root, "AGENTS.md"), "utf8")]]);
for (const pair of readDocs(path.join(root, ".agents"), ".agents/")) docs.set(...pair);
function linkedReferenceErrors(files) {
  const errors = [];
  for (const harness of [".claude", ".codex", ".github"]) {
    const linkedRoot = path.join(root, harness, "skills");
    assert.equal(fs.realpathSync(linkedRoot), fs.realpathSync(path.join(root, ".agents/skills")), "install the canonical skill links before checking discovery");
    for (const [file, text] of files) {
      if (!file.startsWith(".agents/skills/")) continue;
      const alias = file.replace(".agents/", harness + "/");
      for (const match of withoutFences(text).matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
        const target = match[1].split("#")[0];
        if (!target || /^[a-z]+:/i.test(target)) continue;
        if (!fs.existsSync(path.resolve(root, path.dirname(alias), target))) errors.push(alias + " -> " + target);
      }
    }
  }
  return errors;
}
assert.deepEqual(linkedReferenceErrors(docs), [], "references must resolve through installed discovery links");
const escaped = new Map(docs);
escaped.set(".agents/skills/file-bug/SKILL.md", docs.get(".agents/skills/file-bug/SKILL.md").replace("(../references/publishing.md)", "(../../references/publishing.md)"));
assert.equal(linkedReferenceErrors(escaped).length, 3, "each discovery alias must reject a shared reference outside its linked tree");
assert.deepEqual(inspect(docs), [], "context loading contract");
const broken = new Map(docs);
broken.set("AGENTS.md", docs.get("AGENTS.md") + "\nRead [missing](.agents/references/absent.md).");
assert.ok(inspect(broken).includes("missing: .agents/references/absent.md"));
const orphan = new Map(docs);
orphan.set(".agents/references/orphan.md", "# Unreachable instructions");
assert.ok(inspect(orphan).includes("unreachable: .agents/references/orphan.md"));
const oversized = new Map(docs);
oversized.set("AGENTS.md", "word ".repeat(811));
assert.ok(inspect(oversized).includes("oversize: AGENTS.md"));
const recursive = new Map(docs);
recursive.set(".agents/skills/file-bug/SKILL.md", docs.get(".agents/skills/file-bug/SKILL.md") + "\nRead [runner notes](../RUNNERS.md) and the repository's agent instructions before proceeding.");
assert.ok(inspect(recursive).some((error) => error.startsWith("unconditional reread:")));
for (const mode of ["service-worker", "performance"]) {
  const missingRoute = new Map(docs);
  const file = ".agents/skills/drive-web-editor/references/" + mode + ".md";
  missingRoute.set(file, docs.get(file).replace("(asset-cache.md)", "(../SKILL.md)"));
  assert.ok(inspect(missingRoute).includes("missing pre-action route: " + mode));
}
const featureFile = ".agents/skills/file-feature/SKILL.md";
for (const label of ["interview", "architecture", "slicing", "publishing"]) {
  const missingFeatureRoute = new Map(docs);
  missingFeatureRoute.set(featureFile, docs.get(featureFile).replaceAll(`(references/${label}.md)`, "(SKILL.md)"));
  const result = inspect(missingFeatureRoute);
  assert.ok(result.includes("missing pre-filing route: " + label), label);
  assert.ok(!result.includes("misordered pre-filing route: architecture"), label);
}
const fencedArch = new Map(docs);
fencedArch.set(featureFile, docs.get(featureFile).replaceAll("(references/architecture.md)", "(SKILL.md)") + "\n```md\n[architecture](references/architecture.md)\n```\n");
assert.ok(inspect(fencedArch).includes("missing pre-filing route: architecture"));
const earlyArch = new Map(docs);
earlyArch.set(featureFile, "Read [architecture](references/architecture.md).\n" + docs.get(featureFile).replaceAll("(references/architecture.md)", "(SKILL.md)"));
assert.ok(inspect(earlyArch).includes("misordered pre-filing route: architecture"));
const afterSlicingArch = new Map(docs);
afterSlicingArch.set(featureFile, docs.get(featureFile).replaceAll("(references/architecture.md)", "(SKILL.md)").replace("(references/slicing.md)", "(references/slicing.md) and [architecture](references/architecture.md)"));
assert.ok(inspect(afterSlicingArch).includes("misordered pre-filing route: architecture"));
const afterPublishingArch = new Map(docs);
afterPublishingArch.set(
  featureFile,
  docs.get(featureFile)
    .replaceAll("(references/architecture.md)", "(SKILL.md)")
    .replace("(references/slicing.md)", "__PUB__ and [architecture](references/architecture.md)")
    .replace("(references/publishing.md)", "(references/slicing.md)")
    .replace("__PUB__", "(references/publishing.md)"),
);
assert.ok(inspect(afterPublishingArch).includes("misordered pre-filing route: architecture"));
console.log("PASS: entrypoint budgets, concise discovery, conditional loading, reachable references and pre-action/pre-filing routes; broken-link, orphan, size, reread and route controls");
