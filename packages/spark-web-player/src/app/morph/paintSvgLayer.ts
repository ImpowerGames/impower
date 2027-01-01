import { readAlpha, readColor } from "../../../../sparkdown/src/morph/color";
import { inlineDeclarations, unreadableStyle, type Element } from "../../../../sparkdown/src/morph/svgDocument";
import { parseTransform, type Affine } from "../../../../sparkdown/src/morph/affine";
import { parse } from "../../../../sparkdown/src/txml/txml";
import type { SvgLayerRaster } from "./svgLayerFile";

export type SvgLayerPainter = (text: string, width: number, height: number, doc: Document) => SvgLayerRaster | undefined;

interface Look {
  fill: string;
  "fill-opacity": string;
  "fill-rule": string;
  visibility: string;
}

interface Shape {
  d: string;
  matrices: Affine[];
  color: string;
  alpha: number;
  rule: CanvasFillRule;
}

type ViewBox = [number, number, number, number];

const INITIAL: Look = { fill: "#000", "fill-opacity": "1", "fill-rule": "nonzero", visibility: "visible" };

const LOOKS = Object.keys(INITIAL) as (keyof Look)[];

const UNPAINTED = new Set(["title", "desc", "metadata"]);

const INERT = /^(?:id|class|role|version|baseprofile|d|xml:.*|xmlns.*|data-.*|aria-.*|clip-rule|stroke-.*)$/;

const PLACING = new Set(["x", "y", "width", "height", "viewbox", "preserveaspectratio"]);

function viewBoxOf(svg: Element): ViewBox | undefined {
  if (svg.attributes["preserveAspectRatio"]?.trim() !== "none") return undefined;
  const box = (svg.attributes["viewBox"] ?? "").trim().split(/[\s,]+/).map(Number);
  return box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0 ? (box as ViewBox) : undefined;
}

function fills(svg: Element, outer: ViewBox): boolean {
  const { x = "0", y = "0", width = "100%", height = "100%" } = svg.attributes;
  const box = viewBoxOf(svg);
  return width === "100%" && height === "100%" && Number(x) === outer[0] && Number(y) === outer[1] && !!box && box.every((value, i) => value === outer[i]);
}

function propertiesOf(element: Element): Map<string, string> | undefined {
  if (unreadableStyle(element) !== undefined) return undefined;
  const declared = inlineDeclarations(element);
  if (!declared) return undefined;
  const svg = element.tagName.toLowerCase() === "svg";
  const properties = new Map<string, string>();
  for (const [name, value] of Object.entries(element.attributes)) {
    const key = name.toLowerCase();
    if (key === "style" || INERT.test(key) || (svg && PLACING.has(key))) continue;
    properties.set(key, String(value).trim());
  }
  for (const important of [false, true]) {
    for (const one of declared) if (one.important === important && !INERT.test(one.name)) properties.set(one.name, one.value);
  }
  return properties;
}

function readShapes(element: Element, inherited: Look, outer: Affine[], box: ViewBox, shapes: Shape[]): boolean {
  const properties = propertiesOf(element);
  if (!properties) return false;
  const look = { ...inherited };
  for (const name of LOOKS) {
    const value = properties.get(name);
    if (value !== undefined) look[name] = value;
    properties.delete(name);
  }
  const display = properties.get("display");
  const opacity = properties.get("opacity");
  const transform = properties.get("transform");
  const stroke = properties.get("stroke");
  for (const read of ["display", "opacity", "transform", "stroke"]) properties.delete(read);
  if (display === "none") return true;
  const own = parseTransform(transform);
  const alpha = opacity === undefined ? 1 : readAlpha(opacity);
  if (properties.size > 0 || (stroke !== undefined && stroke !== "none") || !own || alpha === undefined) return false;
  const matrices = transform ? [...outer, own] : outer;
  if (element.tagName.toLowerCase() !== "path") return alpha === 1 && readChildren(element, look, matrices, box, shapes);
  if (look.fill === "none" || look.visibility !== "visible") return true;
  const filled = readAlpha(look["fill-opacity"]);
  const rule = look["fill-rule"];
  if (filled === undefined || readColor(look.fill)?.kind !== "color" || (rule !== "nonzero" && rule !== "evenodd")) return false;
  shapes.push({ d: element.attributes["d"] ?? "", matrices, color: look.fill, alpha: alpha * filled, rule });
  return true;
}

function readChildren(element: Element, look: Look, matrices: Affine[], box: ViewBox, shapes: Shape[]): boolean {
  return element.children.every((child) => {
    if (!child || typeof child !== "object") return true;
    const tag = child.tagName.toLowerCase();
    if (UNPAINTED.has(tag)) return true;
    if (tag !== "g" && tag !== "path" && !(tag === "svg" && fills(child, box))) return false;
    return readShapes(child, look, matrices, box, shapes);
  });
}

export const browserSvgLayerPainter: SvgLayerPainter = (text, width, height, doc) => {
  const Path = doc.defaultView?.Path2D;
  if (!Path) return undefined;
  const parsed = parse(text);
  const root = (Array.isArray(parsed) ? parsed : [parsed]).find((node): node is Element => !!node && typeof node === "object" && node.tagName.toLowerCase() === "svg");
  const box = root && viewBoxOf(root);
  const shapes: Shape[] = [];
  if (!root || !box || !readShapes(root, INITIAL, [], box, shapes)) return undefined;
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const [left, top, across, down] = box;
  for (const { d, matrices, color, alpha, rule } of shapes) {
    context.setTransform(width / across, 0, 0, height / down, (-left * width) / across, (-top * height) / down);
    for (const matrix of matrices) context.transform(...matrix);
    context.globalAlpha = alpha;
    context.fillStyle = color;
    context.fill(new Path(d), rule);
  }
  return {
    image: canvas,
    release: () => {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
};
