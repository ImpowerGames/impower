import type { CompiledLuaPattern, PatternSegment } from "../program/stdlib/LuaPatterns";

export interface PatternMatchResult {
  index: number;
  length: number;
  captures: (string | number | null)[];
}

export function executeLuaPattern(
  compiled: CompiledLuaPattern,
  input: string,
  start: number,
): PatternMatchResult | null {
  const startPos = Math.max(0, Math.min(start, input.length));

  if (compiled.segments.length === 1 && compiled.segments[0]!.kind === "regex") {
    const seg = compiled.segments[0] as Extract<PatternSegment, { kind: "regex" }>;
    return matchSingleRegex(
      seg,
      input,
      startPos,
      compiled.anchored,
      compiled.endAnchored,
    );
  }

  for (let p = startPos; p <= input.length; p++) {
    if (compiled.anchored && p > startPos) return null;
    const attempt = tryMatchSegmentsAt(compiled, input, p);
    if (attempt) {
      if (compiled.endAnchored && attempt.index + attempt.length !== input.length) {
        continue;
      }
      return attempt;
    }
  }
  return null;
}

function matchSingleRegex(
  seg: Extract<PatternSegment, { kind: "regex" }>,
  input: string,
  startPos: number,
  anchored: boolean,
  endAnchored: boolean,
): PatternMatchResult | null {
  let p = startPos;
  while (p <= input.length) {
    if (anchored && p > startPos) return null;
    seg.regex.lastIndex = p;
    const m = seg.regex.exec(input);
    if (m && m.index === p) {
      if (endAnchored && p + m[0].length !== input.length) {
        p++;
        continue;
      }
      const captures: (string | number | null)[] = [];
      for (let g = 1; g <= seg.captureKinds.length; g++) {
        if (seg.captureKinds[g - 1] === "position") {
          const idx = (m as any).indices?.[g];
          captures.push((idx ? idx[0] : 0) + 1);
        } else {
          captures.push(m[g] ?? null);
        }
      }
      return { index: p, length: m[0].length, captures };
    }
    p++;
  }
  return null;
}

function tryMatchSegmentsAt(
  compiled: CompiledLuaPattern,
  input: string,
  p: number,
): PatternMatchResult | null {
  let cursor = p;
  const captures: (string | number | null)[] = [];
  for (const seg of compiled.segments) {
    if (seg.kind === "regex") {
      seg.regex.lastIndex = cursor;
      const m = seg.regex.exec(input);
      if (!m || m.index !== cursor) return null;
      for (let g = 1; g <= seg.captureKinds.length; g++) {
        if (seg.captureKinds[g - 1] === "position") {
          const idx = (m as any).indices?.[g];
          captures.push((idx ? idx[0] : 0) + 1);
        } else {
          captures.push(m[g] ?? null);
        }
      }
      cursor += m[0].length;
    } else {
      if (input[cursor] !== seg.open) return null;
      let depth = 1;
      let j = cursor + 1;
      while (j < input.length && depth > 0) {
        const ch = input[j];
        if (ch === seg.close) depth--;
        else if (ch === seg.open) depth++;
        j++;
      }
      if (depth !== 0) return null;
      cursor = j;
    }
  }
  return { index: p, length: cursor - p, captures };
}
