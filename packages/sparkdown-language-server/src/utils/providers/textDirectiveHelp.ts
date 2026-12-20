import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { declarationKind } from "@impower/sparkdown/src/compiler/inspector";
import {
  classifyTextDirective,
  defineKindNode,
  defineParentNode,
  readTextDirectiveNode,
  sparkleElementNames,
  structElementNames,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  type DefinitionDeclaration,
  type SparkdownNodeName,
  type SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
} from "vscode-languageserver";

const WRITING_TEXT_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/WritingText.md";

const EXCLUDED_TEXT_NODES: ReadonlySet<string> = new Set([
  "Raw",
  "Escape",
  "TextCommand",
  "LuauInterpolatedStringExpression",
  "SparkdownBlockComment",
  "SparkdownInlineComment",
]);

const EXCLUDED_OPENER_NODES: ReadonlySet<string> = new Set([
  ...EXCLUDED_TEXT_NODES,
  "LiteralDirectiveOpener",
  "ImageCommand",
  "AudioCommand",
  "TextDirective",
]);

const EXCLUDED_CHUNK_CHILDREN: ReadonlySet<string> = new Set([
  ...EXCLUDED_TEXT_NODES,
  "ImageCommand",
  "AudioCommand",
  "DialogueCharacterParenthetical",
]);

const ENTRY_BOUNDARIES: ReadonlySet<string> = new Set([
  "LuauTable_content",
  "LuauAssignmentOperation",
  "LuauPropertyDefinition",
  "LuauDefine",
]);

