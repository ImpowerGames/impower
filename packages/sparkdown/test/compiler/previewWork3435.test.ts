import type { SyntaxNode, Tree } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { findKeywordNodes } from "../../src/compiler/utils/findKeywordNodes";
import { blinkScript, portrait } from "../morph/fixtures";

const URI = "file:///main.sd";

const SCRIPT = `${blinkScript()}
[[bunny]]
[[bunny:eyes.closed]]
`;

const session = (text: string, options: { skipValidation?: boolean } = {}) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...(options.skipValidation ? { skipValidation: true } : {}),
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: "file:///bunny.svg", type: "image", name: "bunny", ext: "svg", data: portrait() },
    ],
  } as never);
  const compile = () => compiler.compile({ textDocument: { uri: URI } }).program;
  let version = 1;
  const append = (line: string) => {
    const lines = text.split("\n");
    const end = { line: lines.length - 1, character: lines.at(-1)!.length };
    text += line;
    version += 1;
    compiler.updateDocument({
      textDocument: { uri: URI, version },
      contentChanges: [{ range: { start: end, end }, text: line }],
    } as never);
  };
  return { compiler, compile, append };
};

const walked = (tree: Tree, matches: (node: SyntaxNode) => boolean) => {
  const nodes: string[] = [];
  tree.iterate({
    enter: (ref) => {
      if (!matches(ref.node)) return undefined;
      nodes.push(`${ref.name}@${ref.from}-${ref.to}`);
      return false;
    },
  });
  return nodes;
};

describe("a compile after a new look keeps the work it did for the looks it already had (I-3435)", () => {
  test("a look added to the script leaves the morph references of the other looks as they were", () => {
    const { compile, append } = session(SCRIPT);
    const before = compile().morphs!;
    append("[[bunny:eyes.open]]\n");
    const after = compile().morphs!;
    expect(Object.keys(after.variants)).toContain("bunny:eyes.open");
    expect(after.variants["bunny"]).toBe(before.variants["bunny"]);
    expect(after.variants["bunny:eyes.closed"]).toBe(before.variants["bunny:eyes.closed"]);
  });

  test("a changed recipe gives every look new references", () => {
    const first = session(SCRIPT).compile().morphs!;
    const changed = session(`${blinkScript('  fallback = "cut"\n')}\n[[bunny]]\n[[bunny:eyes.closed]]\n`).compile().morphs!;
    expect(changed.variants["bunny"]![0]!.key).not.toBe(first.variants["bunny"]![0]!.key);
  });
});

describe("a host that skips validation does not walk the script for diagnostics it drops (I-3435)", () => {
  test("the scene structure is checked only when validating", () => {
    const validating = session(SCRIPT);
    validating.compile();
    expect(validating.compiler.validationWorkStats["openBlocks"]?.evaluated ?? 0).toBeGreaterThan(0);
    const skipping = session(SCRIPT, { skipValidation: true });
    skipping.compile();
    expect(skipping.compiler.validationWorkStats["openBlocks"]?.evaluated ?? 0).toBe(0);
  });
});

describe("finding declarations by their keyword finds what a walk of the whole tree finds (I-3435)", () => {
  const SOURCE = [
    'define morph.blink {\n  method = "bend"\n  keyframes {\n    (0%) { eyes { state = "open" } }\n    (100%) { eyes { state = "closed" } }\n  }\n}',
    "define character.hero {",
    '  name = "a morph, a style and a theme"',
    "}",
    "local stylish_theme = 1",
    "define config.ui {",
    '  screen_match_mode = "expand"',
    "}",
    "define style.card {",
    '  background_color = "black"',
    "}",
    "define theme.dusk {",
    '  color = "#112233"',
    "}",
    "scene start",
    "  A morph of styles, a theme, a stream of defines.",
    "  [[bunny]]",
    "end",
    "",
  ].join("\n");

  test("morphs, styles, themes and defines come back once each, outermost and in document order", () => {
    const { compiler, compile } = session(SOURCE);
    compile();
    const tree = compiler.documents.tree(URI)!;
    const matches = (node: SyntaxNode) => node.name === "LuauDefine";
    const found = findKeywordNodes(tree, SOURCE, ["morph", "style", "theme", "define"], matches).map(
      (node) => `${node.name}@${node.from}-${node.to}`,
    );
    expect(found).toEqual(walked(tree, matches));
    expect(found.map((entry) => entry.split("@")[0])).toEqual(["LuauDefine", "LuauDefine", "LuauDefine", "LuauDefine", "LuauDefine"]);
  });

  test("a declaration that is the whole document, with no newline after it, is found", () => {
    const text = 'define theme.dusk {\n  color = "#112233"\n}';
    const { compiler, compile } = session(text);
    compile();
    const tree = compiler.documents.tree(URI)!;
    const matches = (node: SyntaxNode) => node.name === "LuauDefine";
    const found = findKeywordNodes(tree, text, ["define"], matches).map((node) => `${node.name}@${node.from}-${node.to}`);
    expect(found).toEqual(walked(tree, matches));
    expect(found).toHaveLength(1);
  });
});
