import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertInsideJobRoot, reviewJobRoot } from "./review-job-root.mjs";

export const reviewerDefaultsFile = ".claude/reviewer-defaults.json";
export const reviewerModelsFile = ".claude/reviewer-models.json";
export const efforts = ["low", "medium", "high", "xhigh", "max"];
const stripContext = (value) => value.replace(/\[[^\]]+\]$/, "");
const contextOf = (value) => /\[[^\]]+\]$/.exec(value)?.[0] ?? "";
const isClaude = (route) => route.startsWith("claude-");
export const routeVendor = (route) => { const bare = stripContext(route); return isClaude(bare) ? "claude" : bare.startsWith("gpt-") ? "codex" : bare.startsWith("gemini-") ? "gemini" : null; };
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const vendorWriterEfforts = (writer) => ["claude", "gemini"].includes(routeVendor(writer)) ? efforts : [...efforts, "ultra"];
export function writerEfforts(writer, root = moduleRoot) {
  let defaults;
  try { defaults = readReviewerDefaults(root); }
  catch (error) { if (error.code === "ENOENT") return vendorWriterEfforts(writer); throw error; }
  return familyOf(defaults, writer)?.writerEfforts ?? vendorWriterEfforts(writer);
}
export const usageLimitPattern = /hit your .*limit|usage limit|rate limit|too many requests|\b429\s+too many|(status|http|error)\W{0,3}429\b|quota exceeded|exceeded .*quota|resource_exhausted/i;
export const usageLimitWindowMs = 6 * 60 * 60 * 1000;
export const geminiLinuxFollowUp = "ImpowerGames/impower-internal#3217";
export const geminiSupervisedFollowUp = "ImpowerGames/impower-internal#3218";

export function checkWriterEffort(writer, writerEffort, root) {
  if (typeof writer !== "string" || !writer) throw new Error("Supply the writer route");
  const allowed = writerEfforts(writer, root);
  if (!allowed.includes(writerEffort)) throw new Error(`Supply writerEffort for ${writer} (${allowed.join(", ")})`);
}