const UNCLOSED_TEXT_DIRECTIVE = /(^|[^(])\(([ \t]*(?:write|erase)[ \t]+)([^() \t\r\n]*)$/;

const CONTROL_DOCS: Readonly<Record<"write" | "erase", string>> = {
  write: [
    "`(write TARGET text)` writes `text` into the layout element named `TARGET`, replacing its text. It adds no click and never opens or closes a layout.",
    "The typewriter named after the target (`typewriter.TARGET`) types the text, using its `letter_pause`, `prefix` and `suffix`.",
    `[Writing text to the screen](${WRITING_TEXT_GUIDE})`,
  ].join("\n\n"),
  erase: [
    "`(erase TARGET)` empties the layout element named `TARGET`. It adds no click and never opens or closes a layout.",
    "The typewriter named after the target (`typewriter.TARGET`) types writes to that element; `(erase TARGET)` clears it immediately.",
    `[Writing text to the screen](${WRITING_TEXT_GUIDE})`,
  ].join("\n\n"),
};

const TYPEWRITER_PAIR_DOCS: Readonly<Record<"prefix" | "suffix", string>> = {
  prefix: [
    "**`prefix`** · typewriter string",
    "Text and `<tags>` typed before the first text of a box typed by this typewriter. In a box carried on with `.. > ..`, it is typed once at the start of the box, and any look tag it opens lasts to the end of the suffix across carried parts. Default `\"\"` (`\"(\"` on `parenthetical` and `speakerparen`).",
    `[Writing text to the screen](${WRITING_TEXT_GUIDE})`,
  ].join("\n\n"),
  suffix: [
    "**`suffix`** · typewriter string",
    "Text and `<tags>` typed after the last text of a box typed by this typewriter. In a box carried on with `.. > ..`, it waits until the box's last part. Default `\"\"` (`\")\"` on `parenthetical` and `speakerparen`).",
    `[Writing text to the screen](${WRITING_TEXT_GUIDE})`,
  ].join("\n\n"),
};

const FALLBACK_FIELD_DOCS: Readonly<Record<"text" | "text_cue", string>> = {
  text: [
    "**`fallbacks.text`** · interpreter fallback",
    "Sets the target element and typewriter name used by a bare `(text)` directive in story text (shorthand for `(write T text)`). When any layout declares an element with this name, bare `(text)` writes to that element; otherwise it is typed where written as part of its line. Built-in default: `\"parenthetical\"`.",
    `[Writing text to the screen](${WRITING_TEXT_GUIDE})`,
  ].join("\n\n"),
  text_cue: [
    "**`fallbacks.text_cue`** · interpreter fallback",
    "Sets the target element and typewriter name used by a speaker cue parenthetical `NAME (text):` (shorthand for `(write C text)`). When any layout declares an element with this name, the cue parenthetical writes to that element; otherwise it is typed at the start of its box's text. Built-in default: `\"speakerparen\"`.",
    `[Writing text to the screen](${WRITING_TEXT_GUIDE})`,
  ].join("\n\n"),
};

const BUILTIN_OWNER_KEYS: ReadonlySet<string> = new Set([
  "layout:loading",
  "layout:ending",
  "layout:main",
  "layout:dialogue",
  "layout:action",
  "layout:title",
  "layout:heading",
  "layout:transitional",
  "layout:exchange",
  "layout:chat",
  "layout:choices",
  "layout:textstream",
  "screen:textbox",
]);

interface ElementOwner {
  kind: "layout" | "screen" | "component";
  name: string;
}

const isBuiltinOwner = (owner: ElementOwner): boolean =>
  BUILTIN_OWNER_KEYS.has(`${owner.kind}:${owner.name}`);

const addOwner = (
  map: Map<string, ElementOwner[]>,
  elementName: string,
  owner: ElementOwner,
): void => {
  let owners = map.get(elementName);
  if (!owners) {
    owners = [];
    map.set(elementName, owners);
  }
  if (!owners.some((entry) => entry.kind === owner.kind && entry.name === owner.name)) {
    owners.push(owner);
  }
};

const declaredElementLayouts = (
  program: SparkProgram | undefined,
): Map<string, ElementOwner[]> => {
  const map = new Map<string, ElementOwner[]>();
  const sparkle = program?.sparkle;
  if (sparkle) {
    const groups: readonly (readonly ["layouts" | "screens" | "components", ElementOwner["kind"]])[] = [
      ["layouts", "layout"],
      ["screens", "screen"],
      ["components", "component"],
    ];
    for (const [group, kind] of groups) {
      for (const [ownerName, tree] of Object.entries(sparkle[group] ?? {})) {
        if (ownerName.startsWith("$")) continue;
        for (const name of sparkleElementNames(tree).named) {
          if (name.startsWith("$")) continue;
          addOwner(map, name, { kind, name: ownerName });
        }
      }
    }
  }
  for (const [layoutName, entry] of Object.entries(program?.context?.["layout"] ?? {})) {
    if (layoutName.startsWith("$")) continue;
    for (const name of structElementNames(entry).named) {
      if (name.startsWith("$")) continue;
      addOwner(map, name, { kind: "layout", name: layoutName });
    }
  }
  return map;
};

const formatOwnersPlain = (owners: readonly ElementOwner[]): string =>
  owners.map((owner) => `${owner.kind} ${owner.name}`).join(", ");

const formatOwnersMarkdown = (owners: readonly ElementOwner[]): string =>
  owners.map((owner) => `\`${owner.kind} ${owner.name}\``).join(", ");

const buildElementCompletions = (program: SparkProgram | undefined): CompletionItem[] => {
  const authorItems: CompletionItem[] = [];
  const builtinItems: CompletionItem[] = [];
  for (const [name, owners] of declaredElementLayouts(program)) {
    const isAuthor = owners.some((owner) => !isBuiltinOwner(owner));
    const description = formatOwnersPlain(owners);
    const item: CompletionItem = {
      label: name,
      kind: CompletionItemKind.Field,
      sortText: `${isAuthor ? "0" : "1"}_${name}`,
      labelDetails: { description },
      documentation: {
        kind: MarkupKind.Markdown,
        value: `Layout element \`${name}\`, declared in ${formatOwnersMarkdown(owners)}.`,
      },
    };
    (isAuthor ? authorItems : builtinItems).push(item);
  }
  return [...authorItems, ...builtinItems];
};

const isBeforeNodeExcluded = (
  stack: readonly SyntaxNode[],
  boundary: SyntaxNode,
  excluded: ReadonlySet<string>,
): boolean => {
  for (const node of stack) {
    if (node === boundary) return false;
    if (excluded.has(node.name)) return true;
  }
  return false;
};

export const getTextDirectiveCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): CompletionItem[] | null => {
  const offset = document.offsetAt(position);
  const read = (from: number, to: number) => document.read(from, to);
  const leftStack = getStack<SparkdownNodeName>(tree, offset, -1);

  const directive = leftStack.find((node) => node.name === "TextDirective");
  if (directive) {
    if (isBeforeNodeExcluded(leftStack, directive, EXCLUDED_TEXT_NODES)) {
      return null;
    }
    const parts = readTextDirectiveNode(directive, read);
    if (!parts) return null;
    if (parts.control) {
      if (parts.control.text !== "write" && parts.control.text !== "erase") {
        return null;
      }
      if (parts.target) {
        if (
          offset > parts.control.to &&
          offset <= parts.target.to &&
          /^[ \t]+$/.test(read(parts.control.to, Math.min(offset, parts.target.from)))
        ) {
          return buildElementCompletions(program);
        }
        return null;
      }
      if (offset > parts.control.to && /^[ \t]+$/.test(read(parts.control.to, offset))) {
        return buildElementCompletions(program);
      }
      return null;
    }
    if (
      offset >= parts.inner.from &&
      offset <= parts.inner.to &&
      /^[ \t]*(?:write|erase)[ \t]+$/.test(read(parts.inner.from, offset))
    ) {
      return buildElementCompletions(program);
    }
    return null;
  }

  const lineFrom = document.offsetAt({ line: position.line, character: 0 });
  let chunkStack = leftStack;
  let chunk = chunkStack.find((node) => node.name === "TextChunk");
  if (!chunk && offset > lineFrom) {
    const linePrefix = read(lineFrom, offset);
    const trimmedLength = linePrefix.replace(/[ \t]+$/, "").length;
    if (trimmedLength > 0 && trimmedLength < linePrefix.length) {
      chunkStack = getStack<SparkdownNodeName>(tree, lineFrom + trimmedLength, -1);
      chunk = chunkStack.find((node) => node.name === "TextChunk");
    }
  }
  if (!chunk || isBeforeNodeExcluded(chunkStack, chunk, EXCLUDED_CHUNK_CHILDREN)) {
    return null;
  }
  const searchFrom = Math.max(lineFrom, chunk.from);
  const before = read(searchFrom, offset);
  const match = UNCLOSED_TEXT_DIRECTIVE.exec(before);
  if (!match) {
    return null;
  }
  const openParenOffset = searchFrom + match.index + match[1]!.length;
  const openStack = getStack<SparkdownNodeName>(tree, openParenOffset, 1);
  if (isBeforeNodeExcluded(openStack, chunk, EXCLUDED_OPENER_NODES)) {
    return null;
  }
  return buildElementCompletions(program);
};

const fallbackNameOf = (
  program: SparkProgram | undefined,
  field: "text" | "text_cue",
  defaultValue: string,
): string => {
  const interpreter = program?.context?.["config"]?.["interpreter"] as
    | { fallbacks?: Record<string, unknown> }
    | undefined;
  const configured = interpreter?.fallbacks?.[field];
  return typeof configured === "string" && configured.length > 0 ? configured : defaultValue;
};

const isTrivia = (node: SyntaxNode): boolean =>
  node.name === "ExtraWhitespace" || node.name === "Newline" || node.name.endsWith("Comment");

const previousSibling = (node: SyntaxNode): SyntaxNode | null => {
  let sibling = node.prevSibling;
  while (sibling && isTrivia(sibling)) sibling = sibling.prevSibling;
  return sibling;
};

const nextSibling = (node: SyntaxNode): SyntaxNode | null => {
  let sibling = node.nextSibling;
  while (sibling && isTrivia(sibling)) sibling = sibling.nextSibling;
  return sibling;
};

const ancestorNamed = (node: SyntaxNode, name: string): SyntaxNode | null => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent) {
    if (cursor.name === name) return cursor;
    if (ENTRY_BOUNDARIES.has(cursor.name) || cursor.name === "LuauTable") return null;
  }
  return null;
};

