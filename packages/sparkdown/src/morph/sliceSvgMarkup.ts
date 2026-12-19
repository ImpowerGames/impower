import {
  serializePathData,
  type Cubic,
  type Point,
  type Subpath,
} from "@impower/spark-morph/src/index";
import {
  isActiveImageSlice,
  parseImageSlice,
  resolveImageSliceBands,
  type ImageSliceSpec,
} from "../../../sparkle-style-transformer/src/utils/imageSlice";
import { SVG_PX_PER_UNIT, SVG_RESOURCE_TAGS } from "../attributes/svg";
import { parse, type Node } from "../txml/txml";
import {
  applyPoint,
  IDENTITY,
  invert,
  isIdentity,
  multiply,
  parseTransform,
  type Affine,
} from "./affine";
import {
  convertToPath,
  hasCssTransform,
  isShape,
  localGeometry,
  referencedIds,
  serialize,
  unreadableGeometry,
  type Element,
} from "./svgDocument";

const ABSOLUTE_LENGTH =
  /^\s*\+?((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(px|in|cm|mm|q|pt|pc)?\s*$/i;

const SIGNED_LENGTH =
  /^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%|px|in|cm|mm|q|pt|pc)?\s*$/i;

const NUMERIC_COORD =
  /^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%)?\s*$/i;

const SHAPE_LENGTH_AXES: Readonly<Record<string, Readonly<Record<string, "x" | "y" | "diag">>>> = {
  rect: { x: "x", y: "y", width: "x", height: "y", rx: "x", ry: "y" },
  circle: { cx: "x", cy: "y", r: "diag" },
  ellipse: { cx: "x", cy: "y", rx: "x", ry: "y" },
  line: { x1: "x", y1: "y", x2: "x", y2: "y" },
};

const elementsOf = (children: Node[]): Element[] =>
  children.filter((c): c is Element => !!c && typeof c === "object");

const fmt = (n: number): string => {
  const rounded = Number(n.toFixed(4));
  return Object.is(rounded, -0) ? "0" : String(rounded);
};

const parseAbsoluteLength = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const match = ABSOLUTE_LENGTH.exec(value);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || !(amount > 0)) return undefined;
  const unit = (match[2] ?? "").toLowerCase();
  const scale = SVG_PX_PER_UNIT[unit];
  return scale === undefined ? undefined : amount * scale;
};

const parseViewBox = (
  value: string | undefined,
): { minX: number; minY: number; width: number; height: number } | undefined => {
  if (!value) return undefined;
  const parts = value.trim().split(/[\s,]+/).map(Number);
  if (
    parts.length !== 4 ||
    !parts.every(Number.isFinite) ||
    !(parts[2]! > 0) ||
    !(parts[3]! > 0)
  ) {
    return undefined;
  }
  return {
    minX: parts[0]!,
    minY: parts[1]!,
    width: parts[2]!,
    height: parts[3]!,
  };
};

export const mapAxis = (
  v: number,
  srcMin: number,
  srcLen: number,
  s0: number,
  s1: number,
  d0: number,
  d1: number,
  targetLen: number,
): number => {
  const u = v - srcMin;
  if (s0 === 0 && s1 === 0) {
    return srcMin + u * (targetLen / srcLen);
  }
  const srcMid = Math.max(0, srcLen - s0 - s1);
  const dstMid = Math.max(0, targetLen - d0 - d1);
  if (u <= s0) {
    if (s0 > 0) {
      return srcMin + u * (d0 / s0);
    }
    if (srcMid > 0) {
      return srcMin + u * (dstMid / srcMid);
    }
    if (s1 > 0) {
      return srcMin + u * (d1 / s1);
    }
    return srcMin;
  }
  if (u >= srcLen - s1) {
    if (s1 > 0) {
      return srcMin + (targetLen - d1) + (u - (srcLen - s1)) * (d1 / s1);
    }
    if (srcMid > 0) {
      return srcMin + d0 + (u - s0) * (dstMid / srcMid);
    }
    if (s0 > 0) {
      return srcMin + u * (d0 / s0);
    }
    return srcMin + targetLen;
  }
  return srcMin + d0 + ((u - s0) / srcMid) * dstMid;
};

