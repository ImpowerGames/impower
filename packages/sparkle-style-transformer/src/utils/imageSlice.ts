import { resolveCustomPropertyNames } from "./resolveCustomPropertyNames";

export type ImageSliceUnit = "number" | "%";

export interface ImageSliceEdge {
  value: number;
  unit: ImageSliceUnit;
}

export interface ImageSliceSpec {
  top: ImageSliceEdge;
  right: ImageSliceEdge;
  bottom: ImageSliceEdge;
  left: ImageSliceEdge;
}

export type ImageSliceParseResult =
  | { kind: "none" }
  | { kind: "slice"; spec: ImageSliceSpec; normalized: string }
  | { kind: "invalid"; reason: "empty" | "count" | "negative" | "unit" | "token" | "unquoted"; token?: string };

export interface ResolvedImageSliceBands {
  srcW: number;
  srcH: number;
  dstW: number;
  dstH: number;
  src: { top: number; right: number; bottom: number; left: number };
  dst: { top: number; right: number; bottom: number; left: number };
  scaleX: number;
  scaleY: number;
  targetVbW: number;
  targetVbH: number;
  vb: { top: number; right: number; bottom: number; left: number };
}

const VALID_TOKEN = /^(?:\d+(?:\.\d+)?|\.\d+)(%)?$/;
const NEGATIVE_TOKEN = /^-(?:\d+(?:\.\d+)?|\.\d+)(?:[a-z%]+)?$/i;
const UNIT_TOKEN = /^(?:\d+(?:\.\d+)?|\.\d+)([a-z]+)$/i;

const stripQuotes = (raw: string): string => {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

export const parseImageSliceValue = (raw: unknown): ImageSliceParseResult => {
  if (raw == null) {
    return { kind: "none" };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { kind: "invalid", reason: "token", token: String(raw) };
    }
    if (raw < 0) {
      return { kind: "invalid", reason: "negative", token: String(raw) };
    }
    const edge: ImageSliceEdge = { value: raw, unit: "number" };
    return {
      kind: "slice",
      spec: { top: edge, right: edge, bottom: edge, left: edge },
      normalized: String(raw),
    };
  }
  if (typeof raw !== "string") {
    return { kind: "invalid", reason: "token", token: String(raw) };
  }
  const text = stripQuotes(raw);
  if (!text) {
    return { kind: "invalid", reason: "empty" };
  }
  if (text.toLowerCase() === "none") {
    return { kind: "none" };
  }
  const tokens = text.split(/\s+/);
  if (tokens.length > 4) {
    return { kind: "invalid", reason: "count" };
  }
  const edges: ImageSliceEdge[] = [];
  for (const token of tokens) {
    const match = VALID_TOKEN.exec(token);
    if (!match) {
      if (NEGATIVE_TOKEN.test(token)) {
        return { kind: "invalid", reason: "negative", token };
      }
      if (UNIT_TOKEN.test(token)) {
        return { kind: "invalid", reason: "unit", token };
      }
      return { kind: "invalid", reason: "token", token };
    }
    const unit: ImageSliceUnit = match[1] === "%" ? "%" : "number";
    const value = Number(unit === "%" ? token.slice(0, -1) : token);
    if (!Number.isFinite(value) || value < 0) {
      return { kind: "invalid", reason: "token", token };
    }
    edges.push({ value, unit });
  }
  const [e0, e1, e2, e3] = edges as [
    ImageSliceEdge,
    ImageSliceEdge?,
    ImageSliceEdge?,
    ImageSliceEdge?,
  ];
  const top = e0;
  const right = e1 ?? e0;
  const bottom = e2 ?? e0;
  const left = e3 ?? e1 ?? e0;
  return {
    kind: "slice",
    spec: { top, right, bottom, left },
    normalized: tokens.join(" "),
  };
};

export const isActiveImageSlice = (spec: ImageSliceSpec): boolean =>
  spec.top.value > 0 ||
  spec.right.value > 0 ||
  spec.bottom.value > 0 ||
  spec.left.value > 0;

export const parseImageSlice = (raw: unknown): ImageSliceSpec | null => {
  const parsed = parseImageSliceValue(raw);
  if (parsed.kind !== "slice" || !isActiveImageSlice(parsed.spec)) {
    return null;
  }
  return parsed.spec;
};

export const formatImageSlice = (spec: ImageSliceSpec): string => {
  const edge = (e: ImageSliceEdge) => `${e.value}${e.unit === "%" ? "%" : ""}`;
  return `${edge(spec.top)} ${edge(spec.right)} ${edge(spec.bottom)} ${edge(spec.left)}`;
};

export type ImageSliceWithVarsResult =
  | ImageSliceParseResult
  | { kind: "var"; raw: string };