const tableEntryKey = (key: SyntaxNode, read: (from: number, to: number) => string): string | null => {
  const name = key.name === "LuauAccessPath" ? read(key.from, key.to).trim() : "";
  return /^[A-Za-z_]\w*$/.test(name) ? name : null;
};

const tableKey = (table: SyntaxNode, read: (from: number, to: number) => string): string | null => {
  const parent = table.parent;
  if (parent?.name !== "LuauAssignmentOperation_content") return null;
  const operation = parent.parent;
  const holder = operation?.parent;
  if (!operation || !holder) return null;
  if (holder.name === "LuauTable_content") {
    const key = previousSibling(operation);
    return key ? tableEntryKey(key, read) : null;
  }
  if (holder.name === "LuauVariableAssignment_content") {
    const assignment = holder.parent;
    const property = assignment?.parent?.parent;
    if (assignment?.name !== "LuauVariableAssignment" || property?.name !== "LuauPropertyDefinition") return null;
    const name = getDescendent("LuauVariableName", assignment);
    return name && name.from < operation.from ? read(name.from, name.to).trim() : null;
  }
  return null;
};

const blockKey = (block: SyntaxNode, read: (from: number, to: number) => string): string | null => {
  const assignment = block.parent?.parent;
  if (assignment?.name !== "LuauDefineBlockAssignment") return null;
  const begin = assignment.getChild("LuauDefineBlockAssignment_begin");
  const name = begin ? getDescendent("LuauVariableName", begin) : null;
  return name ? read(name.from, name.to).trim() : null;
};