export function validateReviewerDefaults(table, models) {
  const fail = (message) => { throw new Error(`Reviewer defaults: ${message}`); };
  const order = table?.efforts;
  if (!Array.isArray(order) || !order.length || new Set(order).size !== order.length || !order.every((effort) => typeof effort === "string" && /^[a-z]+$/.test(effort))) fail("efforts must list each effort once, lowest first");
  const vendors = table.vendors ?? {}, families = table.families ?? {}, tiers = table.tiers ?? {};
  const vendorNames = Object.keys(vendors);
  if (vendorNames.length < 2) fail("vendors must name at least two vendors");
  for (const [name, vendor] of Object.entries(vendors)) {
    if (typeof vendor.prefix !== "string" || !/^[a-z]+-$/.test(vendor.prefix)) fail(`vendor ${name} needs an id prefix such as "claude-"`);
    const others = vendorNames.filter((other) => other !== name);
    if (!Array.isArray(vendor.reviewerVendors) || vendor.reviewerVendors.length !== others.length || new Set(vendor.reviewerVendors).size !== others.length || !others.every((other) => vendor.reviewerVendors.includes(other))) fail(`vendor ${name} reviewerVendors must list each other vendor once (${others.join(", ")})`);
    const unknown = Object.keys(vendor).filter((field) => field !== "prefix" && field !== "reviewerVendors");
    if (unknown.length) fail(`vendor ${name} holds unknown field${unknown.length === 1 ? "" : "s"} ${unknown.join(", ")}; a vendor holds only prefix and reviewerVendors, and the writer model used when none is named is in .claude/writer-defaults.json`);
  }
  const ids = new Map();
  for (const [name, family] of Object.entries(families)) {
    if (!/^[a-z][a-z0-9]*$/.test(name)) fail(`family name ${name} must be one lowercase word`);
    const vendor = vendors[family.vendor];
    if (!vendor) fail(`family ${name} names unknown vendor ${family.vendor}`);
    if (!Array.isArray(family.ids) || !family.ids.length) fail(`family ${name} needs at least one id, newest first`);
    for (const id of family.ids) {
      if (typeof id !== "string" || !id.startsWith(vendor.prefix) || !/^[a-z0-9][a-z0-9.-]*$/.test(id)) fail(`family ${name} id ${id} must carry the ${family.vendor} prefix ${vendor.prefix}`);
      if (ids.has(id)) fail(`id ${id} is listed by both ${ids.get(id)} and ${name}`);
      ids.set(id, name);
    }
    for (const field of ["writerEfforts", "reviewerEfforts"]) {
      const list = family[field];
      if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length) fail(`family ${name} needs ${field}`);
      for (const effort of list) if (!order.includes(effort)) fail(`family ${name} ${field} names unknown effort ${effort}`);
    }
  }
  const tierOf = new Map();
  for (const [name, tier] of Object.entries(tiers)) {
    for (const vendor of vendorNames) {
      const family = tier.families?.[vendor];
      if (!family) fail(`tier ${name} names no ${vendor} family`);
      if (families[family]?.vendor !== vendor) fail(`tier ${name} ${vendor} family ${family} is not a ${vendor} family`);
      if (tierOf.has(family)) fail(`family ${family} is in both tiers ${tierOf.get(family)} and ${name}`);
      tierOf.set(family, name);
    }
    const extra = Object.keys(tier.families ?? {}).filter((vendor) => !vendors[vendor]);
    if (extra.length) fail(`tier ${name} names unknown vendor ${extra.join(", ")}`);
    if (!tiers[tier.neighbour] || tier.neighbour === name) fail(`tier ${name} needs a neighbour, another tier`);
  }
  if (!Object.keys(tiers).length) fail("tiers must name at least one tier");
  for (const name of Object.keys(families)) if (!tierOf.has(name)) fail(`family ${name} is in no tier`);
  const agents = new Map(models.map(({ name, model }) => [model, name]));
  for (const [name, family] of Object.entries(families)) if (family.vendor === "claude" && !agents.has(family.ids[0])) fail(`Claude family ${name} has no reviewer definition for its latest id ${family.ids[0]} in ${reviewerModelsFile}`);
  return { agents, ids, tierOf };
}

export function readReviewerDefaults(root) {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const table = read(reviewerDefaultsFile), models = read(reviewerModelsFile);
  return { table, ...validateReviewerDefaults(table, models) };
}

export function geminiReviewerModels(root) {
  const { table } = readReviewerDefaults(root);
  return Object.values(table.families).filter((family) => family.vendor === "gemini").flatMap((family) => family.ids);
}

export function familyOf(defaults, name) {
  const bare = stripContext(String(name ?? ""));
  const familyName = defaults.table.families[bare] ? bare : defaults.ids.get(bare);
  return familyName ? { name: familyName, ...defaults.table.families[familyName] } : null;
}

export function modelId(name, defaults) {
  if (typeof name !== "string" || !defaults) return name;
  const family = defaults.table.families[stripContext(name)];
  return family ? family.ids[0] + contextOf(name) : name;
}

const familyNamePattern = /^[a-z][a-z0-9]*(?:\[[^\]]+\])?$/;

export function canonicalPlanModels(plan, root) {
  const steps = [...Object.values(plan.steps ?? {}), ...(Array.isArray(plan.reviews) ? plan.reviews : [])].filter((step) => step && typeof step === "object");
  if (![plan.writer, plan.reviewer, ...steps.map((step) => step.model)].some((value) => typeof value === "string" && familyNamePattern.test(value))) return plan;
  let defaults;
  try { defaults = readReviewerDefaults(root); }
  catch (error) { if (error.code === "ENOENT") return plan; throw error; }
  const rename = (object, field) => { if (typeof object[field] === "string") object[field] = modelId(object[field], defaults); };
  rename(plan, "writer");
  rename(plan, "reviewer");
  for (const step of steps) rename(step, "model");
  return plan;
}

