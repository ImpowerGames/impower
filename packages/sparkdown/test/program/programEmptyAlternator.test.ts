import { describe, expect, it } from "vitest";
import { compileScript, errorsOf, recordedScript, storyRun, type RecordingContext } from "./programHarness";
import { coded } from "../reportText";

const run = (text: string, context: RecordingContext) => {
  const { program } = compileScript(text);
  const result = program.chunks ? storyRun(recordedScript(text, context), []) : null;
  return { errors: errorsOf(program), result };
};

const noArm = (name: string, line: number): [number, string] => [
  line,
  coded("alternator-without-arms", { alternator: name }),
];

describe("an alternator keyword with no arms (#1617)", () => {
  it.for([
    ["shuffle", "scene start\n  shuffle\n  done\nend\n", "shuffle", 1],
    ["shuffle cycle", "scene start\n  shuffle cycle\n  x\nend\n", "shuffle cycle", 1],
    ["shuffle after a line that reads the scene's count", "scene start\n  Seen {start}.\n  shuffle\n  x\nend\n", "shuffle", 2],
    ["cycle", "scene start\n  cycle\n  x\nend\n", "cycle", 1],
    ["queue", "scene start\n  queue\n  done\nend\n", "queue", 1],
    ["shuffle queue", "scene start\n  shuffle queue\n  x\nend\n", "shuffle queue", 1],
  ] as const)("reports the missing arm and does not throw out of Continue: %s", ([_name, text, keyword, line], context) => {
    let outcome: ReturnType<typeof run> | undefined;
    expect(() => {
      outcome = run(text, context);
    }).not.toThrow();
    expect(outcome!.errors).toContainEqual(noArm(keyword, line));
  });

  it("reads an inline {shuffle} as a name and does not throw out of Continue", (context) => {
    let outcome: ReturnType<typeof run> | undefined;
    expect(() => {
      outcome = run("scene start\n  Pick {shuffle}.\n  done\nend\n", context);
    }).not.toThrow();
    expect(outcome!.errors).toEqual([]);
  });

  it("leaves an alternator with arms unchanged", (context) => {
    const { errors, result } = run("scene start\n  shuffle queue\n    | Lucky.\n    | Plain.\n  end\nend\n", context);
    expect(errors).toEqual([]);
    expect(result!.errors).toEqual([]);
    expect(result!.beats.length).toBe(1);
  });
});
