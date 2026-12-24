import { type TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";

const parsers = new Map<boolean, TextmateGrammarParser>();

export function getParser(luauFile = false): TextmateGrammarParser {
  let parser = parsers.get(luauFile);
  if (!parser) {
    parser = createSparkdownParser(luauFile ? "inmemory:///grammar-snapshot.luau" : undefined);
    parsers.set(luauFile, parser);
  }
  return parser;
}

export function parseSource(source: string, luauFile = false) {
  return getParser(luauFile).parse(source);
}

export function dumpTree(source: string): string {
  const tree = parseSource(source);
  return printTree(tree, source);
}

const ESC = String.fromCharCode(27);
const ANSI_ESCAPE = new RegExp(ESC + "\\[\\d+(?:;\\d+)*m", "g");

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, "");
}
