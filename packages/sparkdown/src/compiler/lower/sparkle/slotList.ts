import type { SyntaxNode } from "@lezer/common";
import { findChildByName, firstDescendant } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { MANAGED_LAYOUTS } from "../../syntax/slotLists";
import { ErrorType } from "../../types/Error";
import type { SlotNode } from "../../types/sparkleTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";

export interface SlotOwner {
  kind: "layout" | "screen" | "component";
  name: string;
  slotted?: boolean;
  listed?: boolean;
}

export interface SlotParts {
  word: SyntaxNode;
  name: SyntaxNode | null;
  list: SyntaxNode | null;
}

const EXAMPLE = "as `slot { home | settings }`";

const NO_LIST = `A \`slot\` in a layout lists the layouts that show in it, ${EXAMPLE}`;

const SECOND_SLOT = "A layout has one `slot`: list every layout that shows in it there";

const COMPONENT_LIST = "A `slot` in a component takes no list: it is filled where the component is used";

const screenList = (name: string) =>
  `A \`slot\` in a screen takes no list: to list the layouts that show in it, declare \`${name}\` with \`layout\``;

const MISSING_BAR = `Put a \`|\` between the layouts in a \`slot\`, ${EXAMPLE}`;

const EMPTY_BAR = "This `|` has no layout after it: write a layout's name there, or remove the `|`";

const LAYOUT_NAMES = nodeNameSet(["LuauSparkleSlotLayoutName"]);

const INSTEAD_OF_BAR: ReadonlySet<string> = new Set([",", ";"]);

const report = (
  { from, to }: { from: number; to: number },
  message: string,
  ctx: LowerContext,
  severity: ErrorType = ErrorType.Warning,
): void => {
  ctx.diagnostics?.push({ message, severity, source: makeSource(from, to, ctx) });
};

function readEntries(list: SyntaxNode, ctx: LowerContext): { empty: boolean; names: SyntaxNode[] } {
  const names: SyntaxNode[] = [];
  let empty = true;
  let bar: SyntaxNode | undefined;
  let apart = true;
  const emptyBar = () => {
    if (bar) report(bar, EMPTY_BAR, ctx);
  };
  const content = findChildByName(list, "LuauSparkleSlotList_content");
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauSparkleSlotListBar") {
      emptyBar();
      bar = child;
      apart = true;
    } else if (child.name === "LuauSparkleSlotListEntry") {
      if (!apart) report(child, MISSING_BAR, ctx);
      empty = false;
      bar = undefined;
      apart = false;
      const name = firstDescendant(child, LAYOUT_NAMES);
      if (name) names.push(name);
    } else if (child.name === "LuauSparkleSlotListUnknown") {
      const separates = INSTEAD_OF_BAR.has(ctx.read(child.from, child.to));
      if (separates) report(child, MISSING_BAR, ctx);
      else report(child, "Invalid syntax", ctx, ErrorType.Error);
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
  if (owner.kind !== "layout") {
    if (list) report(list, owner.kind === "component" ? COMPONENT_LIST : screenList(owner.name), ctx);
    return {};
  }
  if (MANAGED_LAYOUTS.has(owner.name)) {
    report(word, `\`${owner.name}\` opens by itself and takes no \`slot\``, ctx);
    return {};
  }
  if (owner.slotted) report(word, SECOND_SLOT, ctx);
  if (owner.listed) return {};
  const { empty, names } = list ? readEntries(list, ctx) : { empty: true, names: [] };
  if (empty) {
    if (!owner.slotted) report(word, NO_LIST, ctx);
    owner.slotted = true;
    return {};
  }
  owner.slotted = true;
  owner.listed = true;
  if (name) {
    const written = ctx.read(name.from, name.to);
    report(name, `A \`slot\` in a layout takes no name: remove \`${written}\` and keep the list, ${EXAMPLE}`, ctx);
  }
  const entries = names.map((entry) => ctx.read(entry.from, entry.to));
  names.forEach((entry, index) => {
    if (MANAGED_LAYOUTS.has(entries[index]!)) {
      report(entry, `\`${entries[index]}\` opens by itself and cannot be listed in a slot`, ctx);
    }
  });
  return { entries };
}