const sameAffine = (a: Affine | null, b: Affine | null): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  for (let i = 0; i < 6; i++) {
    if (Math.abs(a[i]! - b[i]!) > 1e-9) return false;
  }
  return true;
};

const remapSubpaths = (
  subpaths: Subpath[],
  transformPoint: (p: Point) => Point,
): Subpath[] =>
  subpaths.map((subpath) => ({
    closed: subpath.closed,
    segments: subpath.segments.map(
      (seg): Cubic => ({
        p0: transformPoint(seg.p0),
        c1: transformPoint(seg.c1),
        c2: transformPoint(seg.c2),
        p1: transformPoint(seg.p1),
      }),
    ),
  }));

const normalizedShapeElement = (
  element: Element,
  srcBox: { minX: number; minY: number; width: number; height: number },
): Element | undefined => {
  const axes = SHAPE_LENGTH_AXES[element.tagName.toLowerCase()];
  if (!axes) {
    return unreadableGeometry(element) ? undefined : element;
  }
  let attrs: Record<string, string> | undefined;
  for (const [name, axis] of Object.entries(axes)) {
    const raw = element.attributes[name];
    if (raw === undefined) continue;
    const trimmed = raw.trim().toLowerCase();
    if ((name === "rx" || name === "ry") && trimmed === "auto") continue;
    const match = SIGNED_LENGTH.exec(raw);
    if (!match) return undefined;
    const unit = (match[2] ?? "").toLowerCase();
    if (unit === "" || unit === "px") continue;
    const num = Number(match[1]);
    if (!Number.isFinite(num)) return undefined;
    let resolved: number;
    if (unit === "%") {
      const ref =
        axis === "x"
          ? srcBox.width
          : axis === "y"
            ? srcBox.height
            : Math.hypot(srcBox.width, srcBox.height) / Math.SQRT2;
      resolved = (num / 100) * ref;
    } else {
      const scale = SVG_PX_PER_UNIT[unit];
      if (scale === undefined) return undefined;
      resolved = num * scale;
    }
    if (!attrs) attrs = { ...element.attributes };
    attrs[name] = String(resolved);
  }
  const candidate = attrs ? { ...element, attributes: attrs } : element;
  return unreadableGeometry(candidate) ? undefined : candidate;
};

const remapShape = (
  element: Element,
  matrix: Affine,
  srcBox: { minX: number; minY: number; width: number; height: number },
  mapPoint: (p: Point) => Point,
  visited: WeakSet<Element>,
): void => {
  if (visited.has(element)) return;
  const inv = isIdentity(matrix) ? IDENTITY : invert(matrix);
  if (!inv) return;
  const normalized = normalizedShapeElement(element, srcBox);
  if (!normalized) return;
  const subpaths = localGeometry(normalized);
  if (!subpaths || subpaths.length === 0) return;
  visited.add(element);
  const transformPoint = isIdentity(matrix)
    ? mapPoint
    : (p: Point): Point => applyPoint(inv, mapPoint(applyPoint(matrix, p)));
  const remapped = remapSubpaths(subpaths, transformPoint);
  convertToPath(element, serializePathData(remapped, 4));
};

const parseCoord = (
  value: string | undefined,
): { value: number; percent: boolean } | undefined => {
  if (value === undefined) return undefined;
  const match = NUMERIC_COORD.exec(value);
  if (!match) return undefined;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return undefined;
  return { value: n, percent: match[2] === "%" };
};

const effectiveGradientUnits = (
  element: Element,
  byId: Map<string, Element>,
): string => {
  const seen = new Set<Element>();
  let current: Element | undefined = element;
  while (current && !seen.has(current)) {
    seen.add(current);
    const units = current.attributes["gradientUnits"]?.trim();
    if (units) return units;
    const href =
      current.attributes["href"] ?? current.attributes["xlink:href"];
    if (!href?.startsWith("#")) break;
    current = byId.get(href.slice(1));
  }
  return "objectBoundingBox";
};

const effectiveGradientTransform = (
  element: Element,
  byId: Map<string, Element>,
): string | undefined => {
  const seen = new Set<Element>();
  let current: Element | undefined = element;
  while (current && !seen.has(current)) {
    seen.add(current);
    const value = current.attributes["gradientTransform"]?.trim();
    if (value) return value;
    const href =
      current.attributes["href"] ?? current.attributes["xlink:href"];
    if (!href?.startsWith("#")) break;
    current = byId.get(href.slice(1));
  }
  return undefined;
};

