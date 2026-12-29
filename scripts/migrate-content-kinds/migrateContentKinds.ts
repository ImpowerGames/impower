import { type SyntaxNode } from "@lezer/common";
import type ts from "typescript";
import { partClassNodes, sparkleElementParts, sparklePartNodes } from "@impower/sparkdown/src/compiler/lower";
import { BUILT_IN_LINE_KINDS, CONTENT_TAG, createSparkdownParser, KIND_PROP, TEMPLATE_TAG } from "@impower/sparkdown/src/compiler/syntax";
import { applyEdits, rewriteFences, type Edit } from "../migrate-clear-prop/migrateClearProp";

export interface ContentKindResult {
  text: string;
  migrated: number;
  left: string[];
}

const KINDS = new Set(BUILT_IN_LINE_KINDS);

const parser = createSparkdownParser();

const readName = (body: SyntaxNode, text: string): string => {
  const find = (node: SyntaxNode): SyntaxNode | undefined => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const found = child.name === "LuauDefineName" ? child : find(child);
      if (found) return found;
    }
    return undefined;
  };
  const name = find(body);
  return name ? text.slice(name.from, name.to).trim() : "";
};

interface Around {
  layout?: string;
  kind?: string;
}

const WRITTEN_KIND = /#kind\s*=\s*"?([\w-]+)/;

function contentKindEdits(text: string): { edits: Edit[]; left: string[] } {
  const edits: Edit[] = [];
  const left: string[] = [];
  const bodies: { node: SyntaxNode; layout: boolean; name: string }[] = [];
  const collect = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauLayout" || child.name === "LuauComponent") {
        bodies.push({ node: child, layout: child.name === "LuauLayout", name: readName(child, text) });
      } else {
        collect(child);
      }
    }
  };
  collect(parser.parse(text).topNode);
  const components = new Set(bodies.filter(({ layout }) => !layout).map(({ name }) => name));

  const element = (node: SyntaxNode, around: Around): Around => {
    const { name } = sparkleElementParts(node);
    if (!name) return around;
    const tag = text.slice(name.from, name.to);
    const parts = sparklePartNodes(node);
    const kind = parts.map((part) => WRITTEN_KIND.exec(text.slice(part.from, part.to))?.[1]).find(Boolean);
    const classes = partClassNodes(parts);
    let headTo = name.to;
    for (const word of classes) {
      if (/^\.*$/.test(text.slice(headTo, word.from))) headTo = word.to;
    }
    if (tag === TEMPLATE_TAG) {
      const named = classes.filter((word) => KINDS.has(text.slice(word.from, word.to)));
      if (named.length === 0) return kind ? { ...around, kind } : around;
      const own = text.slice(named[0]!.from, named[0]!.to);
      if (named.length > 1 || (kind && kind !== own)) {
        left.push(`${lineOf(text, name.from)}: a template of more than one kind`);
        return around;
      }
      edits.push({ from: named[0]!.from - 1, to: named[0]!.to, insert: "" });
      if (!kind) edits.push({ from: headTo, to: headTo, insert: ` #${KIND_PROP}=${own}` });
      return { ...around, kind: own };
    }
    if (KINDS.has(tag) && !components.has(tag)) {
      edits.push({ from: name.from, to: name.to, insert: CONTENT_TAG });
      if (!kind && (around.kind ?? around.layout) !== tag) {
        edits.push({ from: headTo, to: headTo, insert: ` #${KIND_PROP}=${tag}` });
      }
    }
    return around;
  };

  const walk = (node: SyntaxNode, around: Around) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      walk(child, child.name === "LuauSparkleElement" ? element(child, around) : around);
    }
  };
  for (const { node, layout, name } of bodies) {
    walk(node, layout ? { layout: name } : {});
  }
  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  return { edits, left };
}

const lineOf = (text: string, at: number): number => text.slice(0, at).split("\n").length;

export function migrateContentKinds(source: string): ContentKindResult {
  const { edits, left } = contentKindEdits(source);
  return { text: applyEdits(source, edits), migrated: edits.filter(({ insert }) => insert !== "").length, left };
}

