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

function luauStatements(stat: AstStat): AstStat[] {
  if (stat instanceof AstStatSparkdownExplicit) {
    const statements = luauStatements(stat.statement);
    if (statements[0]) statements[0].hasExplicitMark = true;
    return statements;
  }
  if (stat instanceof AstStatSparkdownStore) {
    const assignment = new AstStatAssign(stat.location, stat.vars, stat.values);
    assignment.hasSemicolon = stat.hasSemicolon;
    return [assignment];
  }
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