export function routeUnavailable(vendor, { platform = process.platform, supervised = false, coordinatorPosts = false } = {}) {
  if (vendor === "claude" && coordinatorPosts) return "a coordinator-posted report runs a native Codex reviewer only, so a Claude reviewer has no route there";
  if (vendor !== "gemini") return null;
  if (platform !== "win32") return `a Gemini reviewer has no ${platform} route (${geminiLinuxFollowUp})`;
  if (coordinatorPosts) return `a Gemini reviewer has no coordinator-posted route (${geminiLinuxFollowUp})`;
  if (supervised) return `the supervised route has no Gemini reviewer (${geminiSupervisedFollowUp})`;
  return null;
}

export const ceilingEffort = (effort, supported, order) => {
  const at = order.indexOf(effort);
  return [...supported].filter((candidate) => order.indexOf(candidate) <= at).sort((a, b) => order.indexOf(b) - order.indexOf(a))[0] ?? null;
};

export function readUsageLimitEvidence(journal, writerVendor, root, now = Date.now()) {
  const refuse = (why) => new Error(`usageLimitJournal ${journal}: ${why}`);
  if (typeof journal !== "string" || !path.isAbsolute(journal)) throw new Error("usageLimitJournal must be the absolute path of a blocked plan's journal, or a list of them");
  assertInsideJobRoot([["usageLimitJournal", journal]], root, "the blocked cross-vendor plan's journal");
  let rows;
  try { rows = fs.readFileSync(journal, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)); }
  catch (error) { throw refuse(`is unreadable (${error.message})`); }
  const blockedAt = rows.findLastIndex((row) => row.event === "blocked");
  const launch = rows.slice(0, blockedAt < 0 ? rows.length : blockedAt).findLastIndex((row) => row.event === "launching");
  const launched = rows[launch];
  if (!launched || launched.role !== "review" || [null, writerVendor].includes(routeVendor(String(launched.model ?? "")))) throw refuse(`records no cross-vendor reviewer launch${launched ? ` as the step it ends on (${launched.role} ${launched.model})` : ""}`);
  const blocked = rows[blockedAt];
  if (!blocked || typeof blocked.usageLimit !== "string" || !usageLimitPattern.test(blocked.usageLimit)) throw refuse(`does not end blocked by a usage limit the provider reported${blocked ? ` (${String(blocked.reason).slice(0, 200)})` : ""}; any other failure is fixed or reported, not reviewed around`);
  if (rows.some((row) => row.event === "completed" && row.index === launched.index)) throw refuse(`counts launch ${launched.index}'s review as completed, so its usage limit did not stop that reviewer`);
  const age = now - Date.parse(blocked.time);
  if (!(age >= 0 && age <= usageLimitWindowMs)) throw refuse(`was blocked at ${blocked.time}, more than ${usageLimitWindowMs / 3600000} hours ago; launch that vendor's reviewer again`);
  return { vendor: routeVendor(rows[launch].model), usageLimitJournal: journal, usageLimitRoute: rows[launch].model, usageLimitReason: blocked.usageLimit, usageLimitTime: blocked.time };
}

export function readUsageLimits(config, root, now = Date.now()) {
  if (config.usageLimitJournal === undefined) return [];
  const journals = Array.isArray(config.usageLimitJournal) ? config.usageLimitJournal : [config.usageLimitJournal];
  if (!journals.length) throw new Error("usageLimitJournal must name at least one journal when set");
  const evidence = journals.map((journal) => readUsageLimitEvidence(journal, routeVendor(String(config.writer ?? "")), root, now));
  const vendors = evidence.map((entry) => entry.vendor);
  const repeated = vendors.find((vendor, index) => vendors.indexOf(vendor) !== index);
  if (repeated) throw new Error(`usageLimitJournal names two journals for ${repeated}; one recent limit per vendor is the evidence`);
  return evidence;
}

