import { describe, expect, test } from "vitest";
import { parsePathData } from "@impower/spark-morph/src/index";
import { sliceSvgMarkup } from "../../src/morph/sliceSvgMarkup";
import { parse, type Node } from "../../src/txml/txml";

type El = Exclude<Node, string | null>;

const findAll = (nodes: Node[], pred: (el: El) => boolean): El[] => {
  const out: El[] = [];
  const walk = (list: Node[]) => {
    for (const n of list) {
      if (!n || typeof n !== "object") continue;
      if (pred(n)) out.push(n);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
};

describe("sliceSvgMarkup nested morph part <svg> (#3743)", () => {
  test("slices shapes inside same-viewBox 100%-spanning nested <svg> parts emitted by renderMorphAt", () => {
    const morphOutput = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 44" preserveAspectRatio="none">
  <svg x="0" y="0" width="100%" height="100%" viewBox="0 0 160 44" preserveAspectRatio="none">
    <path id="topBand" d="M0,0 L160,0 L160,14 L0,14 Z" fill="#f59e0b"/>
    <path id="bottomBand" d="M0,37.5 L160,37.5 L160,44 L0,44 Z" fill="#0ea5e9"/>
  </svg>
  <svg x="0" y="0" width="100%" height="100%" viewBox="0 0 160 44" preserveAspectRatio="none">
    <path id="headerBar" d="M12,3 L80,3 L80,11 L12,11 Z" fill="#22c55e"/>
  </svg>
</svg>`;

    const sliced = sliceSvgMarkup(morphOutput, "14 0 6.5 0", 320, 264);
    const parsed = parse(sliced);
    const roots = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    const svgs = findAll(roots, (el) => el.tagName.toLowerCase() === "svg");
    expect(svgs).toHaveLength(3);
    for (const svg of svgs) {
      expect(svg.attributes["viewBox"]).toBe("0 0 160 132");
      expect(svg.attributes["preserveAspectRatio"]).toBe("none");
    }

    const byId = new Map(
      findAll(roots, (el) => Boolean(el.attributes["id"])).map((el) => [el.attributes["id"]!, el.attributes["d"]!]),
    );
    const topYs = parsePathData(byId.get("topBand")!)[0]!.segments.map((s) => s.p0[1]);
    expect(topYs[0]).toBeCloseTo(0, 3);
    expect(topYs[2]).toBeCloseTo(14, 3);

    const botYs = parsePathData(byId.get("bottomBand")!)[0]!.segments.map((s) => s.p0[1]);
    expect(botYs[0]).toBeCloseTo(132 - 6.5, 3);
    expect(botYs[2]).toBeCloseTo(132, 3);

    const barYs = parsePathData(byId.get("headerBar")!)[0]!.segments.map((s) => s.p0[1]);
    expect(barYs[0]).toBeCloseTo(3, 3);
    expect(barYs[2]).toBeCloseTo(11, 3);
  });

  test("continues to skip nested <svg> with a different viewBox or explicit dimensions", () => {
    const foreignNested = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 44" preserveAspectRatio="none">
  <svg x="10" y="5" width="40" height="20" viewBox="0 0 40 20">
    <path id="icon" d="M0,0 L40,0 L40,20 L0,20 Z" fill="#fff"/>
  </svg>
</svg>`;
    const sliced = sliceSvgMarkup(foreignNested, "14 0 6.5 0", 320, 264);
    const parsed = parse(sliced);
    const roots = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    const icon = findAll(roots, (el) => el.attributes["id"] === "icon")[0]!;
    expect(icon.attributes["d"]).toBe("M0,0 L40,0 L40,20 L0,20 Z");
  });

  test("skips nested <svg> with omitted x/y under non-zero root viewBox origin or inside a transformed parent <g>", () => {
    const omittedOrigin = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="35.238 83.52 163.016 44.52" preserveAspectRatio="none">
  <svg width="100%" height="100%" viewBox="35.238 83.52 163.016 44.52" preserveAspectRatio="none">
    <path id="p" d="M35.238,83.52 L198.254,83.52 L198.254,97.52 L35.238,97.52 Z"/>
  </svg>
</svg>`;
    const parsedA = parse(sliceSvgMarkup(omittedOrigin, "14 0 6.5 0", 326.032, 267.12));
    const rootsA = Array.isArray(parsedA) ? parsedA : parsedA ? [parsedA] : [];
    const svgsA = findAll(rootsA, (el) => el.tagName.toLowerCase() === "svg");
    expect(svgsA[1]!.attributes["viewBox"]).toBe("35.238 83.52 163.016 44.52");

    const transformedParent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 44" preserveAspectRatio="none">
  <g transform="translate(10, 20)">
    <svg x="0" y="0" width="100%" height="100%" viewBox="0 0 160 44" preserveAspectRatio="none">
      <path id="p" d="M0,0 L160,0 L160,14 L0,14 Z"/>
    </svg>
  </g>
</svg>`;
    const parsedB = parse(sliceSvgMarkup(transformedParent, "14 0 6.5 0", 320, 264));
    const rootsB = Array.isArray(parsedB) ? parsedB : parsedB ? [parsedB] : [];
    const svgsB = findAll(rootsB, (el) => el.tagName.toLowerCase() === "svg");
    expect(svgsB[1]!.attributes["viewBox"]).toBe("0 0 160 44");
  });
});
