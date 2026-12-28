import type { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { LOCAL_MAYBE, LOCAL_OUT_OF_SCOPE, type BindingPaths } from "../../typecheck/bridge/readLuauAst";
import type { AstLocal } from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { rawContext } from "../memo/recordingContext";
import { offsetAt } from "./luauAst";

export function bodyLocalAnswer(name: string, at: number, ctx: LowerContext): string {
  const answer = ctx.bodyLocals?.answer(name, at) ?? "";
  ctx.recordRead?.({ kind: "bodyLocal", value: `${name}=${answer}`, node: name, from: at });
  return answer;
}

export function bodyBindingPaths(name: string, at: number, ctx: LowerContext): BindingPaths {
  const paths = ctx.bodyLocals?.bindingPaths(name, at) ?? "none";
  ctx.recordRead?.({ kind: "bindingPaths", value: `${name}=${paths}`, node: name, from: at });
  return paths;
}

export function bodyDeclarationAnswer(name: string, at: number, ctx: LowerContext): string {
  const answer = ctx.bodyLocals?.declared(name, at) ?? "";
  ctx.recordRead?.({ kind: "bodyDeclaration", value: `${name}=${answer}`, node: name, from: at });
  return answer;
}

export function localPlace(name: string, at: number, ctx: LowerContext): string {
  if (ctx.functionScopeStack?.length) return "";
  const place = ctx.bodyLocals?.place(name, at) ?? "";
  ctx.recordRead?.({ kind: "localPlace", value: `${name}=${place}`, node: name, from: at });
  return place;
}

export function declaredPlace(name: string, at: number, ctx: LowerContext): string {
  if (ctx.functionScopeStack?.length) return "";
  const place = ctx.bodyLocals?.declaredPlace(name, at) ?? "";
  ctx.recordRead?.({ kind: "declaredPlace", value: `${name}=${place}`, node: name, from: at });
  return place;
}

export function placedAt(identifier: Identifier, at: number, ctx: LowerContext, local?: AstLocal): Identifier {
  if (ctx.functionScopeStack?.length) return identifier;
  if (!local || listsLocal(local, ctx)) identifier.place = localPlace(identifier.name, at, ctx);
  return identifier;
}

export function declaredAt(identifier: Identifier, at: number, ctx: LowerContext): Identifier {
  identifier.place = declaredPlace(identifier.name, at, ctx);
  return identifier;
}

export function listsLocal({ name, location }: AstLocal, ctx: LowerContext): boolean {
  return !!rawContext(ctx).bodyLocals?.declared(name, offsetAt(location.begin, ctx));
}

export function answersDeclaration(answer: string): boolean {
  return answer !== "" && answer !== LOCAL_OUT_OF_SCOPE && answer !== LOCAL_MAYBE;
}

export function mayAnswerDeclaration(answer: string): boolean {
  return answer === LOCAL_MAYBE || answersDeclaration(answer);
}