export function resolveReviewer(config, root, { usageLimits = [], setting = {} } = {}) {
  checkWriterEffort(config.writer, config.writerEffort, root);
  if (config.reviewer === null) throw new Error("Omit reviewer to use the defaults, or supply an explicit reviewer route");
  if (config.reviewer !== undefined) {
    if (config.reviewerEffort !== undefined) throw new Error("Remove reviewerEffort: a named reviewer's effort comes from its step's own arguments, and a resolved reviewer runs at the writer's effort within its family's ceiling");
    return { reviewer: config.reviewer, resolved: false };
  }
  if (config.reviewerEffort !== undefined) throw new Error("Remove reviewerEffort: a resolved reviewer runs at the writer's effort within its family's ceiling, and a named reviewer's effort comes from its step's own arguments");
  if (config.sameVendorAuthorization !== undefined) throw new Error("sameVendorAuthorization applies only to a named reviewer of the writer's vendor; name that reviewer in the plan");
  const defaults = readReviewerDefaults(root);
  const { table } = defaults;
  const writerFamily = familyOf(defaults, config.writer);
  if (!writerFamily) throw new Error(`Writer ${config.writer} is not a known model id or family; known families: ${Object.keys(table.families).join(", ")}; supply an explicit reviewer for another writer`);
  const tierName = defaults.tierOf.get(writerFamily.name), tier = table.tiers[tierName];
  const writerVendor = writerFamily.vendor;
  const blocked = new Map(usageLimits.map((entry) => [entry.vendor, entry]));
  if (blocked.has(writerVendor)) throw new Error(`usageLimitJournal ${blocked.get(writerVendor).usageLimitJournal} records a limit on the writer's own vendor, which is no reason to change reviewer`);
  const skipped = [];
  let vendor = null;
  for (const candidate of table.vendors[writerVendor].reviewerVendors) {
    const limit = blocked.get(candidate);
    if (limit) { skipped.push({ vendor: candidate, reason: "usage-limit", usageLimitJournal: limit.usageLimitJournal, usageLimitRoute: limit.usageLimitRoute, usageLimitReason: limit.usageLimitReason, usageLimitTime: limit.usageLimitTime }); continue; }
    const unavailable = routeUnavailable(candidate, setting);
    if (unavailable) { skipped.push({ vendor: candidate, reason: "no-route", detail: unavailable }); continue; }
    vendor = candidate;
    break;
  }
  const unrouted = skipped.filter((skip) => skip.reason === "no-route");
  if (!vendor && unrouted.length) throw new Error(`No cross-vendor reviewer for ${config.writer} here: ${skipped.map((skip) => skip.reason === "no-route" ? skip.detail : `${skip.vendor} is blocked by a usage limit (${skip.usageLimitJournal})`).join("; ")}. A same-vendor reviewer needs usage-limit evidence for both ${table.vendors[writerVendor].reviewerVendors.join(" and ")}, so name the reviewer the user asked for with sameVendorAuthorization, run where ${unrouted.map((skip) => skip.vendor).join(" and ")} has a route, or wait for the limit to reset`);
  const unused = usageLimits.filter((entry) => !skipped.some((skip) => skip.vendor === entry.vendor));
  if (unused.length) throw new Error(`usageLimitJournal ${unused.map((entry) => entry.usageLimitJournal).join(", ")} records a limit on ${unused.map((entry) => entry.vendor).join(", ")}, which this writer's vendor order does not reach: ${table.vendors[writerVendor].reviewerVendors.join(" then ")}; a later vendor is taken only once each earlier one is blocked`);
  const reviewerFamilyName = vendor ? tier.families[vendor] : table.tiers[tier.neighbour].families[writerVendor];
  const reviewerFamily = table.families[reviewerFamilyName];
  const reviewer = reviewerFamily.ids[0];
  const reviewerEffort = ceilingEffort(config.writerEffort, reviewerFamily.reviewerEfforts, table.efforts);
  if (!reviewerEffort) throw new Error(`Reviewer family ${reviewerFamilyName} supports no effort at or below ${config.writerEffort}`);
  return {
    reviewer,
    reviewerEffort,
    agent: routeVendor(reviewer) === "claude" ? defaults.agents.get(reviewer) : undefined,
    resolved: true,
    writerFamily: writerFamily.name,
    writerEffort: config.writerEffort,
    reviewerFamily: reviewerFamilyName,
    tier: tierName,
    ...(reviewerEffort !== config.writerEffort ? { effortCeiling: ceilingEffort(table.efforts.at(-1), reviewerFamily.reviewerEfforts, table.efforts) } : {}),
    ...(skipped.length ? { skipped } : {}),
    ...(vendor ? {} : { sameVendor: true }),
  };
}

