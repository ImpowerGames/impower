import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { treeScopes, vscodeScopes } from "./engineScopes";

const extensionGrammar = JSON.parse(
  readFileSync(
    new URL("../../../../vscode-sparkdown/language/sparkdown.language-grammar.json", import.meta.url),
    "utf8",
  ),
);

const scopesOf = async (text: string) => ({
  vscode: await vscodeScopes(extensionGrammar, text),
  tree: treeScopes(grammar, text),
});

describe("the at and to clauses scope as their models do (I-2479)", () => {
  test("at and to scope as the clause word with does, and the framing name as its value", async () => {
    const lines = ["[[show backdrop bg at right]]", "[[animate backdrop to right]]", "[[bunny at right]]"];
    for (const line of lines) {
      const clause = line.includes(" at ") ? " at " : " to ";
      const model = line.replace(clause, " with ");
      const framed = await scopesOf(`${line}\n`);
      const withed = await scopesOf(`${model}\n`);
      const at = line.indexOf(clause) + 1;
      expect(framed.vscode.slice(at, at + 2), line).toEqual(withed.vscode.slice(at, at + 2));
      expect(framed.vscode.slice(at + 2), line).toEqual(withed.vscode.slice(at + 4));
      expect(framed.tree, line).toEqual(framed.vscode);
    }
  });
});