export function migrateMarkdownContentKinds(source: string): ContentKindResult {
  let migrated = 0;
  const left: string[] = [];
  const text = rewriteFences(source, (block, line) => {
    const result = migrateContentKinds(block);
    migrated += result.migrated;
    left.push(...result.left.map((entry) => `block at line ${line}, line ${entry}`));
    return result.text;
  });
  return { text, migrated, left };
}

const BODY_HEADER = /(^|\n)[ \t]*(?:replace[ \t]+|override[ \t]+)?(?:layout|component)[ \t]+[A-Za-z_]/;

const OLD_ELEMENT = /(^|[{;])[ \t]*(dialogue|action|title|heading|transitional)(\.[\w-]+)*([ \t]*(\{|$)|[ \t]+#)/m;

const OLD_TEMPLATE = /template[.\w-]*\.(dialogue|action|title|heading|transitional)\b/;

const HEADS = ["layout", "component", "template", "content", "#", "{"];

export const mayHoldKind = (source: string): boolean =>
  BUILT_IN_LINE_KINDS.some((kind) => source.includes(kind)) && HEADS.some((head) => source.includes(head));

interface Written {
  text: string;
  at: number[];
}

const ESCAPE = /\\(?:u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r?\n|[\s\S])/y;

function writtenText(raw: string, from: number, masked: readonly { from: number; to: number }[]): Written {
  let text = "";
  const at: number[] = [];
  for (let i = 0; i < raw.length; ) {
    const hole = masked.find((span) => from + i >= span.from && from + i < span.to);
    ESCAPE.lastIndex = i;
    const escape = hole ? null : ESCAPE.exec(raw);
    const step = hole ? hole.to - from - i : escape ? escape[0].length : 1;
    const code = escape?.[0][1];
    const char = hole ? (raw[i - 1] === "=" ? "0" : " ") : !escape ? raw[i]! : code === "n" ? "\n" : code === "t" ? "\t" : escape[0].length === 2 ? code! : " ";
    text += char;
    at.push(from + i);
    i += step;
  }
  at.push(from + raw.length);
  return { text, at };
}

function literalText(typescript: typeof ts, node: ts.Node, source: string): Written | undefined {
  if (typescript.isStringLiteral(node) || typescript.isNoSubstitutionTemplateLiteral(node)) {
    const from = node.getStart() + 1;
    return writtenText(source.slice(from, node.end - 1), from, []);
  }
  if (typescript.isTemplateExpression(node)) {
    const holes: { from: number; to: number }[] = [];
    let from = node.head.end - 2;
    for (const span of node.templateSpans) {
      holes.push({ from, to: span.literal.getStart() + 1 });
      from = span.literal.end - 2;
    }
    const start = node.getStart() + 1;
    return writtenText(source.slice(start, node.end - 1), start, holes);
  }
  return undefined;
}

const FRAGMENT_LAYOUT = "layout fragment__ {\n";

export function migrateScriptContentKinds(source: string, typescript: typeof ts, fileName = "file.ts"): ContentKindResult {
  const file = typescript.createSourceFile(fileName, source, typescript.ScriptTarget.Latest, true);
  const edits: Edit[] = [];
  const left: string[] = [];
  const visit = (node: ts.Node) => {
    const written = mayHoldKind(source.slice(node.pos, node.end)) ? literalText(typescript, node, source) : undefined;
    if (written) {
      const whole = BODY_HEADER.test(written.text);
      const fragment = !whole && /[{#]|template/.test(written.text) && (OLD_ELEMENT.test(written.text) || OLD_TEMPLATE.test(written.text));
      if (whole || fragment) {
        const lead = whole ? 0 : FRAGMENT_LAYOUT.length;
        const text = whole ? written.text : `${FRAGMENT_LAYOUT}${written.text}\n}\n`;
        const found = contentKindEdits(text);
        const line = lineOf(source, node.getStart());
        left.push(...found.left.map((entry) => `string at line ${line}, line ${entry}`));
        for (const edit of found.edits) {
          const from = edit.from - lead;
          const to = edit.to - lead;
          if (from < 0 || to > written.text.length) continue;
          edits.push({ insert: edit.insert, from: written.at[from]!, to: written.at[to]! });
        }
      }
    }
    typescript.forEachChild(node, visit);
  };
  visit(file);
  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  return { text: applyEdits(source, edits), migrated: edits.filter(({ insert }) => insert !== "").length, left };
}
