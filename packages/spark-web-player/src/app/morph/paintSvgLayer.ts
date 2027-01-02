import { readAlpha, readColor } from "../../../../sparkdown/src/morph/color";
import { inlineDeclarations, unreadableStyle, type Element } from "../../../../sparkdown/src/morph/svgDocument";
import { parseTransform, type Affine } from "../../../../sparkdown/src/morph/affine";
import { parse, type Node } from "../../../../sparkdown/src/txml/txml";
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

type Appearance = "hidden" | { look: Look; shown: boolean; alpha: number; moved: Affine[] };

type ViewBox = [number, number, number, number];

const INITIAL: Look = { fill: "#000", "fill-opacity": "1", "fill-rule": "nonzero", visibility: "visible" };

const LOOKS = Object.keys(INITIAL) as (keyof Look)[];

const UNPAINTED = new Set(["title", "desc", "metadata"]);

const INERT = /^(?:id|class|role|version|baseProfile|d|xml:.*|xmlns.*|data-.*|aria-.*|clip-rule|stroke-.*)$/;

const INERT_STYLE = /^(?:clip-rule|stroke-.*)$/;

const PLACING = new Set(["x", "y", "width", "height", "viewBox", "preserveAspectRatio"]);

const STYLE_SHEET = /<(?:[\w.-]+:)?(?:style|link)[\s/>]|<\?xml-stylesheet/i;

const SHOWN = new Map([
  ["visible", true],
  ["hidden", false],
  ["collapse", false],
]);

const isElement = (node: Node): node is Element => !!node && typeof node === "object";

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
  const svg = element.tagName === "svg";
  const properties = new Map<string, string>();
  for (const [name, value] of Object.entries(element.attributes)) {
    if (name === "style" || INERT.test(name) || (svg && PLACING.has(name))) continue;
    properties.set(name, String(value).trim());
  }
  if (declared.some(({ name }) => name === "transform")) return undefined;
  for (const important of [false, true]) {
    for (const one of declared) if (one.important === important && !INERT_STYLE.test(one.name)) properties.set(one.name, one.value);
  }
  return properties;
}

function readAppearance(element: Element, inherited: Look): Appearance | undefined {
  const properties = propertiesOf(element);
  if (!properties) return undefined;
  const take = (name: string) => {
    const value = properties.get(name);
    properties.delete(name);
    return value;
  };
  const look = { ...inherited };
  for (const name of LOOKS) look[name] = take(name) ?? look[name];
  const display = (take("display") ?? "inline").toLowerCase();
  const opacity = take("opacity");
  const transform = take("transform");
  const stroke = take("stroke") ?? "none";
  if (display === "none") return element.tagName === "svg" ? undefined : "hidden";
  const shown = SHOWN.get(look.visibility.toLowerCase());
  const own = parseTransform(transform);
  const alpha = opacity === undefined ? 1 : readAlpha(opacity);
  if (display !== "inline" || stroke !== "none" || properties.size > 0) return undefined;
  if (shown === undefined || !own || alpha === undefined) return undefined;
  return { look, shown, alpha, moved: transform ? [own] : [] };
}

function readPath(element: Element, { look, shown, alpha }: Exclude<Appearance, "hidden">, matrices: Affine[], shapes: Shape[]): boolean {
  const d = element.attributes["d"] ?? "";
  if (d.includes("&") || element.children.some((child) => isElement(child) && !UNPAINTED.has(child.tagName))) return false;
  if (look.fill === "none" || !shown) return true;
  const filled = readAlpha(look["fill-opacity"]);
  const rule = look["fill-rule"];
  if (filled === undefined || readColor(look.fill)?.kind !== "color" || (rule !== "nonzero" && rule !== "evenodd")) return false;
  shapes.push({ d, matrices, color: look.fill, alpha: alpha * filled, rule });
  return true;
}

function readShapes(element: Element, inherited: Look, outer: Affine[], box: ViewBox, shapes: Shape[]): boolean {
  const appearance = readAppearance(element, inherited);
  if (appearance === undefined || appearance === "hidden") return appearance === "hidden";
  const matrices = [...outer, ...appearance.moved];
  if (element.tagName === "path") return readPath(element, appearance, matrices, shapes);
  if (element.tagName === "svg" && matrices.length > 0) return false;
  return appearance.alpha === 1 && readChildren(element, appearance.look, matrices, box, shapes);
}

function readChildren(element: Element, look: Look, matrices: Affine[], box: ViewBox, shapes: Shape[]): boolean {
  return element.children.every((child) => {
    if (!isElement(child)) return true;
    const tag = child.tagName;
    if (UNPAINTED.has(tag)) return true;
    if (tag !== "g" && tag !== "path" && !(tag === "svg" && fills(child, box))) return false;
    return readShapes(child, look, matrices, box, shapes);
  });
}

export const browserSvgLayerPainter: SvgLayerPainter = (text, width, height, doc) => {
  const Path = doc.defaultView?.Path2D;
  if (!Path || STYLE_SHEET.test(text)) return undefined;
  const parsed = parse(text);
  const root = (Array.isArray(parsed) ? parsed : [parsed]).find((node): node is Element => isElement(node) && node.tagName === "svg");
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