const replaceBalancedVarCalls = (text: string): { replaced: string; hasVar: boolean } | null => {
  let out = "";
  let i = 0;
  let hasVar = false;
  while (i < text.length) {
    if (/^var\(/i.test(text.slice(i, i + 4))) {
      if (i > 0 && !/\s/.test(text[i - 1]!)) return null;
      hasVar = true;
      let depth = 1;
      let j = i + 4;
      while (j < text.length && depth > 0) {
        const ch = text[j];
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        j++;
      }
      if (depth !== 0) return null;
      if (j < text.length && !/\s/.test(text[j]!)) return null;
      const inner = text.slice(i + 4, j - 1).trim();
      if (!inner.startsWith("--")) return null;
      out += "0";
      i = j;
    } else {
      out += text[i];
      i++;
    }
  }
  return { replaced: out, hasVar };
};

export const parseImageSliceWithVars = (raw: unknown): ImageSliceWithVarsResult => {
  if (typeof raw !== "string") {
    return parseImageSliceValue(raw);
  }
  const text = stripQuotes(raw);
  if (!text) {
    return { kind: "invalid", reason: "empty" };
  }
  if (/var\(/i.test(text)) {
    const resolved = resolveCustomPropertyNames(text);
    const substituted = replaceBalancedVarCalls(resolved);
    if (!substituted || !substituted.hasVar) {
      return { kind: "invalid", reason: "token", token: text };
    }
    const check = parseImageSliceValue(substituted.replaced);
    if (check.kind === "invalid") {
      return check;
    }
    return { kind: "var", raw: resolved };
  }
  return parseImageSliceValue(text);
};

export const getCssImageSlice = (value: string | number): string => {
  const parsed = parseImageSliceWithVars(value);
  if (parsed.kind === "var") {
    return parsed.raw;
  }
  if (parsed.kind === "slice") {
    return parsed.normalized;
  }
  return "none";
};

const edgeToSource = (edge: ImageSliceEdge, full: number): number =>
  edge.unit === "%" ? (edge.value / 100) * full : edge.value;

export const resolveImageSliceBands = (
  spec: ImageSliceSpec,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  intrinsicCss?: { width: number; height: number },
): ResolvedImageSliceBands | null => {
  if (!(srcW > 0 && srcH > 0 && dstW > 0 && dstH > 0)) {
    return null;
  }
  let top = Math.max(0, edgeToSource(spec.top, srcH));
  let bottom = Math.max(0, edgeToSource(spec.bottom, srcH));
  let left = Math.max(0, edgeToSource(spec.left, srcW));
  let right = Math.max(0, edgeToSource(spec.right, srcW));

  if (top + bottom > srcH) {
    const factor = srcH / (top + bottom);
    top *= factor;
    bottom *= factor;
  }
  if (left + right > srcW) {
    const factor = srcW / (left + right);
    left *= factor;
    right *= factor;
  }

  const sliceY = top + bottom > 0;
  const sliceX = left + right > 0;
  if (!sliceX && !sliceY) {
    return null;
  }

  let scaleX: number;
  let scaleY: number;
  if (sliceY && !sliceX) {
    const s = dstW / srcW;
    scaleX = s;
    scaleY = s;
  } else if (sliceX && !sliceY) {
    const s = dstH / srcH;
    scaleX = s;
    scaleY = s;
  } else {
    scaleX = intrinsicCss && intrinsicCss.width > 0 ? intrinsicCss.width / srcW : 1;
    scaleY = intrinsicCss && intrinsicCss.height > 0 ? intrinsicCss.height / srcH : 1;
  }

  let dstTop = top * scaleY;
  let dstBottom = bottom * scaleY;
  if (sliceY && (top + bottom >= srcH - 1e-6 || dstTop + dstBottom > dstH)) {
    const sum = dstTop + dstBottom;
    if (sum > 0) {
      const factor = dstH / sum;
      dstTop *= factor;
      dstBottom *= factor;
    }
  }

  let dstLeft = left * scaleX;
  let dstRight = right * scaleX;
  if (sliceX && (left + right >= srcW - 1e-6 || dstLeft + dstRight > dstW)) {
    const sum = dstLeft + dstRight;
    if (sum > 0) {
      const factor = dstW / sum;
      dstLeft *= factor;
      dstRight *= factor;
    }
  }

  const targetVbW = dstW / scaleX;
  const targetVbH = dstH / scaleY;

  return {
    srcW,
    srcH,
    dstW,
    dstH,
    src: { top, right, bottom, left },
    dst: { top: dstTop, right: dstRight, bottom: dstBottom, left: dstLeft },
    scaleX,
    scaleY,
    targetVbW,
    targetVbH,
    vb: {
      top: dstTop / scaleY,
      right: dstRight / scaleX,
      bottom: dstBottom / scaleY,
      left: dstLeft / scaleX,
    },
  };
};
