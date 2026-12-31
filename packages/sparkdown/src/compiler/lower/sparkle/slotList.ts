import type { SyntaxNode } from "@lezer/common";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { findChildByName, firstDescendant } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { MANAGED_LAYOUTS } from "../../syntax/slotLists";
import unreadDiagnostics from "../../syntax/unreadSyntax.diagnostics.ts";
import type { SlotNode } from "../../types/sparkleTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import diagnostics from "./slotList.diagnostics.ts";

export interface SlotOwner {
  kind: "layout" | "component";
  name: string;
  slotted?: boolean;
  listed?: boolean;
}

export interface SlotParts {
  word: SyntaxNode;
  name: SyntaxNode | null;
  list: SyntaxNode | null;
}

const LAYOUT_NAMES = nodeNameSet(["LuauSparkleSlotLayoutName"]);

const push = ({ from, to }: { from: number; to: number }, reported: Reported, ctx: LowerContext): void => {
  ctx.diagnostics?.push({ report: reported, source: makeSource(from, to, ctx) });
};

function readEntries(list: SyntaxNode, ctx: LowerContext): { empty: boolean; names: SyntaxNode[] } {
  const names: SyntaxNode[] = [];
  let empty = true;
  let bar: SyntaxNode | undefined;
  let apart = true;
  const emptyBar = () => {
    if (bar) push(bar, report(diagnostics["empty-slot-entry"]), ctx);
  };
  const content = findChildByName(list, "LuauSparkleSlotList_content");
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauSparkleSlotListBar") {
      emptyBar();
      bar = child;
      apart = true;
    } else if (child.name === "LuauSparkleSlotListEntry") {
      if (!apart) push(child, report(diagnostics["unseparated-slot-layouts"]), ctx);
      empty = false;
      bar = undefined;
      apart = false;
      const name = firstDescendant(child, LAYOUT_NAMES);
      if (name) names.push(name);
    } else if (child.name === "LuauSparkleSlotListStraySeparator" || child.name === "LuauSparkleSlotListUnknown") {
      const isSeparator = child.name === "LuauSparkleSlotListStraySeparator";
      push(child, report(isSeparator ? diagnostics["unseparated-slot-layouts"] : unreadDiagnostics["invalid-syntax"]), ctx);
      bar = undefined;
      apart = true;
    }
  }
  emptyBar();
  return { empty, names };
}

export function readSlotList({ word, name, list }: SlotParts, ctx: LowerContext): Pick<SlotNode, "entries"> {
  const owner = ctx.sparkleSlots;
  if (!owner) return {};
  if (owner.kind === "component") {
    if (list) push(list, report(diagnostics["slot-list-in-component"]), ctx);
    return {};
  }
  if (MANAGED_LAYOUTS.has(owner.name)) {
    push(word, report(diagnostics["slot-in-managed-layout"], { layout: owner.name }), ctx);
    return {};
  }
  if (owner.slotted) push(word, report(diagnostics["second-slot"]), ctx);
  if (owner.listed) return {};
  const { empty, names } = list ? readEntries(list, ctx) : { empty: true, names: [] };
  if (empty) {
    if (!owner.slotted) push(word, report(diagnostics["unlisted-slot"]), ctx);
    owner.slotted = true;
    return {};
  }
  owner.slotted = true;
  owner.listed = true;
  if (name) {
    push(name, report(diagnostics["named-slot-list"], { name: ctx.read(name.from, name.to) }), ctx);
  }
  const entries = names.map((entry) => ctx.read(entry.from, entry.to));
  names.forEach((entry, index) => {
    if (MANAGED_LAYOUTS.has(entries[index]!)) {
      push(entry, report(diagnostics["managed-layout-in-slot"], { layout: entries[index]! }), ctx);
    }
  });
  return { entries };
}
