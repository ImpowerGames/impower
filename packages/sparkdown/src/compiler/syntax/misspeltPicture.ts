import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { commentAt } from "./codeComments";
import { PICTURE_KIND } from "./luauTreeHelpers";
import { isExplicitRuleName } from "./ruleNames";

const FUNCTIONS: ReadonlySet<string> = new Set(["LuauFunctionDefinition", "LuauMethodDefinition"]);

const NAME_WITH_OPTIONS =
  /(\w+(?:@\w+)*)(?::[a-zA-Z0-9]+(?:_[a-zA-Z0-9]+)*(?:[.][a-zA-Z0-9]+(?:_[a-zA-Z0-9]+)*)?)+(?=[ \t]*(?:$|[\r\n,;)}\]]|--))/y;

const OPENING = /\[=*\[?|<<?|[^]?/y;

const CALL_START = /^(?:<<|["'({]|\[=*\[)$/;

function isDefinitionValue(node: SyntaxNodeLike): boolean {
  for (let around = node.parent; around; around = around.parent) {
    if (FUNCTIONS.has(around.name)) return false;
    if (around.name === "LuauDefine") return true;
  }
  return false;
}

function nextCodeAt(text: string, from: number): number {
  let at = from;
  for (;;) {
    while (/\s/.test(text.charAt(at))) at++;
    const comment = commentAt(text, at);
    if (!comment) return at;
    at = comment.to;
  }
}

export function misspeltPicture(path: SyntaxNodeLike, text: string, noteRead?: (from: number, to: number) => void): string | undefined {
  if (!isExplicitRuleName(path.name, "LuauAccessPath")) return undefined;
  NAME_WITH_OPTIONS.lastIndex = path.from;
  const written = NAME_WITH_OPTIONS.exec(text);
  if (!written || written[1] === PICTURE_KIND || !isDefinitionValue(path)) return undefined;
  const end = path.from + written[0].length;
  const next = nextCodeAt(text, end);
  OPENING.lastIndex = next;
  const opening = OPENING.exec(text)![0];
  noteRead?.(end, next + opening.length + 1);
  return CALL_START.test(opening) ? undefined : written[0];
}

export function isInMisspeltPicture(node: SyntaxNodeLike, text: string): boolean {
  let path = node.parent;
  while (path && !isExplicitRuleName(path.name, "LuauAccessPath")) path = path.parent;
  return path !== null && misspeltPicture(path, text) !== undefined;
}
