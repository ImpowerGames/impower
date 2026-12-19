import type { SyntaxNode } from "@lezer/common";
import { Location } from "../luau/Location";
import { LuauDocumentCache } from "./luauDocumentCache";
import { loweredReadingEnd } from "./LuauUnitNodes";
import { luauOffsetPosition, luauPositionOffset, type LuauSyntaxError } from "./readLuauAst";

export function closureReadingErrors(
  errors: readonly LuauSyntaxError[],
  body: SyntaxNode,
  documentText: string,
  cache?: LuauDocumentCache,
): LuauSyntaxError[] {
  if (body.name !== "LuauSparkleHandlerClosure") return [...errors];
  const docCache = cache ?? new LuauDocumentCache();
  const end = loweredReadingEnd(body);
  const brace = body.getChild("LuauSparkleHandlerClosure_end");
  const out: LuauSyntaxError[] = [];
  for (const error of errors) {
    const from = luauPositionOffset(error.location.begin, documentText, docCache);
    const to = luauPositionOffset(error.location.end, documentText, docCache);
    if (to !== end) {
      out.push(error);
      continue;
    }
    if (!brace || brace.from === brace.to) {
      if (from !== to) out.push(error);
      continue;
    }
    if (/got <eof>(?=;|$)/.test(error.message)) continue;
    const message = error.message.replace(/got 'end'(?=;|$)/, "got '}'");
    if (message === error.message) {
      out.push(error);
      continue;
    }
    const begin = from === to ? luauOffsetPosition(brace.from, documentText, docCache) : error.location.begin;
    out.push({ ...error, message, location: new Location(begin, luauOffsetPosition(brace.to, documentText, docCache)) });
  }
  return out;
}
