import type { Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { readCueNode } from "../../../lower/display/cueSource";
import { ancestorMatching } from "../../../syntax/cstTraversal";
import { CHARACTER_ALIAS_ID, cueNameSpellings } from "../../../syntax/dialogue";
import { nodeNameSet } from "../../../syntax/ruleNames";
import type { SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import { SparkdownAnnotation } from "../../SparkdownAnnotation";
import type { Reference } from "../ReferenceAnnotator";

type ReadText = (from: number, to: number) => string;
type RefRange = Range<SparkdownAnnotation<Reference>>;

const DIALOGUE_CHARACTER = nodeNameSet(["DialogueCharacter"]);

export function collectCueReference(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange | null | undefined {
  if (nodeRef.name === "DialogueCharacterSpeaker") {
    const name = read(nodeRef.from, nodeRef.to);
    return SparkdownAnnotation.mark<Reference>({
      symbolIds: ["character." + name],
      selectors: [{ types: ["character"], name }],
      kind: "read",
      linkable: true,
    }).range(nodeRef.from, nodeRef.to);
  }
  if (nodeRef.name === "DialogueCharacterName") {
    const cue = ancestorMatching(nodeRef.node, DIALOGUE_CHARACTER);
    if (cue && getDescendent("DialogueCharacterSpeaker", cue)) {
      return null;
    }
    const written = read(nodeRef.from, nodeRef.to);
    const compiled = cue && readCueNode(cue, { read });
    const spellings = compiled ? cueNameSpellings(compiled.name) : [written];
    return SparkdownAnnotation.mark<Reference>({
      symbolIds: spellings.flatMap((name) => [
        "character." + name,
        "character.?.name=" + name,
        CHARACTER_ALIAS_ID + name,
      ]),
      selectors: spellings.flatMap((name) => [
        { types: ["character"], name, displayName: written },
        { types: ["character"], property: "name", value: name },
        { types: ["character"], property: "aliases", value: name },
      ]),
      kind: "read",
      linkable: true,
      firstMatchOnly: true,
    }).range(nodeRef.from, nodeRef.to);
  }
  return undefined;
}
