import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";

export interface StyleImageConditions {
  showing?: string[];
  variant?: string[];
  speaker?: string[];
  reaches?: string[];
}

const SHOWING = /@showing\(\s*([_\p{L}][\p{L}\p{N}_-]*(?:@[\p{L}\p{N}_][\p{L}\p{N}_-]*)*)\s*\)/gu;

const LINE = /@(variant|speaker)\(([^()]*)\)/gu;

const NOT_ELEMENT = /@[\p{L}_-]+(?:\([^()]*\))?|#[^\s>+~,]*|\[[^\]]*\]|::?[\p{L}_-]+(?:\([^()]*\))?/gu;

const ELEMENT_WORD = /[_\p{L}][\p{L}\p{N}_-]*/gu;

export const selectorSubjects = (key: string): string[] =>
  key
    .replace(NOT_ELEMENT, " ")
    .split(",")
    .flatMap((part) => [...part.matchAll(ELEMENT_WORD)].map((m) => m[0]).slice(-1));

export const pathSubjects = (path: readonly string[]): string[] => {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const subjects = selectorSubjects(path[index]!);
    if (subjects.length > 0) return subjects;
  }
  return [];
};

export const collectInlineImages = (trees: readonly unknown[]): Set<string> => {
  const names = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    const props = node["props"];
    if (node["kind"] === "element" && typeof node["tag"] === "string" && props && typeof props === "object" && "image" in props) {
      names.add(node["tag"]);
    }
    for (const v of Object.values(node)) {
      if (v !== null && typeof v === "object") visit(v);
    }
  };
  visit(trees);
  return names;
};

export const collectStyleImages = (styles: Record<string, unknown> | undefined): Record<string, StyleImageConditions> => {
  const found: Record<string, StyleImageConditions> = {};
  for (const [name, style] of Object.entries(styles ?? {})) {
    if (name.startsWith("$") || !style || typeof style !== "object") continue;
    const showing = new Set<string>();
    const variant = new Set<string>();
    const speaker = new Set<string>();
    const reaches = new Set<string>();
    let sets = false;
    const visit = (block: Record<string, unknown>, path: string[]) => {
      for (const [key, value] of Object.entries(block)) {
        if (key.startsWith("$")) continue;
        if (value && typeof value === "object" && !Array.isArray(value)) {
          visit(value as Record<string, unknown>, [...path, key]);
        } else if (getSparklePropertyName(key) === "image") {
          sets = true;
          for (const step of path) {
            for (const match of step.matchAll(SHOWING)) showing.add(match[1]!);
            for (const match of step.matchAll(LINE)) {
              const values = match[2]!.split(/[\s,]+/).filter(Boolean);
              for (const v of values) (match[1] === "variant" ? variant : speaker).add(v);
            }
          }
          for (const subject of pathSubjects(path)) reaches.add(subject);
        }
      }
    };
    visit(style as Record<string, unknown>, []);
    if (!sets) continue;
    const entry: StyleImageConditions = {};
    if (showing.size) entry.showing = [...showing].sort();
    if (variant.size) entry.variant = [...variant].sort();
    if (speaker.size) entry.speaker = [...speaker].sort();
    if (reaches.size) entry.reaches = [...reaches].sort();
    found[name] = entry;
  }
  return found;
};
