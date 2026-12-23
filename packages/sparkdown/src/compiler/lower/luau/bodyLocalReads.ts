import { AstLocal } from "../../typecheck/luau/Ast";
import { Location } from "../../typecheck/luau/Location";
import {
  LOCAL_MAYBE,
  LOCAL_OUT_OF_SCOPE,
  luauPositionOffset,
  type EnclosingLocals,
} from "../../typecheck/bridge/readLuauAst";
import type { LowerContext } from "../context";
import { rawContext } from "../memo/recordingContext";

export class BodyLocal extends AstLocal {
  constructor(name: string) {
    super(name, new Location(), undefined, 0, 0, undefined);
  }
}

export function bodyLocalAnswer(name: string, at: number, ctx: LowerContext): string {
  const answer = ctx.bodyLocals?.answer(name, at) ?? "";
  ctx.recordRead?.({ kind: "bodyLocal", value: `${name}=${answer}`, node: name, from: at });
  return answer;
}

export function bodyDeclarationAnswer(name: string, at: number, ctx: LowerContext): string {
  const answer = ctx.bodyLocals?.declared(name, at) ?? "";
  ctx.recordRead?.({ kind: "bodyDeclaration", value: `${name}=${answer}`, node: name, from: at });
  return answer;
}

export function answersDeclaration(answer: string): boolean {
  return answer !== "" && answer !== LOCAL_OUT_OF_SCOPE && answer !== LOCAL_MAYBE;
}

export function mayAnswerDeclaration(answer: string): boolean {
  return answer === LOCAL_MAYBE || answersDeclaration(answer);
}

export function enclosingLocals(documentText: string, ctx: LowerContext): EnclosingLocals | undefined {
  if (ctx.functionScopeStack?.length) return undefined;
  const { bodyLocals, luauCache } = rawContext(ctx);
  if (!bodyLocals) return undefined;
  return (name, location) => {
    const at = luauPositionOffset(location.begin, documentText, luauCache);
    return answersDeclaration(bodyLocals.answer(name, at)) ? new BodyLocal(name) : undefined;
  };
}
