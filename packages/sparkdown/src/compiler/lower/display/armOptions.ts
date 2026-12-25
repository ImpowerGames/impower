import type { SyntaxNode } from "@lezer/common";
import { Choice } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { holdsMenuOption, optionBodyEnd } from "../../syntax/alternators";
import type { LowerContext } from "../context";
import {
  closeStatement,
  openBody,
  openStatement,
  recordChoiceBody,
  type BodyShape,
} from "../memo/statementShape";
import type { AlternatorArm } from "./alternators";

interface ArmOption {
  choice: Choice;
  body: BodyShape | undefined;
}

type LowerInto = (arm: AlternatorArm) => void;

export class ArmOptions {
  protected readonly raises: boolean;

  protected option: ArmOption | null = null;

  constructor(
    arms: SyntaxNode | null,
    protected readonly ctx: LowerContext,
  ) {
    this.raises = !!arms && holdsMenuOption(arms) && ctx.inChoosePreamble === true;
  }

  startArm(): void {
    this.option = null;
  }

  leavesBody(part: readonly SyntaxNode[]): boolean {
    return this.raises && (part[0]!.name === "Choice" || holdsMenuOption(part[0]!));
  }

  lower(part: readonly SyntaxNode[], arm: AlternatorArm, lowerInto: LowerInto): void {
    if (!this.raises) {
      lowerInto(arm);
      return;
    }
    const first = part[0]!;
    const isOption = first.name === "Choice";
    if (this.leavesBody(part)) this.option = null;
    this.ctx.inChoosePreamble = !this.option && !isOption;
    if (this.option) {
      this.lowerInBody(part, this.option, lowerInto);
      return;
    }
    const before = arm.body.length;
    lowerInto(arm);
    if (isOption) this.option = this.open(first, arm.body.slice(before));
  }

  finish(): void {
    if (this.raises) this.ctx.inChoosePreamble = true;
  }

  protected open(node: SyntaxNode, raised: readonly ParsedObject[]): ArmOption | null {
    const choice = raised.find((obj) => obj instanceof Choice);
    if (!choice) return null;
    const body = openBody(this.ctx, node.from, node.to, optionBodyEnd(node));
    if (body) recordChoiceBody(choice, body);
    return { choice, body };
  }

  protected lowerInBody(
    part: readonly SyntaxNode[],
    { choice, body }: ArmOption,
    lowerInto: LowerInto,
  ): void {
    const first = part[0]!;
    const last = part[part.length - 1]!;
    const shape = body ? openStatement(this.ctx, first) : undefined;
    const held: AlternatorArm = { key: null, body: [], from: first.from, to: last.to };
    try {
      lowerInto(held);
    } finally {
      if (shape && body) closeStatement(this.ctx, shape, body, last, held.body, 0);
    }
    for (const obj of held.body) choice.innerContent.AddContent(obj);
  }
}