const defineFieldPath = (node: SyntaxNode, read: (from: number, to: number) => string): string[] | null => {
  const path: string[] = [];
  for (let cursor: SyntaxNode | null = node; cursor; cursor = cursor.parent) {
    if (cursor.name === "LuauTable" || cursor.name === "LuauDefineBlock") {
      const key = cursor.name === "LuauTable" ? tableKey(cursor, read) : blockKey(cursor, read);
      if (key == null) return null;
      path.unshift(key);
    } else if (cursor.name === "LuauDefine") {
      return path;
    }
  }
  return null;
};

const enclosingDefineHeader = (
  node: SyntaxNode | null,
  read: (from: number, to: number) => string,
  program: SparkProgram | undefined,
): { kind: string | undefined; defineName: string; resolvedKind: string | undefined } | null => {
  for (let cursor = node; cursor; cursor = cursor.parent) {
    if (cursor.name === "LuauDefine") {
      const kindNode = defineKindNode(cursor);
      const parentNode = defineParentNode(cursor);
      const nameNode = getDescendent("LuauDefineName", cursor);
      const kind = kindNode ? read(kindNode.from, kindNode.to).trim() : undefined;
      const parent = parentNode ? read(parentNode.from, parentNode.to).trim() : undefined;
      const defineName = nameNode ? read(nameNode.from, nameNode.to).trim() : "";
      const declaration = {
        name: defineName,
        ...(kind ? { kind } : {}),
        ...(parent ? { parent } : {}),
      } as DefinitionDeclaration;
      return { kind, defineName, resolvedKind: declarationKind(declaration, program) };
    }
  }
  return null;
};

const getDefineFieldHover = (
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  side: 1 | -1,
  program: SparkProgram | undefined,
): Hover | null => {
  const read = (from: number, to: number) => document.read(from, to);
  const nameNode = tree.resolveInner(offset, side);
  if (nameNode.name !== "LuauVariableName") return null;
  const header = enclosingDefineHeader(nameNode, read, program);
  if (!header) return null;
  const word = read(nameNode.from, nameNode.to).trim();
  let path: string[] | null = null;
  const assignment =
    ancestorNamed(nameNode, "LuauVariableAssignment_begin") ??
    ancestorNamed(nameNode, "LuauDefineBlockAssignment_begin");
  const accessPath = ancestorNamed(nameNode, "LuauAccessPath");
  if (assignment && ancestorNamed(assignment, "LuauPropertyDefinition")) {
    const parentPath = defineFieldPath(assignment.parent!, read);
    path = parentPath ? [...parentPath, word] : null;
  } else if (
    accessPath?.name === "LuauAccessPath" &&
    accessPath.parent?.name === "LuauTable_content" &&
    nextSibling(accessPath)?.name === "LuauAssignmentOperation" &&
    tableEntryKey(accessPath, read) === word
  ) {
    const parentPath = defineFieldPath(accessPath.parent.parent!, read);
    path = parentPath ? [...parentPath, word] : null;
  }
  if (!path) return null;
  const isTypewriter =
    header.resolvedKind === "typewriter" ||
    header.kind === "typewriter" ||
    (!header.kind && header.defineName === "typewriter");
  if (isTypewriter && path.length === 1 && (word === "prefix" || word === "suffix")) {
    return {
      contents: { kind: MarkupKind.Markdown, value: TYPEWRITER_PAIR_DOCS[word] },
      range: document.range(nameNode.from, nameNode.to),
    };
  }
  const isInterpreterConfig =
    (header.resolvedKind === "config" || header.kind === "config") && header.defineName === "interpreter";
  if (
    isInterpreterConfig &&
    path.length === 2 &&
    path[0] === "fallbacks" &&
    (word === "text" || word === "text_cue")
  ) {
    return {
      contents: { kind: MarkupKind.Markdown, value: FALLBACK_FIELD_DOCS[word] },
      range: document.range(nameNode.from, nameNode.to),
    };
  }
  return null;
};

