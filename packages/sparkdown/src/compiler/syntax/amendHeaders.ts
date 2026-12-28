import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import type { AmendMode } from "../types/definitionTypes";
import diagnostics from "./amendHeaders.diagnostics.ts";
import { amendModeOf, configKindOf } from "./amendSyntax";
import { keywordBraceBody, skippedHeaderToken } from "./braceBlocks";
import {
  type ConfigDefineKind,
  defineBody,
  defineHeader,
  firstUnexpectedHeaderToken,
  nestedBlocks,
  OWN_KEYWORD_KINDS,
  ownKeywordNode,
} from "./defineSyntax";
import { lineTextSpan } from "./luauTreeHelpers";
import { missingParentValues, parentWordWithoutName } from "./parentClause";
import parentDiagnostics from "./parentClause.diagnostics.ts";

type Read = (from: number, to: number) => string;

interface TextSpan {
  from: number;
  to: number;
}

export interface AmendRejection extends TextSpan {
  report: Reported;
}

export interface RefusedKind extends TextSpan {
  refusedKind: string;
}

interface AmendHeader extends TextSpan {
  mode: AmendMode;
  kind: string;
  name: string;
  ownKeyword: boolean;
  hasParent: boolean;
  path: readonly SyntaxNodeLike[];
  unread: SyntaxNodeLike | null;
}

const UNREAD_KEY = "LuauDefineUnreadKey";

const PARENT_WORD = "as";

function keysFrom(token: SyntaxNodeLike | null): SyntaxNodeLike[] {
  const keys: SyntaxNodeLike[] = [];
  for (let key = token; key?.name === UNREAD_KEY; key = key.nextSibling) keys.push(key);
  return keys;
}

function unreadOnHeaderLine(node: SyntaxNodeLike, line: TextSpan): SyntaxNodeLike | null {
  const token = firstUnexpectedHeaderToken(node);
  return token && token.name !== "LuauDefineBody" && token.from < line.to ? token : null;
}

export function amendHeaderOf(node: SyntaxNodeLike, line: TextSpan, read: Read): AmendHeader | null {
  const mode = amendModeOf(node, read);
  if (!mode) return null;
  const textOf = (part: SyntaxNodeLike | null | undefined) => (part ? read(part.from, part.to).trim() : "");
  const keyword = ownKeywordNode(node);
  const header = keyword ? node : defineHeader(node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : undefined;
  const kindNode = keyword ?? (header && getDescendent("LuauDefineKindName", header));
  const unread = keyword ? skippedHeaderToken(node, line.to) : unreadOnHeaderLine(node, line);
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

export const amendFormOf = ({ mode, kind, name, ownKeyword }: AmendHeader): string =>
  `${mode} ${kind}${name && (ownKeyword ? " " : ".")}${name} { … }`;

function ownKeywordRejection({ mode, kind, name, ownKeyword }: AmendHeader): Reported | undefined {
  const written = { kind, name: name || "NAME" };
  if (mode === "override") return report(diagnostics["merged-element"], written);
  return ownKeyword && name ? undefined : report(diagnostics["misread-replace-header"], written);
}

function pathRejection({ mode, kind, name, path }: AmendHeader, read: Read): Reported | undefined {
  if (path.length === 0) return undefined;
  if (!name) return report(diagnostics["unnamed-amendment"], { mode, kind });
  const keys = path.flatMap((key) => {
    const word = getDescendent("LuauUnreadName", key);
    return word ? [read(word.from, word.to)] : [];
  });
  if (keys.length === 0) return undefined;
  return report(diagnostics["path-in-amend-header"], { mode, kind, name, blocks: nestedBlocks(keys, "…") });
}

function suggestedForm(header: AmendHeader, word: string): string {
  const { mode, kind, name } = header;
  if (name || (kind && word === PARENT_WORD && mode === "override")) return amendFormOf(header);
  return amendFormOf({ ...header, kind: kind || "KIND", name: word && word !== PARENT_WORD ? word : "NAME" });
}

function unreadRejection(header: AmendHeader, line: TextSpan, read: Read): AmendRejection | undefined {
  const { mode, kind, unread } = header;
  if (!unread) return undefined;
  const word = unread.name === "LuauUnreadName" ? read(unread.from, unread.to) : "";
  if (kind === "define") {
    const target = word && read(unread.from, keysFrom(unread.nextSibling).at(-1)?.to ?? unread.to);
    return {
      report: report(diagnostics["define-in-amend-header"], { mode, target: target || "KIND.NAME" }),
      from: line.from,
      to: unread.from,
    };
  }
  const readable = lineTextSpan(line.from, unread.from, { read }) ?? line;
  return {
    report: report(diagnostics["unread-amend-header"], { mode, header: read(readable.from, readable.to), form: suggestedForm(header, word) }),
    from: readable.from,
    to: readable.to,
  };
}

export function amendRejection(node: SyntaxNodeLike, read: Read): AmendRejection | RefusedKind | undefined {
  const line = lineTextSpan(node.from, node.to, { read });
  const header = line && amendHeaderOf(node, line, read);
  if (!header) return undefined;
  const { from, to, mode, kind, name, ownKeyword, hasParent } = header;
  const target = OWN_KEYWORD_KINDS.has(kind) ? ownKeywordRejection(header) : pathRejection(header, read);
  if (target) return { report: target, from, to };
  const unnamedParent = ownKeyword ? parentWordWithoutName(node, line.to, read) : null;
  if (unnamedParent) {
    const missing = report(parentDiagnostics["missing-parent-name-in-amendment"], missingParentValues(node, `${mode} ${kind}`));
    return { report: missing, from: unnamedParent.from, to: unnamedParent.to };
  }
  const unread = unreadRejection(header, line, read);
  if (unread) return unread;
  if (!ownKeyword && !name) {
    if (mode === "replace") return { refusedKind: kind, from, to };
    if (hasParent) return { report: report(diagnostics["parent-on-whole-kind"], { kind }), from, to };
  }
  const body = ownKeyword ? keywordBraceBody(node) : defineBody(node);
  if (body && body.from < line.to) return undefined;
  return {
    report: report(diagnostics["unbraced-amend-body"], { mode, form: amendFormOf(header) }),
    from: line.from,
    to: line.to,
  };
}

export function appliedConfigKind(define: SyntaxNodeLike, read: Read): ConfigDefineKind | null {
  const kind = configKindOf(define, read);
  return kind && !amendRejection(define, read) ? kind : null;
}
