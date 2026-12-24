import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";

type LayoutOpening = Pick<LayoutInstruction, "control" | "name" | "to">;

export const opensInside = (e: LayoutOpening): boolean => e.control === LayoutVerb.open && Boolean(e.to?.length);

export const openedName = (e: LayoutOpening): string => (opensInside(e) ? e.to![0]! : e.name);
