import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";

export function parsedChildren(node: ParsedObject): ParsedObject[] {
  const content = node.content ?? [];
  if (!(node instanceof FunctionCall)) {
    return content;
  }
  const seen = new Set(content);
  if (seen.has(node.proxyDivert)) {
    return content;
  }
  const args = node.args.filter((arg) => !seen.has(arg));
  return args.length > 0 ? [...content, ...args] : content;
}
