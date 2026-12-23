import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import type { PortedCase } from "../luau-conformance/typecheck/portedCases";
import { expectWithinPin, reportStalePin } from "./knownDifferences";
import KNOWN from "./luauBrokenUnitFailures.json";
import { CRITERIA, type Criterion } from "./luauBrokenUnitChecks";
import { BrokenUnitRunner } from "./luauBrokenUnitRun";
import { breakUnit, editNamed, fixtureUnits, idOf, sample, snippetUnits, writtenForms, type EditedUnit } from "./luauBrokenUnits";
import { corpusInputs } from "./luauCorpus";
import { capturePortSnippets } from "./luauPortCapture";

interface KnownFailures {
  ticket?: number;
  limit?: string;
  reason: string;
  states: Record<string, string[]>;
}

const ports = vi.hoisted(() => new Map<string, PortedCase[]>());
vi.mock("../luau-conformance/typecheck/portedCases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../luau-conformance/typecheck/portedCases")>()),
  portUpstreamFile: (file: string, cases: PortedCase[]) => {
    ports.set(file, cases);
  },
}));
const PORTS = join(dirname(fileURLToPath(import.meta.url)), "..", "luau-conformance", "typecheck");
for (const file of readdirSync(PORTS).filter((f) => /^TypeInfer.*\.test\.ts$/.test(f)).sort()) {
  await import(`../luau-conformance/typecheck/${file}`);
}

const LIST = "luauBrokenUnitFailures.json";
const SEED = "g1";
const SNIPPET_MUTATION_SHARE = 0.25;

const entries = KNOWN as unknown as KnownFailures[];
const pins = entries.flatMap(({ ticket, limit, states }) => Object.entries(states).map(([id, criteria]) => ({ id, criteria, owner: ticket ? `I-${ticket}` : limit! })));
const listed = Map.groupBy(pins, ({ id }) => id);

const runner = new BrokenUnitRunner();
const fixtures = fixtureUnits(runner.parse);
const snippets = snippetUnits(corpusInputs(ports, (await capturePortSnippets()).snippets));
const units = [...fixtures.units, ...snippets.units];
const isFixture = new Set(fixtures.units);
const sampled = sample(units, SEED, (unit) => (isFixture.has(unit) ? 1 : SNIPPET_MUTATION_SHARE));
const states = new Map<string, EditedUnit>();
for (const edited of [...writtenForms(), ...sampled.edited]) states.set(idOf(edited), edited);
const missing: string[] = [];
for (const id of listed.keys()) {
  const edited = states.get(id) ?? editNamed(units, id);
  if (edited) states.set(id, edited);
  else missing.push(id);
}

const byUnit = new Map<string, EditedUnit[]>();
for (const edited of states.values()) byUnit.set(edited.unit.name, [...(byUnit.get(edited.unit.name) ?? []), edited]);

const ran = { typingStates: 0, mutations: 0, acceptedByLuau: 0, failing: 0 };
const failing = new Map<Criterion, number>(CRITERIA.map((criterion) => [criterion, 0]));

describe("Luau broken-unit gate", () => {
  test("lists each known failure once, under a ticket or a documented limit", () => {
    expect(entries.filter(({ ticket, limit }) => !ticket === !limit).map(({ reason }) => reason)).toEqual([]);
    expect(pins.filter(({ criteria }) => criteria.length === 0).map(({ id }) => id)).toEqual([]);
    const failures = pins.flatMap(({ id, criteria }) => criteria.map((criterion) => ({ criterion, key: `${id}: ${criterion}` })));
    expect(failures.filter(({ criterion }) => !CRITERIA.includes(criterion as Criterion)).map(({ key }) => key)).toEqual([]);
    expect(failures.filter(({ key }, i) => failures.findIndex((other) => other.key === key) !== i).map(({ key }) => key)).toEqual([]);
    for (const pin of pins) if (missing.includes(pin.id)) reportStalePin({ ticket: pin.owner, subject: pin.id, list: LIST }, pin.criteria);
  });

  for (const [name, edits] of byUnit) {
    test(name, () => {
      for (const edited of edits) {
        const broken = breakUnit(edited);
        if (!broken) {
          ran.acceptedByLuau += 1;
          continue;
        }
        if (edited.edit.kind === "cut") ran.typingStates += 1;
        else ran.mutations += 1;
        const failures = runner.check(broken);
        const known = listed.get(broken.id) ?? [];
        if (failures.length > 0) ran.failing += 1;
        for (const criterion of new Set(failures.map(({ criterion }) => criterion))) failing.set(criterion, failing.get(criterion)! + 1);
        const unlisted = failures.filter(({ criterion }) => !known.some(({ criteria }) => criteria.includes(criterion)));
        const report = unlisted.map(({ criterion, detail }) => `  ${criterion}: ${detail}`).join("\n");
        const numbered = broken.text.split("\n").map((line, i) => `${String(i + 1).padStart(5)}| ${line}`);
        const at = broken.text.slice(0, broken.editedFrom).split("\n").length;
        const around = numbered.slice(Math.max(0, at - 6), at + 6).join("\n");
        expect(
          unlisted.length,
          `${broken.id}\nbreaks the bar of I-1575 for broken programs. Fix it, or list it in ${LIST} under the open slice that covers it.\n${report}\nThe broken text, with the lines the gate puts ahead of it:\n${around}`,
        ).toBe(0);
        for (const { owner, criteria } of known) {
          const observed = failures.map(({ criterion }) => criterion).filter((criterion) => criteria.includes(criterion));
          expectWithinPin({ ticket: owner, subject: broken.id, list: LIST }, criteria, observed);
        }
      }
    }, 1_200_000);
  }

  test("ran the sample and says how large it is", () => {
    const reasons = new Map<string, number>();
    for (const { reason } of [...fixtures.unrepresented, ...snippets.unrepresented]) {
      const kind = reason.replace(/:.*/s, "");
      reasons.set(kind, (reasons.get(kind) ?? 0) + 1);
    }
    console.log(
      [
        `Luau broken-unit gate: ran ${ran.typingStates} of ${sampled.typingStates} typing states and ${ran.mutations} of ${sampled.mutations} mutations, sampled with seed ${SEED} from ${fixtures.units.length} units of the .sd fixtures and ${snippets.units.length} upstream snippets.`,
        `The sample is the edit of each unit with the lowest hash of the seed, the unit's name and the edit, so every run takes the same one. ${ran.acceptedByLuau} sampled edits left a unit Luau accepts.`,
        `${ran.failing} states fail, and ${listed.size} are listed in ${LIST}. Failing states by criterion of I-1575:`,
        ...[...failing].map(([criterion, count]) => `  ${criterion}: ${count}`),
        ...[...reasons].map(([reason, count]) => `${count} not used as a unit: ${reason}.`),
      ].join("\n"),
    );
    expect(ran.typingStates).toBeGreaterThan(900);
    expect(ran.mutations).toBeGreaterThan(200);
  });
});
