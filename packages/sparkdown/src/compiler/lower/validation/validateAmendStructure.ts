import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { amendModeOf } from "../../syntax/amendSyntax";
import { blockIsClosed } from "../../syntax/braceBlocks";
import {
  defineBody,
  defineHeader,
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

interface AmendHeader {
  mode: AmendMode;
  kind: string;
  name: string;
  path: string;
  from: number;
  to: number;
}

const warning = (message: string, from: number, to: number, ctx: LowerContext): InkDiagnostic => ({
  message,
  severity: ErrorType.Warning,
  source: makeSource(from, to, ctx),
});

const isPathCharacter = (character: string): boolean => character !== "" && !" \t\r\n{(".includes(character);

function headerOf(node: SyntaxNode, ctx: LowerContext): AmendHeader | null {
  const mode = amendModeOf(node, (from, to) => ctx.read(from, to));
  if (!mode) return null;
  const textOf = (part: SyntaxNode | null | undefined) => (part ? ctx.read(part.from, part.to).trim() : "");
  const keyword = ownKeywordNode(node) as SyntaxNode | undefined;
  const header = keyword ? node : defineHeader(node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : undefined;
  const kindNode = keyword ?? (header && getDescendent("LuauDefineKindName", header));
  const from = (kindNode ?? nameNode ?? node).from;
  let to = (nameNode ?? kindNode ?? node).to;
  const pathFrom = to;
  if (!keyword && ctx.read(to, to + 1) === ".") {
    while (to < node.to && isPathCharacter(ctx.read(to, to + 1))) to += 1;
  }
  const written = kindNode ? textOf(kindNode) : textOf(nameNode);
  return {
    mode,
    kind: written,
    name: kindNode ? textOf(nameNode) : "",
    path: ctx.read(pathFrom, to),
    from,
    to,
  };
}

function rejectionOf({ mode, kind, name, path }: AmendHeader, dotted: boolean): string | undefined {
  if (OWN_KEYWORD_KINDS.has(kind)) {
    const form = `\`replace ${kind} ${name || "NAME"} { … }\``;
    if (mode === "override") return `A ${kind} can't be merged. Use ${form}.`;
    return dotted || !name ? `Write ${form}.` : undefined;
  }
  if (path) {
    const keys = path.split(".").filter((key) => key !== "");
    if (!name) return `This \`${mode}\` has no name after \`${kind}.\`: write \`${mode} ${kind}.NAME { … }\`.`;
    return keys.length > 0
      ? `\`${mode}\` takes a whole definition, not a path into one. Write \`${mode} ${kind}.${name} { ${nestedBlocks(keys, "…")} }\`.`
      : undefined;
  }
  if (mode === "replace" && !name) {
    return `\`replace\` takes one definition, not a whole kind. Write \`replace ${kind}.NAME { … }\`, or change the defaults of every ${kind} with \`override ${kind} { … }\`.`;
  }
  return undefined;
}

export function amendRejection(node: SyntaxNode, ctx: LowerContext): InkDiagnostic | undefined {
  const header = headerOf(node, ctx);
  const message = header && rejectionOf(header, node.name === "LuauDefine");
  return message ? warning(message, header.from, header.to, ctx) : undefined;
}

export function amendStructureProblems(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: { from: number; to: number },
  unread: SyntaxNode | null,
): InkDiagnostic[] | undefined {
  const header = headerOf(node, ctx);
  if (!header) return undefined;
  const { mode, kind, name } = header;
  const target = name ? `${kind}.${name}` : kind;
  const form = `\`${mode} ${target} { … }\``;
  const body = defineBody(node);
  if (unread && unread.name !== "LuauDefineBody" && ctx.lineNumber(unread.from) === ctx.lineNumber(headerLine.from)) {
    const dotted = `\`${mode} ${kind}.${name || "NAME"} { … }\``;
    const readable = lineTextSpan(headerLine.from, unread.from, ctx) ?? headerLine;
    return [
      warning(
        `This \`${mode}\` header cannot be read past \`${ctx.read(readable.from, readable.to)}\`. Write ${dotted}, with its body inside the braces.`,
        readable.from,
        readable.to,
        ctx,
      ),
    ];
  }
  if (!body) {
    return [
      warning(
        `The body of this \`${mode}\` goes in braces that open on its header line: ${form}.`,
        headerLine.from,
        headerLine.to,
        ctx,
      ),
    ];
  }
  if (blockIsClosed(body)) return [];
  return [
    warning(
      `This \`${mode}\` is missing its closing \`}\`: ${form}. Without it, every line up to the next \`scene\` or \`branch\`, or the end of the file, is read as part of this \`${mode}\`.`,
      headerLine.from,
      headerLine.to,
      ctx,
    ),
  ];
}
