import { createSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { type TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { Tree } from "@lezer/common";

let fragmentParser: TextmateGrammarParser | undefined;

export function parseFragment(text: string): Tree {
  fragmentParser ??= createSparkdownParser();
  return fragmentParser.parse(text);
}