const bareDirectiveHoverMarkdown = (
  fallbackField: "text" | "text_cue",
  target: string,
  owners: readonly ElementOwner[] | undefined,
): string => {
  const isCue = fallbackField === "text_cue";
  const intro = isCue
    ? `Speaker cue parenthetical using the \`text_cue\` fallback (\`${target}\`).`
    : `Bare text directive using the \`text\` fallback (\`${target}\`).`;
  const placement =
    owners && owners.length > 0
      ? `\`${target}\` is declared in ${formatOwnersMarkdown(owners)}, so this is written to \`${target}\` using \`typewriter.${target}\`.`
      : isCue
        ? `No layout declares \`${target}\`, so this is typed where written at the start of its box's text using \`typewriter.${target}\`.`
        : `No layout declares \`${target}\`, so this is typed where written as part of its line using \`typewriter.${target}\`.`;
  return [intro, placement, `[Writing text to the screen](${WRITING_TEXT_GUIDE})`].join("\n\n");
};

const resolveHoverAtSide = (
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  side: 1 | -1,
  program: SparkProgram | undefined,
): Hover | null => {
  const read = (from: number, to: number) => document.read(from, to);
  const stack = getStack<SparkdownNodeName>(tree, offset, side);

  const directive = stack.find((node) => node.name === "TextDirective");
  if (directive) {
    const parts = readTextDirectiveNode(directive, read);
    if (!parts) return null;
    const elements = declaredElementLayouts(program);
    const classified = classifyTextDirective(directive, read, (name) => elements.has(name));
    if (!classified) return null;
    if (classified.kind !== "bare" && classified.kind !== "undeclared") {
      if (
        parts.control &&
        (parts.control.text === "write" || parts.control.text === "erase") &&
        offset >= parts.control.from &&
        offset <= parts.control.to
      ) {
        return {
          contents: { kind: MarkupKind.Markdown, value: CONTROL_DOCS[parts.control.text] },
          range: document.range(parts.control.from, parts.control.to),
        };
      }
      if (parts.target && offset >= parts.target.from && offset <= parts.target.to) {
        const owners = elements.get(classified.baseTarget);
        if (owners && owners.length > 0) {
          return {
            contents: {
              kind: MarkupKind.Markdown,
              value: [
                `Element \`${classified.baseTarget}\`, declared in ${formatOwnersMarkdown(owners)}.`,
                `Typed by \`typewriter.${classified.baseTarget}\` (or the default typewriter if none is defined).`,
              ].join("\n\n"),
            },
            range: document.range(parts.target.from, parts.target.to),
          };
        }
      }
      return null;
    }
    if (classified.kind === "bare" || classified.kind === "undeclared") {
      const target = fallbackNameOf(program, "text", "parenthetical");
      const owners = elements.get(target);
      return {
        contents: {
          kind: MarkupKind.Markdown,
          value: bareDirectiveHoverMarkdown("text", target, owners),
        },
        range: document.range(directive.from, directive.to),
      };
    }
    return null;
  }

  const cueParen = stack.find((node) => node.name === "DialogueCharacterParenthetical");
  if (cueParen) {
    const raw = read(cueParen.from, cueParen.to);
    const open = raw.indexOf("(");
    const close = raw.lastIndexOf(")");
    if (open >= 0 && close > open) {
      const from = cueParen.from + open;
      const to = cueParen.from + close + 1;
      if (offset >= from && offset <= to) {
        const target = fallbackNameOf(program, "text_cue", "speakerparen");
        const owners = declaredElementLayouts(program).get(target);
        return {
          contents: {
            kind: MarkupKind.Markdown,
            value: bareDirectiveHoverMarkdown("text_cue", target, owners),
          },
          range: document.range(from, to),
        };
      }
    }
  }

  return getDefineFieldHover(document, tree, offset, side, program);
};

export const getTextDirectiveHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const offset = document.offsetAt(position);
  return (
    resolveHoverAtSide(document, tree, offset, 1, program) ??
    resolveHoverAtSide(document, tree, offset, -1, program)
  );
};
