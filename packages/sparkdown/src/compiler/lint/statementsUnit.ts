import type { LuauUnit } from "../typecheck/bridge/LuauDocumentChecker";
import { AstStatBlock, type AstStat } from "../typecheck/luau/Ast";
import { Location } from "../typecheck/luau/Location";
import { forgottenByFunctions, inPlaceOrder, inWrittenOrder } from "./functionWrites";
import { Offsets } from "./luauLintSupport";
import { unitStory, type PlacedStatement } from "./storyStatements";

const forgottenInside = (root: AstStatBlock): PlacedStatement[] => forgottenByFunctions(root, inWrittenOrder).sort(inPlaceOrder);

export function inOrder<T extends { location: Location }>(placed: readonly T[]): T[] {
  return [...placed].sort(({ location: { begin: a } }, { location: { begin: b } }) => a.line - b.line || a.column - b.column);
}

export function statementsUnit(kind: LuauUnit["kind"], written: readonly AstStat[], key: readonly string[], movedBy = 0, forgottenIn = forgottenInside): LuauUnit {
  const statements = inOrder(written);
  const { begin } = statements[0]!.location;
  const end = statements.map(({ location }) => location.end).reduce((last, at) => (at.line > last.line || (at.line === last.line && at.column > last.column) ? at : last));
  const root = new AstStatBlock(new Location(begin, end), statements);
  const forgotten = forgottenIn(root);
  const story = forgotten.length > 0 ? unitStory(forgotten, "", new Offsets([], undefined)) : undefined;
  const placeOf = ({ location }: { location: Location }) => `${location.begin.line - begin.line}:${location.begin.column}`;
  const places = forgotten.flatMap((statement) => ("forgotten" in statement ? [`forget ${placeOf(statement.block)} ${statement.at} ${statement.forgotten.map((local) => `${local.name}@${placeOf(local)}`).join(" ")}`] : []));
  return {
    kind,
    root,
    errors: [],
    hotcomments: [],
    lines: Array.from({ length: end.line - begin.line + 1 }, (_, line) => begin.line + movedBy + line),
    firstLine: begin.line,
    key: [...key, ...places].join("\u0000"),
    tokenRanges: [],
    markRanges: [],
    ...(story && { story }),
  };
}
