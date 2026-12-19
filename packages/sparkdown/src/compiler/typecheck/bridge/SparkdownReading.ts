import {
  AstStatAssign,
  AstStatBlock,
  AstStatSparkdownChoose,
  AstStatSparkdownExplicit,
  AstStatSparkdownStore,
  isSparkdownNode,
  visitAst,
  type AstNode,
  type AstStat,
} from "../luau/Ast";
export { sparkdownValue, type SparkdownValue } from "../luau/AstUtils";

function luauStatements(stat: AstStat): AstStat[] {
  if (stat instanceof AstStatSparkdownExplicit) return luauStatements(stat.statement);
  if (stat instanceof AstStatSparkdownStore) return [new AstStatAssign(stat.location, stat.vars, stat.values)];
  if (stat instanceof AstStatSparkdownChoose) return [...stat.body.body, ...(stat.gather?.body ?? [])].flatMap(luauStatements);
  return [stat];
}

export function readSparkdownStatements(node: AstNode): void {
  visitAst(node, {
    visit(n) {
      if (n instanceof AstStatBlock && n.body.some(isSparkdownNode)) n.body = n.body.flatMap(luauStatements);
      return true;
    },
  });
}
