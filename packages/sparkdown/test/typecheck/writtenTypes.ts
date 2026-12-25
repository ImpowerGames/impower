import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { readLuauFile } from "../../src/compiler/typecheck/bridge/readLuauAst";
import { AstStatTypeAlias } from "../../src/compiler/typecheck/luau/Ast";

export {
  type AstType,
  AstTypeGroup,
  AstTypeOptional,
  AstTypeReference,
  AstTypeSingletonString,
  AstTypeTable,
  AstTypeUnion,
} from "../../src/compiler/typecheck/luau/Ast";

export function readTypeAliases(text: string): AstStatTypeAlias[] {
  const { root, errors } = readLuauFile(createSparkdownParser("inmemory:///types.luau").parse(text), text);
  if (errors.length) throw new Error(`Cannot read the type in ${JSON.stringify(text)}: ${JSON.stringify(errors)}`);
  return root.body.filter((statement) => statement instanceof AstStatTypeAlias);
}
