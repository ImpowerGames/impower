import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import grammar from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/SparkdownCompiler";
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { expandedScopeOf } from "@impower/textmate-grammar-tree/src/tree/utils/expandedScope";
import type { SyntaxNode, Tree } from "@lezer/common";
import onig from "vscode-oniguruma";
import vstm from "vscode-textmate";

const MAIN_URI = "file://proj/main.sd";

const GROUP_NODE = /_c\d+$/;

export interface Reading {
  nodes: string[];
  treeScopes: string[];
  editorScopes: string[];
}

const parser = new TextmateGrammarParser(structuredClone(grammar) as never);

const nodeScopes = new Map<number, string>();
for (const node of parser.grammar.nodes) {
  const name = node?.props?.["name"];
  if (name) nodeScopes.set(node.typeIndex, name);
}

const chained = (scopes: string[]): string => scopes.filter((scope, i) => scope !== scopes[i - 1]).join(" ");

const nodesOf = (tree: Tree): string[] => {
  const nodes: string[] = [];
  tree.iterate({
    enter: ({ name, from, to }) => {
      if (to > from && !GROUP_NODE.test(name)) nodes.push(`${from}-${to} ${name}`);
    },
  });
  return nodes;
};

const treeScopesOf = (tree: Tree, length: number): string[] => {
  const scopes: string[] = new Array(length).fill(grammar.scopeName);
  const walk = (node: SyntaxNode, chain: string[]) => {
    const name = expandedScopeOf(node.type) ?? nodeScopes.get(node.type.id);
    const own = name === undefined ? chain : [...chain, ...name.split(" ")];
    if (node.to > node.from) scopes.fill(chained(own), node.from, node.to);
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child, own);
  };
  walk(tree.topNode, [grammar.scopeName]);
  return scopes;
};

const loadEditorGrammar = async () => {
  await onig.loadWASM(readFileSync(createRequire(import.meta.url).resolve("vscode-oniguruma/release/onig.wasm")));
  const registry = new vstm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns: string[]) => new onig.OnigScanner(patterns),
      createOnigString: (text: string) => new onig.OnigString(text),
    }),
    loadGrammar: async () => structuredClone(grammar) as never,
  });
  return (await registry.loadGrammar(grammar.scopeName))!;
};

const editorGrammar = await loadEditorGrammar();

const editorScopesOf = (text: string): string[] => {
  const scopes: string[] = new Array(text.length).fill(grammar.scopeName);
  let stack = vstm.INITIAL;
  let start = 0;
  for (const line of text.split("\n")) {
    const { tokens, ruleStack } = editorGrammar.tokenizeLine(line, stack);
    for (const token of tokens) {
      scopes.fill(chained(token.scopes.flatMap((scope) => scope.split(" "))), start + token.startIndex, start + Math.min(token.endIndex, line.length));
    }
    stack = ruleStack;
    start += line.length + 1;
  }
  return scopes;
};

export const read = (text: string): Reading => {
  const tree = parser.parse(text);
  return { nodes: nodesOf(tree), treeScopes: treeScopesOf(tree, text.length), editorScopes: editorScopesOf(text) };
};

const PER_RUN_KEYS = ["contextRevision"];

const plain = (key: string, value: unknown): unknown => {
  if (PER_RUN_KEYS.includes(key)) return undefined;
  if (value instanceof Map) return { map: [...value] };
  if (value instanceof Set) return { set: [...value] };
  return value;
};

export const compile = (text: string): string => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN_URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return JSON.stringify(compiler.compile({ textDocument: { uri: MAIN_URI } } as never).program, plain);
};
