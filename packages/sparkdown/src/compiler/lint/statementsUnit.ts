import type { LuauUnit } from "../typecheck/bridge/LuauDocumentChecker";
import { AstStatBlock, type AstStat } from "../typecheck/luau/Ast";
import { Location } from "../typecheck/luau/Location";

export function statementsUnit(kind: LuauUnit["kind"], statements: AstStat[], key: readonly string[], movedBy = 0): LuauUnit {
  const { begin } = statements[0]!.location;
  const { end } = statements.at(-1)!.location;
  return {
    kind,
    root: new AstStatBlock(new Location(begin, end), statements),
    errors: [],
    hotcomments: [],
    lines: Array.from({ length: end.line - begin.line + 1 }, (_, line) => begin.line + movedBy + line),
    firstLine: begin.line,
    key: key.join("\u0000"),
    tokenRanges: [],
    markRanges: [],
  };
}
