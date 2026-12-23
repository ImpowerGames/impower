import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { amendModeOf } from "../../syntax/amendSyntax";
import { blockIsClosed, keywordBraceBody, skippedHeaderToken } from "../../syntax/braceBlocks";
import {
  defineBody,
  defineHeader,
  firstUnexpectedHeaderToken,
  nestedBlocks,
  OWN_KEYWORD_KINDS,
  ownKeywordNode,
} from "../../syntax/defineSyntax";
import { lineTextSpan } from "../../syntax/luauTreeHelpers";
import type { AmendMode } from "../../types/definitionTypes";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";

interface TextSpan {
  from: number;
  to: number;
}

interface AmendHeader extends TextSpan {
  mode: AmendMode;
  kind: string;
  name: string;
  ownKeyword: boolean;
  hasParent: boolean;
  path: readonly SyntaxNode[];
  unread: SyntaxNode | null;
}

const UNREAD_KEY = "LuauDefineUnreadKey";

const PARENT_WORD = "as";

const warning = (message: string, { from, to }: TextSpan, ctx: LowerContext): InkDiagnostic => ({
  message,
  severity: ErrorType.Warning,
  source: makeSource(from, to, ctx),
});

function keysFrom(token: SyntaxNode | null): SyntaxNode[] {
  const keys: SyntaxNode[] = [];
  for (let key = token; key?.name === UNREAD_KEY; key = key.nextSibling) keys.push(key);
  return keys;
}

function unreadOnHeaderLine(node: SyntaxNode, ctx: LowerContext): SyntaxNode | null {
  const token = firstUnexpectedHeaderToken(node);
  if (!token || token.name === "LuauDefineBody") return null;
  return ctx.lineNumber(token.from) === ctx.lineNumber(node.from) ? token : null;
}

function headerOf(node: SyntaxNode, line: TextSpan, ctx: LowerContext): AmendHeader | null {
  const mode = amendModeOf(node, (from, to) => ctx.read(from, to));
  if (!mode) return null;
  const textOf = (part: SyntaxNode | null | undefined) => (part ? ctx.read(part.from, part.to).trim() : "");
  const keyword = ownKeywordNode(node) as SyntaxNode | undefined;
  const header = keyword ? node : defineHeader(node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : undefined;
  const kindNode = keyword ?? (header && getDescendent("LuauDefineKindName", header));
  const unread = keyword ? skippedHeaderToken(node, line.to) : unreadOnHeaderLine(node, ctx);
  const nameTo = (nameNode ?? kindNode ?? node).to;
  const path = unread?.from === nameTo ? keysFrom(unread) : [];
  return {
    mode,
    kind: textOf(kindNode ?? nameNode),
    name: kindNode ? textOf(nameNode) : "",
    ownKeyword: keyword !== undefined,
    hasParent: !!header && getDescendent("LuauDefineParentName", header) !== undefined,
    path,
    unread,
    from: (kindNode ?? nameNode ?? node).from,
    to: path.at(-1)?.to ?? nameTo,
  };
}

const formOf = ({ mode, kind, name, ownKeyword }: AmendHeader): string =>
  `\`${mode} ${kind}${name && (ownKeyword ? " " : ".")}${name} { … }\``;

function ownKeywordRejection({ mode, kind, name, ownKeyword }: AmendHeader): string | undefined {
  const form = `\`replace ${kind} ${name || "NAME"} { … }\``;
  if (mode === "override") return `A ${kind} can't be merged. Use ${form}.`;
  return ownKeyword && name ? undefined : `Write ${form}.`;
}

function pathRejection({ mode, kind, name, path }: AmendHeader, ctx: LowerContext): string | undefined {
  if (path.length === 0) return undefined;
  if (!name) return `This \`${mode}\` has no name after \`${kind}.\`: write \`${mode} ${kind}.NAME { … }\`.`;
  const keys = path.flatMap((key) => {
    const word = getDescendent("LuauUnreadName", key);
    return word ? [ctx.read(word.from, word.to)] : [];
  });
  if (keys.length === 0) return undefined;
  return `\`${mode}\` takes a whole definition, not a path into one. Write \`${mode} ${kind}.${name} { ${nestedBlocks(keys, "…")} }\`.`;
}

function suggestedForm(header: AmendHeader, word: string): string {
  const { mode, kind, name } = header;
  if (name || (kind && word === PARENT_WORD && mode === "override")) return formOf(header);
  return formOf({ ...header, kind: kind || "KIND", name: word && word !== PARENT_WORD ? word : "NAME" });
}

function unreadRejection(header: AmendHeader, line: TextSpan, ctx: LowerContext): InkDiagnostic | undefined {
  const { mode, kind, unread } = header;
  if (!unread) return undefined;
  const word = unread.name === "LuauUnreadName" ? ctx.read(unread.from, unread.to) : "";
  if (kind === "define") {
    const target = word && ctx.read(unread.from, keysFrom(unread.nextSibling).at(-1)?.to ?? unread.to);
    return warning(
      `\`${mode}\` takes the place of \`define\`. Write \`${mode} ${target || "KIND.NAME"} { … }\`.`,
      { from: line.from, to: unread.from },
      ctx,
    );
  }
  const readable = lineTextSpan(line.from, unread.from, ctx) ?? line;
  return warning(
    `This \`${mode}\` header cannot be read past \`${ctx.read(readable.from, readable.to)}\`. Write ${suggestedForm(header, word)}, with its body inside the braces.`,
    readable,
    ctx,
  );
}

function kindRejection({ mode, kind, name, ownKeyword, hasParent }: AmendHeader): string | undefined {
  if (ownKeyword || name) return undefined;
  if (mode === "replace") {
    return `\`replace\` takes one definition, not a whole kind. Write \`replace ${kind}.NAME { … }\`, or change the defaults of every ${kind} with \`override ${kind} { … }\`.`;
  }
  return hasParent ? `A whole kind has no parent. Write \`override ${kind} { … }\`.` : undefined;
}

export function amendRejection(node: SyntaxNode, ctx: LowerContext): InkDiagnostic | undefined {
  const line = lineTextSpan(node.from, node.to, ctx);
  const header = line && headerOf(node, line, ctx);
  if (!header) return undefined;
  const target = OWN_KEYWORD_KINDS.has(header.kind) ? ownKeywordRejection(header) : pathRejection(header, ctx);
  if (target) return warning(target, header, ctx);
  const unread = unreadRejection(header, line, ctx);
  if (unread) return unread;
  const kind = kindRejection(header);
  if (kind) return warning(kind, header, ctx);
  if (header.ownKeyword ? keywordBraceBody(node) : defineBody(node)) return undefined;
  return warning(
    `The body of this \`${header.mode}\` goes in braces that open on its header line: ${formOf(header)}.`,
    line,
    ctx,
  );
}

export function amendStructureProblems(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: TextSpan,
): InkDiagnostic[] | undefined {
  const header = headerOf(node, headerLine, ctx);
  if (!header) return undefined;
  const body = defineBody(node);
  if (!body || blockIsClosed(body)) return [];
  const { mode } = header;
  return [
    warning(
      `This \`${mode}\` is missing its closing \`}\`: ${formOf(header)}. Without it, every line up to the next \`scene\` or \`branch\`, or the end of the file, is read as part of this \`${mode}\`.`,
      headerLine,
      ctx,
    ),
  ];
}