export const resolvedRow = (selection) => {
  const { writerFamily, writerEffort, reviewerFamily, reviewerEffort, tier, effortCeiling, skipped, sameVendor } = selection;
  return { writerFamily, writerEffort, reviewerFamily, reviewerEffort, tier, ...(effortCeiling ? { effortCeiling } : {}), ...(skipped ? { skipped } : {}), ...(sameVendor ? { sameVendor } : {}) };
};

export function applyResolvedReviewer(step, selection) {
  if (step.model !== undefined) throw new Error("A review step resolved from defaults must not declare its own model");
  const selects = (raw) => {
    const arg = raw.trim().toLowerCase();
    return /^(?:--model|--agent|--effort)(?:=|$)|^-m/.test(arg) || /^(?:--config=|-c=?)?\s*(?:model|model_reasoning_effort)\s*=/.test(arg);
  };
  if (step.args.some(selects)) throw new Error("A review step resolved from defaults must not select its own model or effort");
  const agy = step.nativeResult === "agy-stream-json", codex = step.nativeResult === "codex-jsonl" || step.args[0] === "exec";
  const vendor = routeVendor(selection.reviewer);
  if (step.effort !== undefined) throw new Error("A review step resolved from defaults must not declare its own effort");
  if (vendor === "claude") {
    if (agy || codex) throw new Error(`Resolved reviewer ${selection.reviewer} needs a Claude reviewer step`);
    return { ...step, model: selection.reviewer, args: [...step.args, "--agent", selection.agent, "--effort", selection.reviewerEffort] };
  }
  if (vendor === "gemini") {
    if (!agy) throw new Error(`Resolved reviewer ${selection.reviewer} needs a Gemini review step with nativeResult "agy-stream-json"`);
    return { ...step, model: selection.reviewer, effort: selection.reviewerEffort, args: ["--model", selection.reviewer, "--effort", selection.reviewerEffort, ...step.args] };
  }
  if (agy || step.nativeResult === "claude-json" || step.args[0] !== "exec") throw new Error(`Resolved reviewer ${selection.reviewer} needs a Codex exec reviewer step`);
  return { ...step, model: selection.reviewer, effort: selection.reviewerEffort, args: ["exec", "--model", selection.reviewer, "-c", `model_reasoning_effort=${JSON.stringify(selection.reviewerEffort)}`, ...step.args.slice(1)] };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const plan = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    const worktree = fs.realpathSync.native(plan.worktree);
    canonicalPlanModels(plan, worktree);
    const usageLimits = plan.reviewer === undefined ? readUsageLimits(plan, reviewJobRoot(worktree)) : [];
    const selection = resolveReviewer(plan, worktree, { usageLimits, setting: { coordinatorPosts: plan.reportPosting === "coordinator" } });
    console.log(JSON.stringify(selection.resolved ? { reviewer: selection.reviewer, reviewerEffort: selection.reviewerEffort, agent: selection.agent, ...resolvedRow(selection) } : { reviewer: selection.reviewer }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
