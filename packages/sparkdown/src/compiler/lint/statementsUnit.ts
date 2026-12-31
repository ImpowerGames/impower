import type { LuauUnit } from "../typecheck/bridge/LuauDocumentChecker";
import { AstStatBlock, type AstStat } from "../typecheck/luau/Ast";
import { Location, type Position } from "../typecheck/luau/Location";
import { forgottenByFunctions, inPlaceOrder } from "./functionWrites";
import { Offsets } from "./luauLintSupport";
import { unitStory } from "./storyStatements";

const LINE = 2 ** 24;
const of = ({ line, column }: Position): number => line * LINE + column;
const inWrittenOrder = { of, range: ({ begin, end }: Location) => ({ from: of(begin), to: of(end) }) };

export function inOrder<T extends { location: Location }>(placed: readonly T[]): T[] {
  return [...placed].sort(({ location: { begin: a } }, { location: { begin: b } }) => a.line - b.line || a.column - b.column);
}

export function statementsUnit(kind: LuauUnit["kind"], written: readonly AstStat[], key: readonly string[], movedBy = 0): LuauUnit {
  const statements = inOrder(written);
  const { begin } = statements[0]!.location;
  const end = statements.map(({ location }) => location.end).reduce((last, at) => (at.line > last.line || (at.line === last.line && at.column > last.column) ? at : last));
  const root = new AstStatBlock(new Location(begin, end), statements);
  const forgotten = forgottenByFunctions(root, inWrittenOrder).sort(inPlaceOrder);
  const story = forgotten.length > 0 ? unitStory(forgotten, "", new Offsets([], undefined)) : undefined;
  return {
    kind,
    root,
    errors: [],
    hotcomments: [],
    lines: Array.from({ length: end.line - begin.line + 1 }, (_, line) => begin.line + movedBy + line),
    firstLine: begin.line,
    key: [...key, ...(story ? [story.key] : [])].join("\u0000"),
    tokenRanges: [],
    markRanges: [],
    ...(story && { story }),
  };
}
