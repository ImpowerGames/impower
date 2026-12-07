import { createSparkdownParser } from "../../src/compiler/utils/createSparkdownParser";

const CUE_PARTS = {
  DialogueCharacterDirectives: "directives",
  DialogueCharacterName: "name",
  DialogueCharacterAsKeyword: "as",
  DialogueCharacterSpeaker: "speaker",
  DialogueCharacterParenthetical: "parenthetical",
  DialogueCharacterPositionContent: "variant",
} as const;

export function treeCueParts(cue: string): Record<string, string> {
  const prefix = "scene start\n  ";
  const source = `${prefix}${cue}: Hello.\nend\n`;
  const lineEnd = prefix.length + cue.length;
  const parts: Record<string, string> = {};
  createSparkdownParser()
    .parse(source)
    .iterate({
      enter: (node) => {
        if (node.from >= lineEnd) return false;
        const part = Object.hasOwn(CUE_PARTS, node.name)
          ? CUE_PARTS[node.name as keyof typeof CUE_PARTS]
          : undefined;
        if (part && parts[part] === undefined) {
          parts[part] = source.slice(node.from, node.to).trim();
          return false;
        }
        return undefined;
      },
    });
  if (parts["name"] === undefined && Object.keys(parts).length > 0) parts["name"] = "";
  return parts;
}
