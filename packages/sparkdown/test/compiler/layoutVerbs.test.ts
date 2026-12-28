import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LAYOUT_VERBS,
  LayoutVerb,
  isLayoutVerb,
} from "../../language/sparkdown.layout-verbs";
import { findUp, readGrammarSource } from "./grammarSource";

const read = (rel: string) => readFileSync(findUp(rel), "utf8");

const SOURCE = readGrammarSource();
const GENERATED = JSON.parse(
  read(join("packages", "sparkdown", "language", "sparkdown.language-grammar.json")),
);
const VSCODE = JSON.parse(
  read(join("vscode-sparkdown", "language", "sparkdown.language-grammar.json")),
);
const STALE = `Run \`npm run language\` from definitions/ to regenerate it.`;

describe("the layout verbs have one definition, the grammar's LAYOUT_CONTROL_KEYWORDS", () => {
  test("the generated verbs module lists the YAML variable's verbs in order", () => {
    expect([...LAYOUT_VERBS], STALE).toEqual(
      SOURCE.variables.LAYOUT_CONTROL_KEYWORDS,
    );
  });

  test("both generated grammar copies carry the same verbs", () => {
    expect(GENERATED.variables.LAYOUT_CONTROL_KEYWORDS, STALE).toEqual([
      ...LAYOUT_VERBS,
    ]);
    expect(VSCODE.variables.LAYOUT_CONTROL_KEYWORDS, STALE).toEqual([
      ...LAYOUT_VERBS,
    ]);
  });

  test("the player and VS Code copies of the verbs module are identical", () => {
    expect(
      read(join("vscode-sparkdown", "language", "sparkdown.layout-verbs.ts")),
      STALE,
    ).toBe(read(join("packages", "sparkdown", "language", "sparkdown.layout-verbs.ts")));
  });

  test("each verb is a named member and is recognised; nothing else is", () => {
    expect(Object.entries(LayoutVerb)).toEqual(
      LAYOUT_VERBS.map((verb) => [verb, verb]),
    );
    for (const verb of LAYOUT_VERBS) {
      expect(isLayoutVerb(verb), verb).toBe(true);
    }
    for (const other of ["show", "play", "load", "Open", "open "]) {
      expect(isLayoutVerb(other), other).toBe(false);
    }
  });
});
