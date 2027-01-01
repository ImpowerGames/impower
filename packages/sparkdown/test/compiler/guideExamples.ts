import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const GUIDE_DIR = join(__dirname, "../../docs/guide");

export const BRACE_CHAPTERS = [
  "Introduction.md",
  "Structure.md",
  "ControlFlow.md",
  "Components.md",
  "Widgets.md",
  "Layouts.md",
  "StyleProps.md",
  "AnimationTheme.md",
  "Loading.md",
];

export interface GuideExample {
  chapter: string;
  line: number;
  code: string;
}

export function guideChapters(): string[] {
  return readdirSync(GUIDE_DIR)
    .filter((f) => f.endsWith(".md"))
    .sort();
}

export function guideExamples(chapter: string): GuideExample[] {
  const lines = readFileSync(join(GUIDE_DIR, chapter), "utf8").split(/\r?\n/);
  const examples: GuideExample[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^(\s*)```sparkdown\s*$/.exec(lines[i]!);
    if (!open) continue;
    const body: string[] = [];
    let j = i + 1;
    while (j < lines.length && !/^\s*```\s*$/.test(lines[j]!)) {
      body.push(lines[j]!);
      j++;
    }
    const indent = Math.min(
      ...body
        .filter((l) => l.trim() !== "")
        .map((l) => /^ */.exec(l)![0].length),
    );
    const shared = Number.isFinite(indent) ? indent : 0;
    examples.push({
      chapter,
      line: i + 2,
      code: body.map((l) => l.slice(shared)).join("\n") + "\n",
    });
    i = j;
  }
  return examples;
}

const DECLARED = /^(?:layout|component) (\w+)/gm;
const STYLED = /^define style\.(\w+)/gm;
const RESTYLED = /^override style\.(\w+)/gm;

const namesIn = (code: string, written: RegExp): Set<string> => new Set([...code.matchAll(written)].map(([, name]) => name!));

export function withChapterLayouts(code: string, chapter: readonly string[]): string {
  const missing = (used: RegExp, written: RegExp): string[] => {
    const inChapter = namesIn(chapter.join("\n"), written);
    const here = namesIn(code, written);
    return [...namesIn(code, used)].filter((name) => inChapter.has(name) && !here.has(name));
  };
  const styles = missing(RESTYLED, STYLED).map((name) => `define style.${name} {\n}\n`).join("\n");
  const layouts = [...missing(STYLED, DECLARED), ...missing(RESTYLED, DECLARED)];
  return [...layouts.map((name) => `layout ${name} {\n  text "Hi"\n}\n`), styles, code].join("\n");
}

const TOP_LEVEL =
  /^(layout|component|style|animation|theme|store|scene|function|define|override|replace|morph|framing|run)\b/m;

export function isLayoutFragment(code: string): boolean {
  if (TOP_LEVEL.test(code)) return false;
  return !/^(\[\[|->|<-|---)/m.test(code);
}

const WRAP_OPEN = "layout guide_example {\n  box {\n";
const WRAP_CLOSE = "  }\n}\n";
const WRAP_INDENT = "    ";

export function wrapFragment(code: string): string {
  const body = code
    .replace(/\n$/, "")
    .split("\n")
    .map((l) => (l === "" ? l : `${WRAP_INDENT}${l}`))
    .join("\n");
  return `${WRAP_OPEN}${body}\n${WRAP_CLOSE}`;
}

export function unwrapFragment(wrapped: string): string | undefined {
  if (!wrapped.startsWith(WRAP_OPEN) || !wrapped.endsWith(`\n${WRAP_CLOSE}`)) {
    return undefined;
  }
  return (
    wrapped
      .slice(WRAP_OPEN.length, -WRAP_CLOSE.length - 1)
      .split("\n")
      .map((l) => (l.startsWith(WRAP_INDENT) ? l.slice(WRAP_INDENT.length) : l))
      .join("\n") + "\n"
  );
}

export function asScript(code: string): string {
  return isLayoutFragment(code) ? wrapFragment(code) : code;
}