const remapGradient = (
  element: Element,
  tag: "lineargradient" | "radialgradient",
  base: Affine,
  srcBox: { minX: number; minY: number; width: number; height: number },
  mapPoint: (p: Point) => Point,
  byId: Map<string, Element>,
): void => {
  if (effectiveGradientUnits(element, byId) !== "userSpaceOnUse") return;
  const gradTransform = parseTransform(effectiveGradientTransform(element, byId));
  if (!gradTransform) return;
  const matrix = multiply(base, gradTransform);
  const inv = isIdentity(matrix) ? IDENTITY : invert(matrix);
  if (!inv) return;
  const ptMap = isIdentity(matrix)
    ? mapPoint
    : (p: Point): Point => applyPoint(inv, mapPoint(applyPoint(matrix, p)));
  const coupled = Math.abs(matrix[1]) > 1e-9 || Math.abs(matrix[2]) > 1e-9;

  const resolveAxis = (
    parsed: { value: number; percent: boolean } | undefined,
    min: number,
    len: number,
    fallback: number,
  ): number => {
    if (!parsed) return fallback;
    return parsed.percent ? min + (parsed.value / 100) * len : parsed.value;
  };

  if (tag === "lineargradient") {
    const x1 = parseCoord(element.attributes["x1"]);
    const y1 = parseCoord(element.attributes["y1"]);
    const x2 = parseCoord(element.attributes["x2"]);
    const y2 = parseCoord(element.attributes["y2"]);
    const hasNumeric =
      (x1 && !x1.percent) ||
      (y1 && !y1.percent) ||
      (x2 && !x2.percent) ||
      (y2 && !y2.percent);
    if (!hasNumeric) return;
    const p1 = ptMap([
      resolveAxis(x1, srcBox.minX, srcBox.width, srcBox.minX),
      resolveAxis(y1, srcBox.minY, srcBox.height, srcBox.minY),
    ]);
    const p2 = ptMap([
      resolveAxis(x2, srcBox.minX, srcBox.width, srcBox.minX + srcBox.width),
      resolveAxis(y2, srcBox.minY, srcBox.height, srcBox.minY),
    ]);
    if ((x1 && !x1.percent) || (coupled && y1 && !y1.percent)) {
      element.attributes["x1"] = fmt(p1[0]);
    }
    if ((y1 && !y1.percent) || (coupled && x1 && !x1.percent)) {
      element.attributes["y1"] = fmt(p1[1]);
    }
    if ((x2 && !x2.percent) || (coupled && y2 && !y2.percent)) {
      element.attributes["x2"] = fmt(p2[0]);
    }
    if ((y2 && !y2.percent) || (coupled && x2 && !x2.percent)) {
      element.attributes["y2"] = fmt(p2[1]);
    }
    return;
  }

  const cx = parseCoord(element.attributes["cx"]);
  const cy = parseCoord(element.attributes["cy"]);
  const r = parseCoord(element.attributes["r"]);
  const fx = parseCoord(element.attributes["fx"]);
  const fy = parseCoord(element.attributes["fy"]);
  const fr = parseCoord(element.attributes["fr"]);
  const hasNumeric =
    (cx && !cx.percent) ||
    (cy && !cy.percent) ||
    (r && !r.percent) ||
    (fx && !fx.percent) ||
    (fy && !fy.percent) ||
    (fr && !fr.percent);
  if (!hasNumeric) return;

  const cxVal = resolveAxis(
    cx,
    srcBox.minX,
    srcBox.width,
    srcBox.minX + srcBox.width / 2,
  );
  const cyVal = resolveAxis(
    cy,
    srcBox.minY,
    srcBox.height,
    srcBox.minY + srcBox.height / 2,
  );
  const center = ptMap([cxVal, cyVal]);
  if ((cx && !cx.percent) || (coupled && cy && !cy.percent)) {
    element.attributes["cx"] = fmt(center[0]);
  }
  if ((cy && !cy.percent) || (coupled && cx && !cx.percent)) {
    element.attributes["cy"] = fmt(center[1]);
  }

  if ((fx && !fx.percent) || (fy && !fy.percent)) {
    const fxVal = resolveAxis(fx, srcBox.minX, srcBox.width, cxVal);
    const fyVal = resolveAxis(fy, srcBox.minY, srcBox.height, cyVal);
    const focal = ptMap([fxVal, fyVal]);
    if ((fx && !fx.percent) || (coupled && fy && !fy.percent)) {
      element.attributes["fx"] = fmt(focal[0]);
    }
    if ((fy && !fy.percent) || (coupled && fx && !fx.percent)) {
      element.attributes["fy"] = fmt(focal[1]);
    }
  }

  const remapRadius = (
    coord: { value: number; percent: boolean } | undefined,
    attr: "r" | "fr",
  ) => {
    if (!coord || coord.percent || !(coord.value > 0)) return;
    const px = ptMap([cxVal + coord.value, cyVal]);
    const py = ptMap([cxVal, cyVal + coord.value]);
    const rx = Math.hypot(px[0] - center[0], px[1] - center[1]);
    const ry = Math.hypot(py[0] - center[0], py[1] - center[1]);
    const nr = rx > 0 && ry > 0 ? Math.sqrt(rx * ry) : Math.max(rx, ry);
    element.attributes[attr] = fmt(nr);
  };
  remapRadius(r, "r");
  remapRadius(fr, "fr");
};

