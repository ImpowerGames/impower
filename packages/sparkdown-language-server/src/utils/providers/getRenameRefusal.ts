import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { storyTextRun } from "@impower/sparkdown/src/compiler/lower";
import { characterNames } from "@impower/sparkdown/src/compiler/syntax";
import { createSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode } from "@lezer/common";
import { type TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";
import { linkedTypes } from "./getReferences";

export const NAME_REGEX = /^[_\p{L}][_\p{L}\p{N}]*(?:@[_\p{L}\p{N}]+)*$/u;

let cueParser: TextmateGrammarParser | undefined;

const CUE_SCENE_START = "scene start\n  ";

const CHOICE_CUE_START = "scene start\n  choose\n    * ";

const readsWholeName = (text: string, from: number, name: string, within: string | null): boolean => {
  cueParser ??= createSparkdownParser();
  let found = false;
  let inside = within === null;
  cueParser.parse(text).iterate({
    enter: (node) => {
      if (node.name === within) {
        inside = true;
      }
      if (node.name === "DialogueCharacterName") {
        found ||= inside && node.from === from && node.to === from + name.length;
        return false;
      }
      return !found;
    },
  });
  return found;
};

const isCueName = (name: string, quotes: ReadonlySet<string>, inChoice: boolean): boolean => {
  if (!name || name.includes("\\") || [...quotes].some((q) => name.includes(q))) {
    return false;
  }
  if (!readsWholeName(`${CUE_SCENE_START}${name}:\n    Hello.\nend\n`, CUE_SCENE_START.length, name, null)) {
    return false;
  }
  return (
    !inChoice ||
    readsWholeName(
      `${CHOICE_CUE_START}${name}: Hello.\n  end\nend\n`,
      CHOICE_CUE_START.length,
      name,
      "ChoiceCue",
    )
  );
};

export interface StoryTextSlot {
  before: string;
  after: string;
}

const STORY_TEXT_NAME_START = "define character.slot {\n  name = ";

const showsAsWritten = (name: string, slot: StoryTextSlot): boolean => {
  cueParser ??= createSparkdownParser();
  const literal = `${slot.before}${name}${slot.after}`;
  const text = `${STORY_TEXT_NAME_START}${literal}\n}\n`;
  let found: SyntaxNode | null = null;
  cueParser.parse(text).iterate({
    enter: (node) => {
      if (found) {
        return false;
      }
      if (node.name === "LuauStoryTextLiteral") {
        found = node.node;
        return false;
      }
      return true;
    },
  });
  const node = found as SyntaxNode | null;
  if (!node || node.from !== STORY_TEXT_NAME_START.length || node.to !== STORY_TEXT_NAME_START.length + literal.length) {
    return false;
  }
  const run = storyTextRun(node, { read: (from, to) => text.slice(from, to) });
  return run?.from === STORY_TEXT_NAME_START.length + slot.before.length && run.text === name;
};

const IGNORED_DECLARATIONS = new Set(["end", "param", "loop"]);

const ASSET_TYPES = new Set(["image", "audio", "video", "font"]);

export const getRenameRefusal = (
  workspace: Pick<
    SparkdownLanguageServerWorkspace,
    "uris" | "document" | "annotations" | "findFiles"
  >,
  program: SparkProgram | undefined,
  currentName: string,
  newName: string,
  resolvedSymbolIds: readonly string[] | undefined,
  cueQuotes?: ReadonlySet<string>,
  cueInChoice = false,
  cueStoryTexts: readonly StoryTextSlot[] = [],
  cueNameInDefine = true,
  hasDeclaration = true,
): string | null => {
  if (
    !hasDeclaration &&
    resolvedSymbolIds?.includes(`texteffect.${currentName}`) &&
    getContextEntry(program?.context, "texteffect", currentName) !== undefined
  ) {
    return `${currentName} is a built-in texteffect and cannot be renamed.`;
  }
  if (cueQuotes) {
    const character = cueNameInDefine ? "" : characterNames(program?.context)[currentName];
    if (character) {
      return `${currentName} names character.${character}, whose define writes that name in a form rename cannot change, such as story text styled in parts, an escape or single quotes. Change the name and its cues by hand.`;
    }
    if (!isCueName(newName, cueQuotes, cueInChoice)) {
      return cueInChoice
        ? `${newName || "An empty name"} is not a valid cue name for a choice option. A cue name is text a line of dialogue can start with before its colon: no :, { or }, no comment, no (…) or […] at its end, no space at either end, no backslash and no quote that would close its string. On a choice option it also holds no [, ], #, < or > and does not start with (.`
        : `${newName || "An empty name"} is not a valid cue name. A cue name is text a line of dialogue can start with before its colon: no :, { or }, no comment, no (…) or […] at its end, no space at either end, no backslash and no quote that would close its string.`;
    }
    if (cueStoryTexts.some((slot) => !showsAsWritten(newName, slot))) {
      return `${newName} cannot name this character: its name is written as story text, where ${newName} would not show as written. Leave out backticks and story marks such as *, _ or <tags>.`;
    }
  } else if (!NAME_REGEX.test(newName)) {
    return `${newName || "An empty name"} is not a valid name. A name starts with a letter or _ and has only letters, digits and _, with an @ allowed between two of them.`;
  }
  if (newName === currentName) {
    return null;
  }
  const taken = `${newName} is already a name in this story.`;
  for (const id of resolvedSymbolIds ?? []) {
    const dot = id.indexOf(".");
    if (dot < 0) {
      continue;
    }
    const type = id.slice(0, dot);
    for (const each of [type, ...linkedTypes(program, type)]) {
      if (getContextEntry(program?.context, each, newName) !== undefined) {
        return taken;
      }
      if (ASSET_TYPES.has(each) && workspace.findFiles(newName, each).length) {
        return taken;
      }
    }
  }
  for (const uri of workspace.uris()) {
    const document = workspace.document(uri);
    const declarations = workspace.annotations(uri)?.declarations.iter();
    while (document && declarations?.value) {
      if (
        !IGNORED_DECLARATIONS.has(declarations.value.type) &&
        document.read(declarations.from, declarations.to).trim() === newName
      ) {
        return taken;
      }
      declarations.next();
    }
  }
  return null;
};
