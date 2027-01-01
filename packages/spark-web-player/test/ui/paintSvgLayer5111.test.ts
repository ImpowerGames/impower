import { describe, expect, test } from "vitest";
import { browserSvgLayerPainter } from "../../src/app/morph/paintSvgLayer";
import { browserSvgLayerRasterizer } from "../../src/app/morph/svgLayerFile";

interface Filled {
  d: string;
  color: string;
  alpha: number;
  rule: string;
  matrices: number[][];
}

function page(hasPaths: boolean) {
  const filled: Filled[] = [];
  let matrices: number[][] = [];
  const context = {
    fillStyle: "",
    globalAlpha: 1,
    setTransform: (...matrix: number[]) => void (matrices = [matrix]),
    transform: (...matrix: number[]) => void matrices.push(matrix),
    fill: (path: { d: string }, rule: string) => void filled.push({ d: path.d, color: context.fillStyle, alpha: context.globalAlpha, rule, matrices }),
  };
  const canvas = { width: 0, height: 0, getContext: () => context };
  class Path2D {
    constructor(readonly d: string) {}
  }
  const doc = { defaultView: hasPaths ? { Path2D } : {}, createElement: () => canvas } as unknown as Document;
  return { doc, filled, canvas };
}

function paint(text: string, hasPaths = true) {
  const { doc, filled, canvas } = page(hasPaths);
  const raster = browserSvgLayerPainter(text, 320, 88, doc);
  return raster && { filled, canvas, raster };
}

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="176" viewBox="10 4 160 44" preserveAspectRatio="none">${body}</svg>`;

describe("a picture of plain filled paths is painted at once (#5111)", () => {
  test("paths keep their order, colour, opacity, rule and place in the view box", () => {
    const { filled, canvas, raster } = paint(
      svg(
        `<title>Box</title><g fill="#123456" transform="translate(3 4)"><path data-name="rim" d="M0 0Z"/><path d="M1 1Z" style="fill:#fff;fill-rule:evenodd" opacity="0.5" fill-opacity="0.5"/></g>` +
          `<path d="M2 2Z" fill="none"/><g display="none"><path d="M3 3Z"/></g><path d="M4 4Z"/>`,
      ),
    )!;
    const box = [2, 0, 0, 2, -20, -8];
    expect([canvas.width, canvas.height]).toEqual([320, 88]);
    expect(filled).toEqual([
      { d: "M0 0Z", color: "#123456", alpha: 1, rule: "nonzero", matrices: [box, [1, 0, 0, 1, 3, 4]] },
      { d: "M1 1Z", color: "#fff", alpha: 0.25, rule: "evenodd", matrices: [box, [1, 0, 0, 1, 3, 4]] },
      { d: "M4 4Z", color: "#000", alpha: 1, rule: "nonzero", matrices: [box] },
    ]);
    raster.release();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  test("a picture inside one of the same box is painted, and one placed elsewhere is not", () => {
    const inner = (x: number) => svg(`<svg x="${x}" y="4" width="100%" height="100%" viewBox="10 4 160 44" preserveAspectRatio="none"><path d="M5 5Z"/></svg>`);
    expect(paint(inner(10))!.filled.map(({ d }) => d)).toEqual(["M5 5Z"]);
    expect(paint(inner(0))).toBeUndefined();
  });

  test.each([
    ["a gradient", `<path d="M0 0Z" fill="url(#shine)"/>`],
    ["a stroke", `<path d="M0 0Z" stroke="#000"/>`],
    ["a style sheet", `<style>path{fill:red}</style><path d="M0 0Z"/>`],
    ["a group that fades as one", `<g opacity="0.5"><path d="M0 0Z"/></g>`],
    ["a clip", `<path d="M0 0Z" clip-path="url(#cut)"/>`],
    ["a filter in a style", `<path d="M0 0Z" style="filter:blur(2px)"/>`],
    ["a shape that is not a path", `<rect width="4" height="4"/>`],
    ["the colour of the text around it", `<path d="M0 0Z" fill="currentColor"/>`],
    ["a colour the page does not know", `<path d="M0 0Z" fill="notacolour"/>`],
    ["a visibility taken from around it", `<g visibility="inherit"><path d="M0 0Z"/></g>`],
    ["a visibility taken from around it in a style", `<path d="M0 0Z" style="visibility:inherit"/>`],
    ["a display the painter does not know", `<path d="M0 0Z" display="inherit"/>`],
    ["a transform in a style", `<path d="M0 0Z" style="transform:rotate(45)"/>`],
    ["a path in a style", `<path d="M0 0Z" style="d:none"/>`],
    ["an animated path", `<path d="M0 0Z"><animate attributeName="opacity" to="0" dur="1s"/></path>`],
    ["an attribute in capitals", `<path d="M0 0Z" FILL="#f00"/>`],
    ["a path written with a character reference", `<path d="M0 0&#10;Z"/>`],
    ["a style sheet inside a description", `<metadata><style>path{fill:red}</style></metadata><path d="M0 0Z"/>`],
    ["a picture inside a moved group", `<g transform="translate(50 0)"><svg x="10" y="4" width="100%" height="100%" viewBox="10 4 160 44" preserveAspectRatio="none"><path d="M0 0Z"/></svg></g>`],
  ])("%s is left to the browser's own drawing", (_what, body) => {
    expect(paint(svg(body))).toBeUndefined();
  });

  test("hidden and shown paths are told apart in any letter case", () => {
    const { filled } = paint(
      svg(
        `<path d="M0 0Z" display="NONE"/><path d="M1 1Z" style="display:None"/><path d="M2 2Z" visibility="HIDDEN"/><path d="M3 3Z" visibility="collapse"/>` +
          `<path d="M4 4Z" visibility="VISIBLE"/><g visibility="hidden"><path d="M5 5Z"/><path d="M6 6Z" visibility="visible"/></g><path d="M7 7Z" display="inline"/>`,
      ),
    )!;
    expect(filled.map(({ d }) => d)).toEqual(["M4 4Z", "M6 6Z", "M7 7Z"]);
  });

  test.each([`transform="translate(10 0)"`, `display="none"`])("a picture with %s on the whole of it is left to the browser's own drawing", (attribute) => {
    expect(paint(svg(`<path d="M0 0Z"/>`).replace("<svg ", `<svg ${attribute} `))).toBeUndefined();
  });

  test("every drawing of such a picture is painted, without waiting for the browser to read a file", async () => {
    const { doc, filled, canvas } = page(true);
    const raster = await browserSvgLayerRasterizer({ text: svg(`<path d="M6 6Z"/>`), viewBox: true }, { width: 640, height: 176 }, 320, 88, doc);
    expect(raster?.image).toBe(canvas);
    expect(filled.map(({ d }) => d)).toEqual(["M6 6Z"]);
  });

  test("a picture that keeps its proportions, and a page without paths, are left to the browser's own drawing", () => {
    expect(paint(`<svg viewBox="0 0 10 10"><path d="M0 0Z"/></svg>`)).toBeUndefined();
    expect(paint(svg(`<path d="M0 0Z"/>`), false)).toBeUndefined();
  });
});