export interface SvgSliceGeometry {
  srcBox: { minX: number; minY: number; width: number; height: number };
  intrinsicCss?: { width: number; height: number };
}

export function readSvgSliceGeometry(
  svgText: string,
  intrinsicCss?: { width: number; height: number },
): SvgSliceGeometry | undefined {
  const parsed = parse(svgText);
  const roots = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  const root = elementsOf(roots).find((e) => e.tagName.toLowerCase() === "svg");
  if (!root) return undefined;
  const rawWidth = parseAbsoluteLength(root.attributes["width"]);
  const rawHeight = parseAbsoluteLength(root.attributes["height"]);
  const viewBox = parseViewBox(root.attributes["viewBox"]);
  const srcBox =
    viewBox ??
    (rawWidth && rawHeight
      ? { minX: 0, minY: 0, width: rawWidth, height: rawHeight }
      : intrinsicCss && intrinsicCss.width > 0 && intrinsicCss.height > 0
        ? { minX: 0, minY: 0, width: intrinsicCss.width, height: intrinsicCss.height }
        : undefined);
  if (!srcBox) return undefined;
  const resolvedIntrinsic =
    intrinsicCss && intrinsicCss.width > 0 && intrinsicCss.height > 0
      ? intrinsicCss
      : rawWidth && rawHeight
        ? { width: rawWidth, height: rawHeight }
        : undefined;
  return { srcBox, ...(resolvedIntrinsic ? { intrinsicCss: resolvedIntrinsic } : {}) };
}

