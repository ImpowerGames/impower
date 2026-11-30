import { describe, expect, it } from "vitest";
import { advanceQueuedSynthPoints } from "../src/protocols/preview/SynthPreviewMessages";

const ONE = "file:///project/one.sd";
const TWO = "file:///project/two.sd";
const at = (line: number) => ({ range: { start: { line, character: 0 }, end: { line, character: 1 } }, text: "y" });

describe("advancing queued Edit Synth points", () => {
  const queue = [
    { uri: ONE, line: 1, sourceVersion: 1 },
    { uri: TWO, line: 4, sourceVersion: 1 },
    { uri: ONE, line: 6, sourceVersion: 1 },
  ];

  it("advances every point of the edited script whose declaration lies above the edit, in order", () => {
    expect(advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [at(9)])).toEqual([
      { uri: ONE, line: 1, sourceVersion: 2 },
      queue[1],
      { uri: ONE, line: 6, sourceVersion: 2 },
    ]);
  });

  it("drops a point whose declaration the edit reaches and keeps the others", () => {
    expect(advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [at(3)])).toEqual([
      { uri: ONE, line: 1, sourceVersion: 2 },
      queue[1],
    ]);
  });

  it("drops every point of a script replaced as a whole", () => {
    expect(advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [{ text: "whole" }])).toEqual([queue[1]]);
  });

  it("leaves other scripts' points as the same objects", () => {
    const next = advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [at(9)]);
    expect(next[1]).toBe(queue[1]);
  });

  it("drops a point whose next revision it never saw", () => {
    expect(advanceQueuedSynthPoints([queue[0]!], { uri: ONE, version: 3 }, [at(9)])).toEqual([]);
  });

  it("keeps a point already at the edit's revision and drops one from a later revision", () => {
    const current = { uri: ONE, line: 1, sourceVersion: 2 };
    const later = { uri: ONE, line: 1, sourceVersion: 3 };
    expect(advanceQueuedSynthPoints([current, later], { uri: ONE, version: 2 }, [at(0)])).toEqual([current]);
  });
});
