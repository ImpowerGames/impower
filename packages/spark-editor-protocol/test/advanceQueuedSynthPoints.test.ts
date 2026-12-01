import { describe, expect, it } from "vitest";
import {
  advanceQueuedSynthPoints,
  currentQueuedSynthPoints,
  queueSynthPoint,
  SynthSourceGenerations,
  type QueuedSynthPoint,
} from "../src/protocols/preview/SynthPreviewMessages";

const ONE = "file:///project/one.sd";
const TWO = "file:///project/two.sd";
const at = (line: number) => ({ range: { start: { line, character: 0 }, end: { line, character: 1 } }, text: "y" });
const points = (queue: readonly QueuedSynthPoint[]) => queue.map(({ point }) => point);

describe("queued Edit Synth points", () => {
  const generations = new SynthSourceGenerations();
  const queue = [
    { uri: ONE, line: 1, sourceVersion: 1 },
    { uri: TWO, line: 4, sourceVersion: 1 },
    { uri: ONE, line: 6, sourceVersion: 1 },
  ].reduce<QueuedSynthPoint[]>((queued, point) => queueSynthPoint(queued, point, generations), []);

  it("advances every point of the edited script whose declaration lies above the edit, in order", () => {
    expect(points(advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [at(9)]))).toEqual([
      { uri: ONE, line: 1, sourceVersion: 2 },
      queue[1]!.point,
      { uri: ONE, line: 6, sourceVersion: 2 },
    ]);
  });

  it("drops a point whose declaration the edit reaches and keeps the others", () => {
    expect(points(advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [at(3)]))).toEqual([
      { uri: ONE, line: 1, sourceVersion: 2 },
      queue[1]!.point,
    ]);
  });

  it("drops every point of a script replaced as a whole", () => {
    expect(points(advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [{ text: "whole" }]))).toEqual([queue[1]!.point]);
  });

  it("leaves other scripts' entries as the same objects and keeps each entry's generation", () => {
    const next = advanceQueuedSynthPoints(queue, { uri: ONE, version: 2 }, [at(9)]);
    expect(next[1]).toBe(queue[1]);
    expect(next.map(({ generation }) => generation)).toEqual(queue.map(({ generation }) => generation));
  });

  it("leaves a point at or after the edit's revision unchanged", () => {
    const current = queueSynthPoint([], { uri: ONE, line: 1, sourceVersion: 2 }, generations);
    const later = queueSynthPoint([], { uri: ONE, line: 1, sourceVersion: 3 }, generations);
    expect(advanceQueuedSynthPoints([...current, ...later], { uri: ONE, version: 2 }, [at(0)])).toEqual([...current, ...later]);
  });

  it.each([
    ["deleted", (g: SynthSourceGenerations) => g.replace(ONE)],
    ["deleted and recreated", (g: SynthSourceGenerations) => g.replace(ONE, ONE)],
    ["renamed away", (g: SynthSourceGenerations) => g.replace(ONE, "file:///project/renamed.sd")],
  ])("sends only the points whose script was not %s since they were queued", (_name, replace) => {
    const local = new SynthSourceGenerations();
    const queued = [queue[0]!.point, queue[1]!.point].reduce<QueuedSynthPoint[]>((q, point) => queueSynthPoint(q, point, local), []);
    replace(local);
    expect(currentQueuedSynthPoints(queued, local)).toEqual([queue[1]!.point]);
  });

  it("sends a point queued after its script was replaced", () => {
    const local = new SynthSourceGenerations();
    local.replace(ONE);
    expect(currentQueuedSynthPoints(queueSynthPoint([], queue[0]!.point, local), local)).toEqual([queue[0]!.point]);
  });
});