export function sliceSvgMarkup(
  svgText: string,
  slice: ImageSliceSpec | string | null | undefined,
  targetWidth: number,
  targetHeight: number,
  intrinsicCss?: { width: number; height: number },
): string {
  const spec =
    typeof slice === "string"
      ? parseImageSlice(slice)
      : slice && isActiveImageSlice(slice)
        ? slice
        : null;
  if (!spec || !(targetWidth > 0 && targetHeight > 0)) {
    return svgText;
  }

  const parsed = parse(svgText);
  const roots = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  const root = elementsOf(roots).find((e) => e.tagName.toLowerCase() === "svg");
  if (!root) {
    return svgText;
  }

  const rawWidth = parseAbsoluteLength(root.attributes["width"]);
  const rawHeight = parseAbsoluteLength(root.attributes["height"]);
  const viewBox = parseViewBox(root.attributes["viewBox"]);
  const srcBox =
    viewBox ??
    (rawWidth && rawHeight
      ? { minX: 0, minY: 0, width: rawWidth, height: rawHeight }
      : intrinsicCss && intrinsicCss.width > 0 && intrinsicCss.height > 0
        ? { minX: 0, minY: 0, width: intrinsicCss.width, height: intrinsicCss.height }
        : undefined);
  if (!srcBox) {
    return svgText;
  }

  const resolvedIntrinsic =
    intrinsicCss && intrinsicCss.width > 0 && intrinsicCss.height > 0
      ? intrinsicCss
      : rawWidth && rawHeight
        ? { width: rawWidth, height: rawHeight }
        : undefined;

  const bands = resolveImageSliceBands(
    spec,
    srcBox.width,
    srcBox.height,
    targetWidth,
    targetHeight,
    resolvedIntrinsic,
  );
  if (!bands) {
    return svgText;
  }

  if (
    Math.abs(bands.targetVbW - srcBox.width) <= 1e-4 &&
    Math.abs(bands.targetVbH - srcBox.height) <= 1e-4
  ) {
    return svgText;
  }

  const mapPoint = ([x, y]: Point): Point => [
    mapAxis(
      x,
      srcBox.minX,
      srcBox.width,
      bands.src.left,
      bands.src.right,
      bands.vb.left,
      bands.vb.right,
      bands.targetVbW,
    ),
    mapAxis(
      y,
      srcBox.minY,
      srcBox.height,
      bands.src.top,
      bands.src.bottom,
      bands.vb.top,
      bands.vb.bottom,
      bands.targetVbH,
    ),
  ];

  const byId = new Map<string, Element>();
  const indexIds = (element: Element) => {
    const id = element.attributes["id"];
    if (id !== undefined && !byId.has(id)) byId.set(id, element);
    for (const child of elementsOf(element.children)) indexIds(child);
  };
  indexIds(root);

  const refSpace = new Map<string, Affine | null>();
  const visited = new WeakSet<Element>();
  const matchedNestedSvgs: Element[] = [];

  const isSameSpaceNestedSvg = (element: Element, parentTransform: Affine | null): boolean => {
    if (!parentTransform || !isIdentity(parentTransform)) return false;
    if (hasCssTransform(element)) return false;
    const own = parseTransform(element.attributes["transform"]);
    if (!own || !isIdentity(own)) return false;
    const w = element.attributes["width"]?.trim();
    const h = element.attributes["height"]?.trim();
    if ((w !== undefined && w !== "100%") || (h !== undefined && h !== "100%")) return false;
    const xRaw = element.attributes["x"]?.trim();
    const yRaw = element.attributes["y"]?.trim();
    const x = xRaw === undefined ? 0 : Number(xRaw);
    const y = yRaw === undefined ? 0 : Number(yRaw);
    if (!Number.isFinite(x) || Math.abs(x - srcBox.minX) > 1e-4) return false;
    if (!Number.isFinite(y) || Math.abs(y - srcBox.minY) > 1e-4) return false;
    const vbAttr = element.attributes["viewBox"];
    if (vbAttr !== undefined) {
      const childVb = parseViewBox(vbAttr);
      if (
        !childVb ||
        Math.abs(childVb.minX - srcBox.minX) > 1e-4 ||
        Math.abs(childVb.minY - srcBox.minY) > 1e-4 ||
        Math.abs(childVb.width - srcBox.width) > 1e-4 ||
        Math.abs(childVb.height - srcBox.height) > 1e-4
      ) {
        return false;
      }
    }
    return true;
  };

  const recordRefs = (element: Element, matrix: Affine | null) => {
    for (const id of referencedIds(element)) {
      if (!refSpace.has(id)) {
        refSpace.set(id, matrix);
      } else if (!sameAffine(refSpace.get(id) ?? null, matrix)) {
        refSpace.set(id, null);
      }
    }
  };

  const walkDrawn = (element: Element, parentTransform: Affine | null) => {
    const tag = element.tagName.toLowerCase();
    if (element !== root && SVG_RESOURCE_TAGS.has(tag)) return;
    if (element !== root && tag === "svg") {
      if (!isSameSpaceNestedSvg(element, parentTransform)) return;
      recordRefs(element, parentTransform);
      matchedNestedSvgs.push(element);
      for (const child of elementsOf(element.children)) {
        walkDrawn(child, parentTransform);
      }
      return;
    }
    const own =
      element === root
        ? IDENTITY
        : hasCssTransform(element)
          ? null
          : parseTransform(element.attributes["transform"]);
    const matrix =
      parentTransform && own ? multiply(parentTransform, own) : null;
    if (element !== root) {
      recordRefs(element, matrix);
      if (isShape(element) && matrix) {
        remapShape(element, matrix, srcBox, mapPoint, visited);
      }
    }
    for (const child of elementsOf(element.children)) {
      walkDrawn(child, matrix);
    }
  };
  walkDrawn(root, IDENTITY);

  const walkResourceShapes = (element: Element, parentTransform: Affine | null) => {
    const tag = element.tagName.toLowerCase();
    if (tag === "svg") return;
    const own = hasCssTransform(element)
      ? null
      : parseTransform(element.attributes["transform"]);
    const matrix =
      parentTransform && own ? multiply(parentTransform, own) : null;
    if (isShape(element) && matrix) {
      remapShape(element, matrix, srcBox, mapPoint, visited);
    }
    for (const child of elementsOf(element.children)) {
      walkResourceShapes(child, matrix);
    }
  };

  const walkResources = (element: Element) => {
    const tag = element.tagName.toLowerCase();
    const id = element.attributes["id"];
    const ref = id !== undefined && refSpace.has(id) ? refSpace.get(id) : IDENTITY;
    if (tag === "clippath") {
      if (ref !== null) {
        const base = ref ?? IDENTITY;
        if ((element.attributes["clipPathUnits"] ?? "").trim() !== "objectBoundingBox") {
          const own = hasCssTransform(element)
      ? null
      : parseTransform(element.attributes["transform"]);
          const matrix = own ? multiply(base, own) : null;
          for (const child of elementsOf(element.children)) {
            walkResourceShapes(child, matrix);
          }
        }
      }
      for (const child of elementsOf(element.children)) {
        walkResources(child);
      }
      return;
    }
    if (tag === "mask") {
      if (ref !== null) {
        const base = ref ?? IDENTITY;
        if ((element.attributes["maskUnits"] ?? "").trim() === "userSpaceOnUse") {
          const inv = isIdentity(base) ? IDENTITY : invert(base);
          const mx = parseCoord(element.attributes["x"]);
          const my = parseCoord(element.attributes["y"]);
          const mw = parseCoord(element.attributes["width"]);
          const mh = parseCoord(element.attributes["height"]);
          if (
            inv &&
            mx &&
            !mx.percent &&
            my &&
            !my.percent &&
            mw &&
            !mw.percent &&
            mh &&
            !mh.percent
          ) {
            const ptMap = isIdentity(base)
              ? mapPoint
              : (p: Point): Point => applyPoint(inv, mapPoint(applyPoint(base, p)));
            const p0 = ptMap([mx.value, my.value]);
            const p1 = ptMap([mx.value + mw.value, my.value + mh.value]);
            element.attributes["x"] = fmt(Math.min(p0[0], p1[0]));
            element.attributes["y"] = fmt(Math.min(p0[1], p1[1]));
            element.attributes["width"] = fmt(Math.abs(p1[0] - p0[0]));
            element.attributes["height"] = fmt(Math.abs(p1[1] - p0[1]));
          }
        }
        if (
          (element.attributes["maskContentUnits"] ?? "").trim() !== "objectBoundingBox"
        ) {
          const own = hasCssTransform(element)
      ? null
      : parseTransform(element.attributes["transform"]);
          const matrix = own ? multiply(base, own) : null;
          for (const child of elementsOf(element.children)) {
            walkResourceShapes(child, matrix);
          }
        }
      }
      for (const child of elementsOf(element.children)) {
        walkResources(child);
      }
      return;
    }
    if (tag === "lineargradient" || tag === "radialgradient") {
      if (ref !== null) {
        remapGradient(element, tag, ref ?? IDENTITY, srcBox, mapPoint, byId);
      }
      return;
    }
    for (const child of elementsOf(element.children)) {
      walkResources(child);
    }
  };
  walkResources(root);

  const targetViewBox = `${fmt(srcBox.minX)} ${fmt(srcBox.minY)} ${fmt(bands.targetVbW)} ${fmt(bands.targetVbH)}`;
  root.attributes["viewBox"] = targetViewBox;
  root.attributes["preserveAspectRatio"] = "none";
  for (const nested of matchedNestedSvgs) {
    if (nested.attributes["viewBox"] !== undefined) {
      nested.attributes["viewBox"] = targetViewBox;
      nested.attributes["preserveAspectRatio"] = "none";
    }
  }
  if (rawWidth && rawHeight) {
    root.attributes["width"] = fmt(targetWidth);
    root.attributes["height"] = fmt(targetHeight);
  }

  return serialize(root);
}
