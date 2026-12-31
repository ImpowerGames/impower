import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";

function findUp(rel: string): string {
  let dir = resolve(process.cwd());
  for (;;) {
    const candidate = join(dir, rel);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`could not find ${rel}`);
    dir = parent;
  }
}

const GRAMMAR = readFileSync(
  findUp(join("packages", "sparkdown", "language", "sparkdown.language-grammar.json")),
  "utf8",
);
const DOM_RENDERER = readFileSync(
  findUp(
    join(
      "packages", "spark-engine", "src", "game", "modules", "ui", "reactive",
      "SparkleDomRenderer.ts",
    ),
  ),
  "utf8",
);

function tableKeys(pattern: RegExp): string[] {
  const m = pattern.exec(DOM_RENDERER);
  if (!m) return [];
  return [...m[1]!.matchAll(/^\s*([a-z_]+):/gm)].map((x) => x[1]!);
}

function grammarBuiltins(): string[] {
  const match: string = JSON.parse(GRAMMAR).repository.BuiltinComponentName.match;
  const m = /\(\?:([a-z0-9_]+(?:\|[a-z0-9_]+)+)\)/.exec(match);
  if (!m) throw new Error("builtin-name alternation not found in grammar");
  return m[1]!.split("|");
}

describe("builtin element names are highlighted", () => {
  const declared = new Set(grammarBuiltins());

  test.each([
    ...tableKeys(/const ELEMENT_TAGS: Record<string, string> =[^{]*\{([\s\S]*?)\n\};/),
    ...tableKeys(/const INPUT_WIDGETS[^{]*\{([\s\S]*?)\n\};/),
  ])("`%s` is in the grammar's builtin list", (tag) => {
    expect(
      declared.has(tag),
      `\`${tag}\` is a builtin element but the grammar will not highlight it`,
    ).toBe(true);
  });

  test("renamed builtins are not left behind", () => {
    for (const gone of ["disclosure", "disclosure_label", "accordion"]) {
      expect(
        declared.has(gone),
        `\`${gone}\` no longer exists but is still highlighted as a builtin`,
      ).toBe(false);
    }
  });

  test("longer names precede the shorter names they prefix", () => {
    const list = grammarBuiltins();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const earlier = list[i]!;
        const later = list[j]!;
        expect(
          later.startsWith(earlier),
          `"${earlier}" precedes "${later}", so "${later}" can never match`,
        ).toBe(false);
      }
    }
  });
});
