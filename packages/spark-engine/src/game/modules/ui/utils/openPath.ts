import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";

type LayoutOpening = Pick<LayoutInstruction, "control" | "name" | "to" | "written">;

export const openedTo = (e: LayoutOpening): readonly string[] =>
  e.control === LayoutVerb.open ? (e.to ?? []) : [];

export const opensInside = (e: LayoutOpening): boolean => openedTo(e.written ?? e).length > 0;

export const openedName = (e: LayoutOpening): string => openedTo(e)[0] ?? e.name;
