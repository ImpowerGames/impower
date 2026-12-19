import type { Range } from "@codemirror/state";
import { LayoutVerb } from "../../../../../language/sparkdown.layout-verbs";
import {
  DIRECTIVE_KINDS_WITH_SEVERAL_WITHS,
  directiveOwners,
  directiveValueKind,
  pictureNamesOf,
  usingRefusalOf,
  type DirectiveWord,
  type SourceDirective,
} from "../../../syntax/directives";
import { layoutDirectiveTargetTypes } from "../../../syntax/styleSyntax";
import { SparkdownAnnotation } from "../../SparkdownAnnotation";
import type { Reference } from "../ReferenceAnnotator";

type RefRange = Range<SparkdownAnnotation<Reference>>;

function loadTargetReference(
  name: string,
  nodeRef: { from: number; to: number },
): RefRange {
  return SparkdownAnnotation.mark<Reference>({
    usage: "divert",
    symbolIds: ["." + name, name, `world.${name}`],
    firstMatchOnly: true,
    kind: "read",
  }).range(nodeRef.from, nodeRef.to);
}

function shownReference(
  word: DirectiveWord,
  types: string[],
  displayType?: string,
  name = word.text,
  extra: Partial<Reference> = {},
): RefRange {
  return SparkdownAnnotation.mark<Reference>({
    selectors: [{ types, name, ...(displayType ? { displayType } : {}) }],
    symbolIds: types.map((type) => `${type}.${name}`),
    kind: "read",
    linkable: true,
    ...extra,
  }).range(word.from, word.to);
}

function clauseValues(
  owned: SourceDirective["clauses"],
  keyword: string,
): DirectiveWord[] {
  return owned
    .filter((clause) => clause.word.text === keyword && clause.value && directiveValueKind(clause.value.text) === "name")
    .map((clause) => clause.value!);
}

function audioDirectiveReferences(
  directive: SourceDirective,
  owned: SourceDirective["clauses"],
): RefRange[] {
  const references: RefRange[] = [];
  if (directive.target) references.push(shownReference(directive.target, ["channel"]));
  for (const name of directive.names) {
    if (directiveValueKind(name.text) === "name" && name.text !== "none") {
      references.push(shownReference(name, ["layeredaudio", "audio", "synth"], "audio"));
    }
  }
  for (const value of clauseValues(owned, "with")) {
    references.push(shownReference(value, ["modulation"]));
  }
  return references;
}

function targetDirectiveReferences(directive: SourceDirective): RefRange[] {
  const references: RefRange[] = [];
  const { kind, target } = directive;
  const control = directive.control?.text;
  if (kind === "layout" && control === LayoutVerb.navigate) {
    if (target) references.push(shownReference(target, [...layoutDirectiveTargetTypes(control)], "screen"));
    if (directive.destination && directiveValueKind(directive.destination.text) === "name") {
      references.push(shownReference(directive.destination, ["layout"], "layout"));
    }
  } else if (kind === "layout") {
    if (target) references.push(shownReference(target, [...layoutDirectiveTargetTypes(control ?? "")], "layout"));
  } else if (kind === "load") {
    if (target) references.push(loadTargetReference(target.text, target));
  } else if (kind === "cutscene") {
    if (target && !target.text.includes("+")) references.push(shownReference(target, ["video"], "video"));
  } else if (target) {
    references.push(
      shownReference(target, ["layer"], "layer", target.text, {
        interdependentIds: [`style.${target.text}`],
        ...(control === "hide" || control === "animate" ? { castTarget: true } : {}),
      }),
    );
  }
  return references;
}

function imageNameReferences(directive: SourceDirective): RefRange[] {
  if (directive.kind === "cutscene") return [];
  const references: RefRange[] = [];
  for (const name of directive.names) {
    const pictures = pictureNamesOf(name.text);
    if (!pictures) continue;
    const { base, filtered } = pictures;
    const baseWord = { text: base, from: name.from, to: name.from + base.length };
    if (directive.kind === "load") {
      references.push(loadTargetReference(base, baseWord));
      continue;
    }
    if (filtered) references.push(shownReference(name, ["filteredimage", "layeredimage", "image", "graphic"], "image", filtered));
    references.push(
      shownReference(
        baseWord,
        ["filteredimage", "layeredimage", "image", "graphic", "video"],
        "image",
        baseWord.text,
        filtered ? { look: filtered } : {},
      ),
    );
  }
  return references;
}

function clauseDirectiveReferences(
  directive: SourceDirective,
  owned: SourceDirective["clauses"],
): RefRange[] {
  const references: RefRange[] = [];
  const { kind } = directive;
  const refusal = usingRefusalOf(directive);
  const usingClause = owned.find((clause) => clause.word.text === "using");
  const writtenUsing = usingClause ? (usingClause.value?.text ?? "") : undefined;
  for (const value of clauseValues(owned, "with")) {
    if (kind === "load" || kind === "cutscene") {
      references.push(shownReference(value, ["transition", "animation"], "transition or animation"));
    } else {
      references.push(
        shownReference(value, ["animation"], "animation", value.text, {
          otherKind: {
            word: "using",
            kind: "transition",
            ...(refusal && refusal !== "sound"
              ? { refusal }
              : writtenUsing !== undefined
                ? { beside: writtenUsing }
                : {}),
          },
        }),
      );
    }
  }
  for (const value of clauseValues(owned, "using")) {
    if (refusal === "clear") {
      references.push(shownReference(value, ["transition", "animation"], "transition or animation"));
    } else {
      references.push(shownReference(value, ["transition"], "transition", value.text, { otherKind: { word: "with", kind: "animation" } }));
    }
  }
  for (const value of clauseValues(owned, "ease")) {
    references.push(shownReference(value, ["ease"], "ease"));
  }
  if (kind === "image") {
    for (const value of [...clauseValues(owned, "at"), ...clauseValues(owned, "to")]) {
      references.push(shownReference(value, ["framing"], "framing"));
    }
  }
  return references;
}

export function collectDirectiveReferences(directive: SourceDirective): RefRange[] {
  if (directive.kind === "text") {
    return [];
  }
  const owned = DIRECTIVE_KINDS_WITH_SEVERAL_WITHS.includes(directive.kind)
    ? directive.clauses
    : directiveOwners(directive.kind, directive.clauses).line;
  if (directive.bracket === "audio") {
    return audioDirectiveReferences(directive, owned);
  }
  return [
    ...targetDirectiveReferences(directive),
    ...imageNameReferences(directive),
    ...clauseDirectiveReferences(directive, owned),
  ];
}
