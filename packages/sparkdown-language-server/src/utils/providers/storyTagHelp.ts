import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { inPlainDefineKey } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { markTags } from "@impower/sparkdown/src/display/shorthandTags";
import {
  DELIVERY_TAGS,
  EFFECT_TAGS,
  LOOK_TAGS,
  STORY_TAG_HELP,
  readStoryTag,
  type StoryTagHelp,
} from "@impower/sparkdown/src/display/storyTags";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Position,
  type Range,
} from "vscode-languageserver";

const TAG_BEFORE = /<([_\p{L}][_\p{L}\p{N}-]*\*?|\/[_\p{L}\p{N}-]*|!|\/!)?$/u;

const ARGUMENT_AFTER = /^[_\p{L}\p{N}-]*\*?[ \t]*=/u;

const STORY_TEXT_CONTAINERS = new Set<SparkdownNodeName>([
  "TextChunk",
  "ChoiceStartTextContent",
  "ChoiceOnlyTextContent",
  "ChoiceInnerTextContent",
  "ChoiceStartSpanText",
  "ChoiceOnlySpanText",
  "ChoiceInnerSpanText",
  "ChoiceStartText",
  "ChoiceOnlyText",
  "ChoiceInnerText",
  "ImplicitAction",
  "BlockDialogue",
  "InlineDialogue",
  "LuauStoryTextLiteral",
  "LuauStoryTextLiteral_content",
  "LuauSparkdownAlternatorArm",
  "LuauSparkdownAlternatorArm_content",
  "LuauSparkdownInlineGluedAlternatorArm",
  "LuauSparkdownInlineGluedAlternatorArm_content",
]);

const STORY_TEXT_BARRIERS = new Set<SparkdownNodeName>([
  "ImageCommand",
  "AudioCommand",
  "DialogueCharacter",
  "DialogueCharacterPositionContent",
  "ChoiceCue",
  "Raw",
  "ChoiceStartRaw",
  "ChoiceOnlyRaw",
  "ChoiceInnerRaw",
  "Escape",
  "ArmTag",
  "ArmDivert",
]);

type Read = (from: number, to: number) => string;

const storyTextStack = (tree: Tree, offset: number, read: Read) => {
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  for (const node of stack) {
    if (STORY_TEXT_CONTAINERS.has(node.name)) {
      return stack;
    }
    if (
      node.name.endsWith("Comment") ||
      node.name.startsWith("Luau") ||
      STORY_TEXT_BARRIERS.has(node.name)
    ) {
      return null;
    }
    if (node.name === "TextCommand" && inPlainDefineKey(node.node, read)) {
      return null;
    }
  }
  return null;
};

const describeTag = (name: string, help: StoryTagHelp): string => {
  const { argument } = help;
  const valued = argument ? `\`<${name}=${argument.form}>\`` : "";
  const forms = !argument
    ? `\`<${name}>\``
    : argument.required
      ? valued
      : `\`<${name}>\` or ${valued}`;
  return [forms, help.does, ...(argument ? [argument.takes] : [])].join("\n\n");
};

const describeClosingTag = (name: string, help: StoryTagHelp): string => {
  if (!help.closes) {
    return `\`</${name}>\` does nothing: \`<${name}>\` needs no closing tag.`;
  }
  const ended = [
    name,
    ...Object.keys(STORY_TAG_HELP).filter((other) => STORY_TAG_HELP[other]?.closedBy === name),
  ];
  return `\`</${name}>\` ends ${ended.map((tag) => `\`<${tag}>\``).join(" or ")}.`;
};

export interface StoryTagHelpAt {
  text: string;
  range: Range;
  effect?: string;
}

export const getStoryTagHelp = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): StoryTagHelpAt | null => {
  const read: Read = (from, to) => document.read(from, to);
  const node = storyTextStack(tree, document.offsetAt(position), read)?.find(
    ({ name }) => name === "TextCommand" || name === "SpanOpenMark" || name === "SpanCloseMark",
  );
  if (!node) {
    return null;
  }
  const written = read(node.from, node.to);
  const shorthand = node.name === "TextCommand" ? undefined : markTags(written);
  if (node.name !== "TextCommand" && !shorthand) {
    return null;
  }
  const tag = readStoryTag(shorthand ? shorthand.open : written.slice(1, -1));
  const help = tag.known ? STORY_TAG_HELP[tag.name] : undefined;
  if (!help) {
    return null;
  }
  const lead = shorthand
    ? [`\`${written}text${written}\` is short for \`<${shorthand.open}>text<${shorthand.close}>\`.`]
    : tag.closes
      ? [describeClosingTag(tag.name, help)]
      : [];
  return {
    text: [...lead, describeTag(tag.name, help)].join("\n\n"),
    range: document.range(node.from, node.to),
    ...(tag.effect ? { effect: tag.name } : {}),
  };
};

export interface StoryTagBeingTyped {
  range: Range;
  closing: boolean;
  hasArgument: boolean;
}

export const storyTagBeingTyped = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): StoryTagBeingTyped | null => {
  const line = document.getLineText(position.line);
  const match = TAG_BEFORE.exec(line.slice(0, position.character));
  if (!match) {
    return null;
  }
  const offset = document.offsetAt(position);
  const openOffset = offset - match[0].length;
  if (!storyTextStack(tree, openOffset, (from, to) => document.read(from, to))) {
    return null;
  }
  return {
    range: document.range(openOffset + 1, offset),
    closing: match[1]?.startsWith("/") ?? false,
    hasArgument: ARGUMENT_AFTER.test(line.slice(position.character)),
  };
};

const TAG_NAMES: readonly string[] = [...LOOK_TAGS, ...DELIVERY_TAGS, ...EFFECT_TAGS];

const tagKind = (name: string) => ({
  labelDetails: { description: EFFECT_TAGS.includes(name) ? "texteffect" : "tag" },
  kind: CompletionItemKind.Keyword,
});

const closingTagCompletions = (typed: StoryTagBeingTyped): CompletionItem[] =>
  TAG_NAMES.flatMap((name) => {
    const help = STORY_TAG_HELP[name];
    if (!help?.closes || help.closedBy) return [];
    const label = `/${name}`;
    return [
      {
        label,
        ...tagKind(name),
        sortText: `~${label}`,
        documentation: {
          kind: MarkupKind.Markdown,
          value: [describeClosingTag(name, help), describeTag(name, help)].join("\n\n"),
        },
        textEdit: { range: typed.range, newText: label },
      },
    ];
  });

export const getStoryTagCompletions = (typed: StoryTagBeingTyped): CompletionItem[] => [
  ...TAG_NAMES.filter((name) => !typed.closing || name.startsWith("/")).map((name) => {
    const help = STORY_TAG_HELP[name];
    const takesArgument = help?.argument?.required && !typed.hasArgument;
    return {
      label: name,
      ...tagKind(name),
      ...(help
        ? { documentation: { kind: MarkupKind.Markdown, value: describeTag(name, help) } }
        : {}),
      textEdit: { range: typed.range, newText: takesArgument ? `${name}=` : name },
    };
  }),
  ...closingTagCompletions(typed),
];
