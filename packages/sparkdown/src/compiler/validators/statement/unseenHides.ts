import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { PICTURE_ELEMENT_NAME, sameTargetElement } from "../../utils/elementMatch";
import { cueVariant } from "../../utils/readCue";
import { directiveOwners, readSourceDirective } from "../../utils/readDirective";
import type { NodeView, Outcome, StatementValidator } from "../contracts";
import { ELEMENT_LABEL } from "../tables/layoutElements";
import { viewReader } from "../viewReader";

export const UNSEEN_HIDE_CODE = "unseen-hide";

const UNSEEN_HIDE_WITH =
  "This `with` is not seen: the picture is hidden at once. Give the hide a length (`over 1s`), a delay (`after 1s`) or a transition (`using fade`).";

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
    return playing.map(
      ({ word, to }): Outcome => ({
        kind: "diagnostic",
        from: word.from,
        to,
        code: UNSEEN_HIDE_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: UNSEEN_HIDE_WITH },
      }),
    );
  },
};
