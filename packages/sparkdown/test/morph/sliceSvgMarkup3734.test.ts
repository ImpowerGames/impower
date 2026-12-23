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

const rootOf = (svg: string): El => {
  const parsed = parse(svg);
  const roots = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  return findAll(roots, (el) => el.tagName.toLowerCase() === "svg")[0]!;
};

describe("sliceSvgMarkup vector 9-slicing (#3734)", () => {
  const UI_BOX_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="35.238 83.52 163.016 44.52" preserveAspectRatio="none">
  <path id="outer" d="M35.238,83.52 L198.254,83.52 L192.0,128.04 L41.5,128.04 Z" fill="#000"/>
  <path id="header" d="M35.238,83.52 L198.254,83.52 L196.4,96.844 L37.1,96.844 Z" fill="#fff"/>
  <path id="bottomRim" d="M42.4,121.77 L191.1,121.77 L192.0,128.04 L41.5,128.04 Z" fill="#ccc"/>
</svg>`;

  test("preserves top and bottom band heights on a ui_box-shaped trapezoid stretched 2x taller with zero diagonal kink", () => {
    const sliced = sliceSvgMarkup(UI_BOX_SVG, "13.5 0 6.5 0", 326.032, 178.08);
    const root = rootOf(sliced);
    expect(root.attributes["preserveAspectRatio"]).toBe("none");
    const vb = root.attributes["viewBox"]!.split(/\s+/).map(Number);
    expect(vb[0]).toBeCloseTo(35.238, 3);
    expect(vb[1]).toBeCloseTo(83.52, 3);
    expect(vb[2]).toBeCloseTo(163.016, 3);
    expect(vb[3]).toBeCloseTo(89.04, 3);

    const paths = new Map(
      findAll([root], (el) => el.tagName.toLowerCase() === "path").map((el) => [el.attributes["id"]!, el.attributes["d"]!]),
    );

    const outerSubpaths = parsePathData(paths.get("outer")!);
    expect(outerSubpaths).toHaveLength(1);
    expect(outerSubpaths[0]!.segments).toHaveLength(4);
    expect(paths.get("outer")).not.toContain("C");
    const outerYs = outerSubpaths[0]!.segments.map((s) => s.p0[1]);
    expect(outerYs[0]).toBeCloseTo(83.52, 3);
    expect(outerYs[1]).toBeCloseTo(83.52, 3);
    expect(outerYs[2]).toBeCloseTo(83.52 + 89.04, 3);
    expect(outerYs[3]).toBeCloseTo(83.52 + 89.04, 3);

    const headerSubpaths = parsePathData(paths.get("header")!);
    const headerYs = headerSubpaths[0]!.segments.map((s) => s.p0[1]);
    expect(headerYs[0]).toBeCloseTo(83.52, 3);
    expect(headerYs[2]).toBeCloseTo(96.844, 3);

    const rimSubpaths = parsePathData(paths.get("bottomRim")!);
    const rimYs = rimSubpaths[0]!.segments.map((s) => s.p0[1]);
    const rimHeight = rimYs[2]! - rimYs[0]!;
    expect(rimHeight).toBeCloseTo(128.04 - 121.77, 3);
    expect(rimYs[2]).toBeCloseTo(83.52 + 89.04, 3);
  });

  test("horizontal-only slicing pins left and right endcaps while stretching middle horizontally", () => {
    const pill = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40">
  <path id="capL" d="M0,0 L15,0 L15,40 L0,40 Z"/>
  <path id="capR" d="M85,0 L100,0 L100,40 L85,40 Z"/>
  <path id="body" d="M0,0 L100,0 L100,40 L0,40 Z"/>
</svg>`;
    const sliced = sliceSvgMarkup(pill, "0 15 0 15", 600, 80);
    const root = rootOf(sliced);
    expect(root.attributes["viewBox"]).toBe("0 0 300 40");
    const paths = new Map(
      findAll([root], (el) => el.tagName.toLowerCase() === "path").map((el) => [el.attributes["id"]!, parsePathData(el.attributes["d"]!)[0]!]),
    );
    expect(paths.get("capL")!.segments[1]!.p0[0]).toBeCloseTo(15, 3);
    expect(paths.get("capR")!.segments[0]!.p0[0]).toBeCloseTo(285, 3);
    expect(paths.get("capR")!.segments[1]!.p0[0]).toBeCloseTo(300, 3);
  });

  test("4-sided 9-slice pins corners at 1:1 and remaps cubic Bezier curves and basic shapes", () => {
    const panel = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect id="r" x="10" y="10" width="80" height="80"/>
  <polygon id="poly" points="20,10 80,10 90,90 10,90"/>
  <path id="curve" d="M10,20 C10,10 90,10 90,20 L90,80 C90,90 10,90 10,80 Z"/>
</svg>`;
    const sliced = sliceSvgMarkup(panel, "20", 300, 200);
    const root = rootOf(sliced);
    expect(root.attributes["viewBox"]).toBe("0 0 300 200");
    const byId = new Map(
      findAll([root], (el) => Boolean(el.attributes["id"])).map((el) => [el.attributes["id"]!, el]),
    );

    expect(byId.get("r")!.tagName).toBe("path");
    const rectPts = parsePathData(byId.get("r")!.attributes["d"]!)[0]!.segments.map((s) => s.p0);
    expect(rectPts[0]).toEqual([10, 10]);
    expect(rectPts[1]).toEqual([290, 10]);
    expect(rectPts[2]).toEqual([290, 190]);
    expect(rectPts[3]).toEqual([10, 190]);

    expect(byId.get("poly")!.tagName).toBe("path");
    const polyPts = parsePathData(byId.get("poly")!.attributes["d"]!)[0]!.segments.map((s) => s.p0);
    expect(polyPts[0]).toEqual([20, 10]);
    expect(polyPts[1]).toEqual([280, 10]);
    expect(polyPts[2]).toEqual([290, 190]);
    expect(polyPts[3]).toEqual([10, 190]);

    const curveSegs = parsePathData(byId.get("curve")!.attributes["d"]!)[0]!.segments;
    expect(curveSegs[0]!.p0).toEqual([10, 20]);
    expect(curveSegs[0]!.c1).toEqual([10, 10]);
    expect(curveSegs[0]!.c2).toEqual([290, 10]);
    expect(curveSegs[0]!.p1).toEqual([290, 20]);
    expect(curveSegs[2]!.p0).toEqual([290, 180]);
    expect(curveSegs[2]!.c1).toEqual([290, 190]);
    expect(curveSegs[2]!.c2).toEqual([10, 190]);
    expect(curveSegs[2]!.p1).toEqual([10, 180]);
  });

  test("remaps clipPath, nested transforms, and userSpaceOnUse gradients consistently", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs>
    <clipPath id="rootClip"><rect id="rootClipRect" x="5" y="10" width="90" height="80"/></clipPath>
    <clipPath id="shiftedClip"><rect id="shiftedClipRect" x="5" y="10" width="90" height="80"/></clipPath>
    <clipPath id="obbClip" clipPathUnits="objectBoundingBox"><rect id="obbRect" x="0" y="0" width="1" height="1"/></clipPath>
    <linearGradient id="grad" gradientUnits="userSpaceOnUse" x1="0" y1="10" x2="0" y2="90"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
    <linearGradient id="obbGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
    <radialGradient id="rad" gradientUnits="userSpaceOnUse" cx="50" cy="90" r="10"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>
  </defs>
  <path id="rootShape" d="M0,0 L100,0 L100,100 L0,100 Z" clip-path="url(#rootClip)" fill="url(#grad)"/>
  <g transform="translate(10, 20)">
    <path id="shifted" d="M0,0 L80,0 L80,70 L0,70 Z" clip-path="url(#shiftedClip)"/>
  </g>
</svg>`;
    const sliced = sliceSvgMarkup(svg, "20 0 20 0", 100, 200);
    const root = rootOf(sliced);
    const byId = new Map(
      findAll([root], (el) => Boolean(el.attributes["id"])).map((el) => [el.attributes["id"]!, el]),
    );

    const shiftedPts = parsePathData(byId.get("shifted")!.attributes["d"]!)[0]!.segments.map((s) => s.p0);
    expect(shiftedPts[0]![1] + 20).toBeCloseTo(20, 3);
    expect(shiftedPts[2]![1] + 20).toBeCloseTo(190, 3);

    const rootClipPts = parsePathData(byId.get("rootClipRect")!.attributes["d"]!)[0]!.segments.map((s) => s.p0);
    expect(rootClipPts[0]![1]).toBeCloseTo(10, 3);
    expect(rootClipPts[2]![1]).toBeCloseTo(190, 3);

    const shiftedClipPts = parsePathData(byId.get("shiftedClipRect")!.attributes["d"]!)[0]!.segments.map((s) => s.p0);
    expect(shiftedClipPts[0]![1] + 20).toBeCloseTo(46.6667, 3);
    expect(shiftedClipPts[2]![1] + 20).toBeCloseTo(210, 3);

    expect(byId.get("obbRect")!.tagName).toBe("rect");
    expect(byId.get("obbRect")!.attributes["height"]).toBe("1");

    expect(Number(byId.get("grad")!.attributes["y1"])).toBeCloseTo(10, 3);
    expect(Number(byId.get("grad")!.attributes["y2"])).toBeCloseTo(190, 3);
    expect(byId.get("obbGrad")!.attributes["y2"]).toBe("1");
    expect(Number(byId.get("rad")!.attributes["cy"])).toBeCloseTo(190, 3);
  });

  test("shrinks proportionally on underflow without inverting coordinates", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <path id="p" d="M0,0 L100,0 L100,30 L100,70 L100,100 L0,100 Z"/>
</svg>`;
    const sliced = sliceSvgMarkup(svg, "30 0 30 0", 100, 40);
    const root = rootOf(sliced);
    expect(root.attributes["viewBox"]).toBe("0 0 100 40");
    const segs = parsePathData(
      findAll([root], (el) => el.attributes["id"] === "p")[0]!.attributes["d"]!,
    )[0]!.segments;
    const ys = segs.map((s) => s.p0[1]);
    expect(ys[0]).toBeCloseTo(0, 3);
    expect(ys[2]).toBeCloseTo(20, 3);
    expect(ys[3]).toBeCloseTo(20, 3);
    expect(ys[4]).toBeCloseTo(40, 3);

    const splitSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
      <path id="left" d="M0,0 L48,0 L48,96 L0,96 Z" />
      <path id="right" d="M48,0 L96,0 L96,96 L48,96 Z" />
    </svg>`;
    const fullRoot = rootOf(sliceSvgMarkup(splitSvg, "60%", 600, 100));
    const leftSegs = parsePathData(
      findAll([fullRoot], (el) => el.attributes["id"] === "left")[0]!.attributes["d"]!,
    )[0]!.segments;
    const rightSegs = parsePathData(
      findAll([fullRoot], (el) => el.attributes["id"] === "right")[0]!.attributes["d"]!,
    )[0]!.segments;
    expect(leftSegs[1]!.p0[0]).toBeCloseTo(300, 2);
    expect(rightSegs[0]!.p0[0]).toBeCloseTo(300, 2);
    expect(rightSegs[1]!.p0[0]).toBeCloseTo(600, 2);
  });

  test("resolves percentage shape attributes, skips conflicting shared resource spaces, and recurses into mask gradients", () => {
    const pctSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
      <defs>
        <clipPath id="sharedClip"><rect id="sc" x="10" y="10" width="20" height="20"/></clipPath>
        <mask id="m1">
          <linearGradient id="mg" gradientUnits="userSpaceOnUse" x1="0" y1="10" x2="0" y2="90"/>
          <rect id="mr" x="0" y="0" width="100%" height="100%" fill="url(#mg)"/>
        </mask>
      </defs>
      <rect id="bg" width="100%" height="100%" fill="#000"/>
      <g transform="translate(10, 20)" clip-path="url(#sharedClip)"><rect x="0" y="0" width="10" height="10"/></g>
      <g transform="translate(50, 60)" clip-path="url(#sharedClip)"><rect x="0" y="0" width="10" height="10"/></g>
    </svg>`;
    const root = rootOf(sliceSvgMarkup(pctSvg, "10 0 10 0", 200, 200));
    const bgSegs = parsePathData(
      findAll([root], (el) => el.attributes["id"] === "bg")[0]!.attributes["d"]!,
    )[0]!.segments;
    const xs = bgSegs.map((s) => s.p0[0]);
    const ys = bgSegs.map((s) => s.p0[1]);
    expect(Math.min(...xs)).toBeCloseTo(0, 3);
    expect(Math.max(...xs)).toBeCloseTo(200, 3);
    expect(Math.min(...ys)).toBeCloseTo(0, 3);
    expect(Math.max(...ys)).toBeCloseTo(200, 3);

    const sharedRect = findAll([root], (el) => el.attributes["id"] === "sc")[0]!;
    expect(sharedRect.tagName.toLowerCase()).toBe("rect");
    expect(sharedRect.attributes["y"]).toBe("10");

    const maskGrad = findAll([root], (el) => el.attributes["id"] === "mg")[0]!;
    expect(Number(maskGrad.attributes["y1"])).toBeCloseTo(10, 3);
    expect(Number(maskGrad.attributes["y2"])).toBeCloseTo(190, 3);

    const cssTransformSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <defs>
        <linearGradient id="baseG" gradientUnits="userSpaceOnUse" gradientTransform="translate(0, 10)"/>
        <linearGradient id="childG" href="#baseG" x1="0" y1="0" x2="0" y2="80"/>
      </defs>
      <path id="cssT" transform-origin="50 50" transform="rotate(45)" d="M0,10 L100,90"/>
      <g style="transform: translate(10px, 20px)"><path id="cssChild" d="M0,10 L100,90"/></g>
    </svg>`;
    const cssRoot = rootOf(sliceSvgMarkup(cssTransformSvg, "10 0 10 0", 100, 200));
    expect(findAll([cssRoot], (el) => el.attributes["id"] === "cssT")[0]!.attributes["d"]).toBe("M0,10 L100,90");
    expect(findAll([cssRoot], (el) => el.attributes["id"] === "cssChild")[0]!.attributes["d"]).toBe("M0,10 L100,90");
    const childGrad = findAll([cssRoot], (el) => el.attributes["id"] === "childG")[0]!;
    expect(Number(childGrad.attributes["y1"])).toBeCloseTo(0, 3);
    expect(Number(childGrad.attributes["y2"])).toBeCloseTo(180, 3);
  });

  test("is a no-op for none, all-zero slices, or matching aspect dimensions", () => {
    expect(sliceSvgMarkup(UI_BOX_SVG, "none", 326.032, 178.08)).toBe(UI_BOX_SVG);
    expect(sliceSvgMarkup(UI_BOX_SVG, "0", 326.032, 178.08)).toBe(UI_BOX_SVG);
    expect(sliceSvgMarkup(UI_BOX_SVG, "0 0 0 0", 326.032, 178.08)).toBe(UI_BOX_SVG);
    expect(sliceSvgMarkup(UI_BOX_SVG, "0%", 326.032, 178.08)).toBe(UI_BOX_SVG);
    expect(sliceSvgMarkup(UI_BOX_SVG, "13.5 0 6.5 0", 326.032, 89.04)).toBe(UI_BOX_SVG);
  });
});
