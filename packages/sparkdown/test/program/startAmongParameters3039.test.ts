import { expect, test } from "vitest";
import { plainText } from "../../src/display/storyParts";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { MAIN_FILE } from "../corpus/caseFormat";
import { CaseProgram } from "../corpus/CaseProgram";
import { createVmUnderTest } from "../vmUnderTest";

const SOURCE = [
  "scene start",
  "  Start.",
  "end",
  "scene pair(a, b)",
  "  Pair {a} {b}.",
  "end",
  "",
].join("\n");

test.for([
  ["both arguments", [1, 2], "Pair 1 2."],
  ["one argument", [1], "Pair 1 nil."],
  ["no list of arguments", undefined, "Pair nil nil."],
] as const)("a start at an instruction that binds a parameter after the first takes %s", ([, args, text]) => {
  const program = new CaseProgram(new Map([[MAIN_FILE, SOURCE]]));
  const created = createVmUnderTest(program.whole, CORPUS_HOST);
  if (!created.ok) {
    throw new Error(created.failure.message);
  }
  const { vm } = created;
  expect(vm.start({ kind: "flow", name: "pair" })).toMatchObject({ ok: true });
  const first = vm.standing().at;
  vm.run({ steps: 1 });
  const second = vm.standing().at!;
  expect(second).not.toBe(first);
  expect(vm.start({ kind: "address", address: second, ...(args ? { args } : {}) })).toMatchObject({ ok: true });
  const { stop } = vm.run();
  expect(stop.kind === "beat" && plainText(stop.beat.parts).trim()).toBe(text);
});
