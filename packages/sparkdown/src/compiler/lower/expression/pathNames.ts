import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ERROR_NAME } from "../../typecheck/bridge/readLuauAst";
import {
  AstExpr,
  AstExprGlobal,
  AstExprIndexName,
  AstExprLocal,
  type AstLocal,
} from "../../typecheck/luau/Ast";
import type { Location } from "../../typecheck/luau/Location";
import type { LowerContext } from "../context";
import { declaredAt, placedAt } from "../luau/bodyLocalReads";
import { bindingName } from "../luau/functionBindings";
import { offsetAt, rangeOf } from "../luau/luauAst";
import { buildDebugMetadata } from "../weave/debugMetadata";

export interface PathName {
  name: string;
  location: Location;
  local?: AstLocal;
}

export function pathNames(expr: AstExpr): PathName[] | null {
  const names: PathName[] = [];
  let current = expr;
  while (current instanceof AstExprIndexName && current.op === ".") {
    if (current.index !== ERROR_NAME) {
      names.unshift({ name: current.index, location: current.indexLocation });
    }
    current = current.expr;
  }
  if (current instanceof AstExprGlobal) {
    names.unshift({ name: current.name, location: current.location });
  } else if (current instanceof AstExprLocal) {
    names.unshift({ name: current.local.name, location: current.location, local: current.local });
  } else {
    return null;
  }
  return names;
}

export function astIdentifier(
  name: PathName,
  ctx: LowerContext,
): Identifier {
  const identifier = new Identifier(bindingName(name.name));
  const range = rangeOf(name.location, ctx);
  identifier.debugMetadata = buildDebugMetadata(range.from, range.to, ctx);
  return identifier;
}

export function readIdentifier(name: PathName, ctx: LowerContext): Identifier {
  return placedAt(astIdentifier(name, ctx), offsetAt(name.location.begin, ctx), ctx, name.local);
}

export function readIdentifiers([first, ...members]: readonly PathName[], ctx: LowerContext): Identifier[] {
  return [readIdentifier(first!, ctx), ...members.map((name) => astIdentifier(name, ctx))];
}

export function declaredIdentifier(name: PathName, ctx: LowerContext): Identifier {
  return declaredAt(astIdentifier(name, ctx), offsetAt(name.location.begin, ctx), ctx);
}
