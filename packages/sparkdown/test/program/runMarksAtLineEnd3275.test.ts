import { describe, expect, test } from "vitest";
import { ConstValue, CALL_DISCARD, Op, RunKind, STRING_RUNS } from "../../src/program/ProgramInstructions";
import type { ProgramEmitter } from "../../src/program/ProgramEmitter";
import { testStory, testVm } from "../engineUnderTest";
import { handWrittenProgram } from "./programTrace";
import { storyVmOf } from "../tsVmInternals";

const gluedLine = (e: ProgramEmitter) => {
  e.emit(Op.LineStart);
  e.emit(Op.Str, e.string("text"));
  e.emit(Op.Str, e.string("First."), 0, STRING_RUNS);
  e.emit(Op.Str, e.string("glue"));
  e.emit(Op.Const, 0, ConstValue.True);
  e.emit(Op.MakeTable, 2);
  e.emit(Op.CallStd, e.string("display"), 1, CALL_DISCARD);
};

const beats = (emit: (e: ProgramEmitter) => void) => {
  const story = testStory(
    handWrittenProgram((e) => {
      gluedLine(e);
      emit(e);
      e.emit(Op.Newline);
      e.emit(Op.Done);
    }),
  );
  story.Continue();
  const first = [...story.currentParts];
  story.Continue();
  return [first, [...story.currentParts]];
};

describe("run marks written after a glued line (I-3275)", () => {
  test("a value written outside a capture starts the next beat whole", () => {
    expect(
      beats((e) => {
        e.emit(Op.Str, e.string("*bold*"));
        e.emit(Op.Out);
      }),
    ).toEqual([
      [{ kind: "text", text: "First.\n" }],
      [{ kind: "text", text: "*bold*\n" }],
    ]);
  });

  test.each([
    ["a raw span", RunKind.Raw, (e: ProgramEmitter) => e.string("*raw*"), { kind: "raw", text: "*raw*" }],
    [
      "a tag",
      RunKind.Tag,
      (e: ProgramEmitter) => e.tag({ name: "b" }),
      { kind: "tag", tag: { name: "b" } },
    ],
  ])("%s written outside a capture starts the next beat", (_label, kind, arg, run) => {
    const [first, second] = beats((e) => {
      e.emit(Op.Run, arg(e), kind);
      e.emit(Op.Str, e.string("x"));
      e.emit(Op.Out);
    });
    expect(first).toEqual([{ kind: "text", text: "First.\n" }]);
    expect(second![0]).toEqual(run);
  });

  test("a snapshot taken while the next line is carried counts that line's runs in its size", () => {
    const sizeCarrying = (text: string) => {
      const { vm } = testVm(
        handWrittenProgram((e) => {
          gluedLine(e);
          e.emit(Op.Str, e.string("text"));
          e.emit(Op.Str, e.string(text), 0, STRING_RUNS);
          e.emit(Op.MakeTable, 1);
          e.emit(Op.CallStd, e.string("display"), 1, CALL_DISCARD);
          e.emit(Op.Done);
        }),
      );
      expect(vm.run().stop.kind).toBe("beat");
      const snapshot = vm.capture("keyframe");
      expect(storyVmOf(vm).programSnapshotOf(snapshot)!.positional.carried?.output.length).toBeGreaterThan(0);
      return vm.snapshotsSize([snapshot])!;
    };
    expect(sizeCarrying("y".repeat(4000)) - sizeCarrying("y")).toBeGreaterThanOrEqual(2 * 3999);
  });
});
