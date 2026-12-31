import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import {
  createSparkdownParser,
  defineBody,
  defineHeader,
  defineParentNode,
  defineWrittenKindNode,
  nameKindsOf,
  sparkleElementNames,
} from "@impower/sparkdown/src/compiler/syntax";
import { directChildElements } from "@impower/sparkdown/src/compiler/syntax/layoutElementNames";
import type { BodyNode } from "@impower/sparkdown/src/compiler/types/sparkleTypes";

const parser = createSparkdownParser();

export interface Declared {
  from: number;
  to: number;
  name: string;
  mode: string;
  parent?: string;
}

export interface Holder {
  name: string;
  written: boolean;
  outer: boolean;
}

export interface PartStyle extends Declared {
  holders: Holder[];
}

export interface StyleReading {
  styles: Declared[];
  parts: PartStyle[];
  parents: string[];
}

const MAIN = "file://proj/main.sd";
const NOT_PARTS = new Set(["layouts", "cast"]);
const known = new Map<string, StyleReading>();

type Tree = { children?: readonly BodyNode[] };

const wordsOf = (tree: Tree): string[] => {
  const { named, classed, content } = sparkleElementNames(tree);
  return [...named, ...classed.map(([word]) => word), ...content];
};

export function readStyles(text: string): StyleReading {
  const cached = known.get(text);
  if (cached) return cached;
  const read = (from: number, to: number) => text.slice(from, to).trim();
  const styles: Declared[] = [];
  const declared = new Set<string>();
  parser.parse(text).iterate({
    enter: (ref) => {
      const node = ref.node as SyntaxNode;
      if (ref.name === "LuauLayout" || ref.name === "LuauComponent") {
        const name = getDescendent("LuauDefineName", node as never) as SyntaxNode | null;
        if (name) declared.add(read(name.from, name.to));
        return;
      }
      if (ref.name !== "LuauDefine") return;
      const kind = defineWrittenKindNode(node as never) as SyntaxNode | null;
      if (!kind || read(kind.from, kind.to) !== "style") return;
      const name = getDescendent("LuauDefineName", (defineHeader(node as never) ?? node) as never) as SyntaxNode | null;
      if (!name) return;
      const parent = defineParentNode(node as never) as SyntaxNode | null;
      const body = defineBody(node as never) as SyntaxNode | null;
      styles.push({
        from: node.from,
        to: Math.max(node.to, body?.to ?? 0),
        name: read(name.from, name.to),
        mode: read(node.from, node.to).split(" ")[0]!,
        ...(parent ? { parent: read(parent.from, parent.to) } : {}),
      });
    },
  });
  if (styles.length === 0) return { styles, parts: [], parents: [] };
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const sparkle = program.sparkle as unknown as Record<"layouts" | "components", Record<string, Tree>> | undefined;
  const trees = (["layouts", "components"] as const).flatMap((kind) =>
    Object.entries(sparkle?.[kind] ?? {}).map(([name, tree]) => ({
      name,
      written: declared.has(name),
      words: wordsOf(tree),
      outer: kind === "components" ? directChildElements(tree.children).flatMap(({ tag, classes }) => [tag, ...(classes ?? [])]) : [],
    })),
  );
  const parts = styles
    .filter(({ name }) => {
      if (name.startsWith("$") || NOT_PARTS.has(name)) return false;
      const kinds = nameKindsOf(name, (kind) => Object.hasOwn(sparkle?.[`${kind}s`] ?? {}, name));
      return !kinds.some((kind) => kind === "layout" || kind === "component" || kind === "element");
    })
    .map((style) => ({
      ...style,
      holders: trees
        .filter(({ words }) => words.includes(style.name))
        .map(({ name, written, outer }) => ({ name, written, outer: outer.includes(style.name) })),
    }));
  const result = { styles, parts, parents: [...new Set(styles.flatMap(({ parent }) => (parent ? [parent] : [])))] };
  known.set(text, result);
  return result;
}
