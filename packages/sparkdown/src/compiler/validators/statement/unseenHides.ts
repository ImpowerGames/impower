import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { PICTURE_ELEMENT_NAME, sameTargetElement } from "../../syntax/styleSyntax";
import { cueVariant } from "../../syntax/dialogue";
import { directiveOwners, readSourceDirective } from "../../syntax/directives";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { ELEMENT_LABEL } from "../tables/layoutElements";
import { viewReader } from "../viewReader";
import diagnostics from "./unseenHides.diagnostics.ts";

const isZero = (value: unknown) => parseFloat(String(value ?? 0)) === 0;

function spokenVariant(directive: NodeView): string | undefined {
  for (let node: NodeView | null = directive; node; node = node.parent) {
    if (!node.name.endsWith("Dialogue")) continue;
    const bracket = getDescendent("DialogueCharacterPosition", node)?.text();
    return bracket === undefined ? undefined : cueVariant(bracket.slice(bracket.indexOf("[") + 1, bracket.lastIndexOf("]")));
  }
  return undefined;
}

export const UNSEEN_HIDES: StatementValidator<NodeView> = {
  name: "unseen-hides",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    if (directive?.kind !== "image" || directive.control?.text !== "hide") return [];
    const owners = directiveOwners(directive.kind, directive.clauses);
    if (owners.withs.length === 0 || owners.using) return [];
    if (owners.line.some((clause) => clause.word.text === "over" || clause.word.text === "after")) return [];
    const animation = (name: string): any => read.entry("animation", name);
    const hide = animation("hide");
    if (!hide || !isZero(hide.timing?.duration) || !isZero(hide.timing?.delay)) return [];
    const layer = directive.target?.text ?? "";
    const typewriter = (name: string): any => read.entry("typewriter", name);
    const variant = spokenVariant(node);
    const written = (variant ? typewriter(variant) : undefined) ?? typewriter(layer) ?? typewriter("$default");
    if (!isZero(written?.fade_duration)) return [];
    const element = directive.names.length > 0 ? PICTURE_ELEMENT_NAME : (read.get(ELEMENT_LABEL, layer) ?? layer);
    const playing = owners.withs.flatMap((entry) => {
      const played = entry.name && animation(entry.name.text);
      return played ? [{ word: entry.word, to: entry.name!.to, played }] : [];
    });
    const setsOpacity = playing.some(
      ({ played }) =>
        sameTargetElement(element, played.target?.$name, hide.target?.$name) &&
        (played.keyframes ?? []).some((keyframe: any) => keyframe?.opacity != null),
    );
    if (setsOpacity) return [];
    return playing.map(({ word, to }) => validationDiagnostic(report(diagnostics["unseen-hide"]), word.from, to));
  },
};
