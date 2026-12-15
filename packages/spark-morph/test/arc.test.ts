import { describe, expect, test } from "vitest";
import { ArcLoop, chainToPolyline, CubicArc, evalCubic } from "../src/geometry/cubic";
import type { Cubic, Point } from "../src/index";

const curve: Cubic = { p0: [0, 0], c1: [40, 90], c2: [120, -70], p1: [160, 20] };
const line: Cubic = { p0: [160, 20], c1: [160, 20], c2: [0, 0], p1: [0, 0] };

const lengthTo = (cubic: Cubic, t: number, steps = 4000) => {
  let length = 0;
  let previous = evalCubic(cubic, 0);
  for (let i = 1; i <= steps; i++) {
    const point = evalCubic(cubic, (t * i) / steps);
    length += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    previous = point;
  }
  return length;
};

describe("a cubic's arc is measured once and read at any fraction of its length", () => {
  test("tAt and fractionAt agree with the curve's own length and undo each other", () => {
    const arc = new CubicArc(curve);
    const total = lengthTo(curve, 1);
    for (let i = 0; i <= 20; i++) {
      const fraction = i / 20;
      const t = arc.tAt(fraction);
      expect(lengthTo(curve, t) / total).toBeCloseTo(fraction, 2);
      expect(arc.fractionAt(t)).toBeCloseTo(fraction, 10);
      expect(arc.pointAt(fraction)).toEqual(evalCubic(curve, t));
    }
  });

  test("a straight segment's fraction is its parameter, held between its ends", () => {
    const arc = new CubicArc(line);
    expect([-1, 0.25, 2].map((at) => arc.tAt(at))).toEqual([0, 0.25, 1]);
    expect([-1, 0.25, 2].map((at) => arc.fractionAt(at))).toEqual([0, 0.25, 1]);
  });

  test("a curve that doubles back is read from end to end, and one of no length stays at its point", () => {
    const back = new CubicArc({ p0: [0, 0], c1: [30, 0], c2: [-20, 0], p1: [10, 0] });
    expect([0, 1].map((at) => back.tAt(at))).toEqual([0, 1]);
    expect([0, 1].map((at) => back.fractionAt(at))).toEqual([0, 1]);
    const point = new CubicArc({ p0: [5, 5], c1: [5, 5], c2: [5, 5], p1: [5, 5] });
    expect([0, 0.5, 1].map((at) => point.pointAt(at))).toEqual([[5, 5], [5, 5], [5, 5]]);
  });

  test("a chain drawn with one point is drawn at its end", () => {
    expect(chainToPolyline([curve], 1)).toEqual([curve.p1]);
  });

  test("reading a loop at many places measures each of its curves once", () => {
    let reads = 0;
    const counted: Cubic = {
      p0: curve.p0,
      get c1(): Point {
        reads += 1;
        return curve.c1;
      },
      c2: curve.c2,
      p1: curve.p1,
    };
    const loop = new ArcLoop([counted, line]);
    const at = (count: number) => {
      const before = reads;
      for (let i = 0; i < count; i++) loop.pointAt((0.5 * i) / count);
      return (reads - before) / count;
    };
    at(1);
    expect(at(200)).toBeLessThan(4);
  });
});
