import {
  AstStatAssign,
  AstStatBlock,
  AstStatSparkdownChoose,
  AstStatSparkdownExplicit,
  AstStatSparkdownStore,
  isSparkdownNode,
  visitAst,
  type AstExpr,
  type AstExprGlobal,
  type AstNode,
  type AstStat,
  type AstType,
} from "../luau/Ast";
import type { Location } from "../luau/Location";

export class AstStatStoreAssign extends AstStatAssign {
  declare vars: AstExprGlobal[];

  constructor(
    location: Location,
    vars: AstExprGlobal[],
    readonly annotations: readonly (AstType | undefined)[],
    values: AstExpr[],
    readonly equalsSignLocation: Location | undefined,
  ) {
    super(location, vars, values);
  }
}

function luauStatements(stat: AstStat): AstStat[] {
  if (stat instanceof AstStatSparkdownExplicit) {
    const statements = luauStatements(stat.statement);
    if (statements[0]) statements[0].explicitMark = stat.explicitMark;
    return statements;
  }
  if (stat instanceof AstStatSparkdownStore) {
    const assignment = new AstStatStoreAssign(stat.location, stat.vars, stat.annotations, stat.values, stat.equalsSignLocation);
    assignment.hasSemicolon = stat.hasSemicolon;
    return [assignment];
  }
  if (stat instanceof AstStatSparkdownChoose) return [...stat.body.body, ...(stat.gather?.body ?? [])].flatMap(luauStatements);
  return [stat];
}

const statementsRead = new WeakSet<AstNode>();

export function readSparkdownStatements(node: AstNode): void {
  if (statementsRead.has(node)) return;
  statementsRead.add(node);
  visitAst(node, {
    visit(n) {
      if (n instanceof AstStatBlock && n.body.some(isSparkdownNode)) n.body = n.body.flatMap(luauStatements);
      return true;
    },
  });
}
