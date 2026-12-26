import { Argument } from "./Argument";
import { FlowBase } from "./Flow/FlowBase";
import { FlowLevel } from "./Flow/FlowLevel";
import { Identifier } from "./Identifier";
import { ParsedObject } from "./Object";

export class Knot extends FlowBase {
  get flowLevel(): FlowLevel {
    return FlowLevel.Knot;
  }

  constructor(
    name: Identifier,
    topLevelObjects: ParsedObject[],
    args: Argument[],
    isFunction: boolean,
  ) {
    super(name, topLevelObjects, args, isFunction);
  }

  override get typeName(): string {
    return this.isFunction ? "Function" : "Knot";
  }
}
