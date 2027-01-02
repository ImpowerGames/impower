import { getContextEntry, textBeforeComment } from "@impower/sparkdown/src/compiler/syntax";
import { isExplicitRuleName } from "@impower/sparkdown/src/compiler/syntax";
import { isBuiltInTagName } from "@impower/sparkdown/src/display/storyTags";
import { closingTagCompletion, getStoryTagCompletions, storyTagBeingTyped } from "./storyTagHelp";
import { nameText } from "@impower/sparkdown/src/compiler/syntax";
import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { resolveAttributes, type AttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { SparkdownAnnotations } from "@impower/sparkdown/src/compiler/documents";
import { type DeclarationType } from "@impower/sparkdown/src/compiler/documents";
import { isGluedOptionDivert } from "@impower/sparkdown/src/compiler/lower";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import {
  braceBlockPathAt,
  braceEntryAt,
  entryInsideValue,
  insideElementValue,
} from "@impower/sparkdown/src/compiler/syntax";
import { CONTENT_TAG, getProperty, isBuiltInLineKind, layoutKinds, nameKindsOf, namesNoElement } from "@impower/sparkdown/src/compiler/syntax";
import { layoutNames, showingNames } from "@impower/sparkdown/src/compiler/syntax";
import { picturedCharacters } from "@impower/sparkdown/src/compiler/validators";
import { finishedProgramView } from "@impower/sparkdown/src/compiler/validators";
import { isLuauFile, nodeNameSet, propertyValueCandidates } from "@impower/sparkdown/src/compiler/syntax";
import { luauFileName } from "@impower/sparkdown/src/compiler/syntax";
import { projectLuauFiles } from "@impower/sparkdown/src/compiler/workspace";
import {
  quotedRunPath,
  relativeRunPath,
} from "@impower/sparkdown/src/compiler/story";
import { resolveImageAttributes } from "@impower/sparkdown/src/compiler/syntax";
import { MORPH_CLAUSE_DOC, MORPH_LITERAL_KEYS } from "@impower/sparkdown/src/compiler/morph";
import { ASSET_TYPES } from "@impower/sparkdown/src/compiler/syntax";
import { PRESENCE_STATES } from "@impower/sparkdown/src/compiler/syntax";
import { resolveImageReference, typedImageTypes } from "@impower/sparkdown/src/compiler/syntax";
import { isTopLevelNode, sortFilteredName, statementHolding } from "@impower/sparkdown/src/compiler/syntax";
import { resolvePictureLook } from "@impower/sparkdown/src/morph/look";
import { MORPH_PICK_NONE } from "@impower/sparkdown/src/morph/types";
import { keywordOfValue } from "@impower/sparkdown/src/compiler/syntax";
import {
  DIRECTIVE_CLOSERS,
  DIRECTIVE_KINDS_WITH_SEVERAL_WITHS,
  DIRECTIVE_TIMING_WORDS,
  DIRECTIVE_WITH_OWNED_WORDS,
  directiveKind,
  readDirective,
  type DirectiveBracket,
  type DirectiveReading,
} from "@impower/sparkdown/src/compiler/syntax";
import { cueVariant, NO_LINE_LABEL, readSpeakerBeingWritten } from "@impower/sparkdown/src/compiler/syntax";
import { directiveOwnLookPick } from "@impower/sparkdown/src/compiler/syntax";
import { ASSET_VALUE_CLAUSE_WORDS } from "@impower/sparkdown/language/sparkdown.clause-words";
import { type GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import {
  configDeclarationAt,
  amendKeywordNode,
  configDefineBodyKind,
  configDefinitionName,
  configKindOf,
  defineBlockPathAt,
  defineHeader,
  defineKindNode,
  defineWrittenKindNode,
} from "@impower/sparkdown/src/compiler/syntax";
import { inPlainDefineKey } from "@impower/sparkdown/src/compiler/syntax";
import {
  type ConfigBodyCursor,
  configCursorAt,
  type DefineCursor,
  plainDefineCursorAt,
  readConfigBody,
  textAfterCursor,
  valueSpacing,
} from "./configCursor";
import { type FrontMatterValueAt, frontMatterValueAt } from "./frontMatterValueAt";
import { addConfigSettingCompletions, configSettingCursorAt } from "./configSettingHelp";
import { defineMorphEntry, defineMorphItems, KEYFRAME_POSITION_REST } from "./defineMorphEntry";
import { addDefineNumberCompletions } from "./defineNumberFormHelp";
import { type DefineValueReading, inWholeQuotedText, listEntryAt, NAME_AFTER, readDefineValue, stringPartAt } from "./defineValueAt";
import { addDefineVariableCompletions } from "./defineVariableHelp";
import { getAtLiteralCompletions } from "./atLiteralHelp";
import { builtinElementCompletions, componentCompletions } from "./builtinElementHelp";
import {
  type ConfigDefineFieldAt,
  type ConfigDefineValueAt,
  configDefineFields,
  type DefineFieldStart,
  defineFieldStartAt,
} from "@impower/sparkdown/src/compiler/lower";
import { AstExprConstantString } from "@impower/sparkdown/src/compiler/typecheck";
import { getDescendentInsideParent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendentInsideParent";
import { getDescendentsInsideParent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendentsInsideParent";
import { getOtherNodesInsideParent } from "@impower/textmate-grammar-tree/src/tree/utils/getOtherNodesInsideParent";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  Command,
  CompletionItemKind,
  CompletionTriggerKind,
  InsertTextFormat,
  InsertTextMode,
  MarkupKind,
  type CompletionContext,
  type CompletionItem,
  type Position,
  type Range,
} from "vscode-languageserver";
import {
  getDeclarationScopes,
  type AnnotatedScript,
  type DeclarationScopes,
} from "../annotations/getDeclarationScopes";
import { getParentSectionPath } from "../syntax/getParentSectionPath";
import { addPropPlace, getPropValueCompletions, innermostElement } from "./addPropHelp";
import { getFromValueCompletions, layoutWords } from "./fromPropHelp";
import { getLayoutPropCompletions } from "./clearPropHelp";
import { contentElementCompletion, getKindValueCompletions, kindCompletions, takesKindAt } from "./contentHelp";
import { getSparkleEventCompletions, sparkleAttributeTypingAt, sparkleHandlerTypingAt } from "./sparkleAttributeHelp";
import { getSynthFieldCompletions, insideDefineTable } from "./synthFieldHelp";
import { customPropertyTypingAt, getCustomPropertyCompletions } from "./customPropertyHelp";
import {
  DEFINE_STYLE_IMAGE_COMPLETION_DOCUMENTATION,
  DEFINE_STYLE_IMAGE_SLICE_COMPLETION_DOCUMENTATION,
  getStylePictureNameCompletions,
  pictureAttributeRequest,
  stylePictureTypingAt,
  stylePictureTypingInDefine,
} from "./styleImageHelp";
import { getMemberCompletions, type MemberCompletions } from "./getMemberCompletions";
import { definitionsAfterNew } from "./newDefinitions";
import { getMorphCompletions } from "./getMorphCompletions";
import { componentSlotCompletion, fillCompletion, holdsFill } from "./componentSlotHelp";
import {
  getSlotListCompletions,
  holdsLayouts,
  holdsSlot,
  opensByPath,
  pathStepCompletions,
  slotCompletion,
} from "./slotListHelp";
import { standardLibraryGlobals } from "./standardLibraryCompletions";
import { branchKeywordsBefore, insideComment, luauPositionAt } from "./luauPositionAt";
import { isAfterSpace, staysClosedAt } from "./unaskedCompletions";
import {
  addDeclaredPropertyCompletions,
  type DefinitionPlace,
  definitionPlacesAt,
  isInDefineMethod,
  isNamingNewProperty,
  listedPlacesIn,
  openMarkCompletions,
  typedOpenMark,
  writtenKeysAt,
  writtenKindsAt,
} from "./declaredPropertyHelp";
import { definitionTypeCompletions } from "./definitionTypeCompletions";
import { amendTargetCompletions } from "./amendTargetHelp";
import { newPropertyCompletions, newPropertyValueAtCursor, type PropertyValueAt } from "./newPropertyHelp";
import { asTableEntry } from "./structPropertyCompletion";
import { asPropertyValue } from "./typedCompletions";
import { addStructPropertyNameCompletions, KEYFRAME_POSITION_KEYWORDS, traverse } from "./structPropertyNames";
import {
  ALTERNATOR_KEYWORDS,
  alternatorKeywordDocumentation,
  alternatorOptionStartAt,
} from "./alternatorKeywordHelp";
import { labelCompletion, labelTypedAtOptionStart, startsLabelStatement } from "./labelKeywordHelp";
import { isLayoutVerb, LAYOUT_VERBS, LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { flowBlockHolding, layoutDirectiveTargetNames } from "@impower/sparkdown/src/compiler/syntax";
import { directiveClauseDescription } from "./directiveClauseDescriptions";
import { LAYOUT_CONTROL_DESCRIPTIONS } from "./layoutControlDescriptions";
import { getStyleValueDescription } from "./styleValueDescriptions";
import {
  STREAM_ENTRY_STATE_DOCS,
  TEMPLATE_ELEMENT,
  templatedElementCompletions,
  templatedOwnerOf,
  templateElementCompletion,
} from "./streamElementHelp";
import { presenceBlockDocumentation, SHOWING_DOCUMENTATION } from "./presenceBlockHelp";
import {
  isValuelessAttribute,
  labelKindOfProp,
  propOfAttribute,
  SELECTABLE_PROPS,
  selectorAttributeDocumentation,
  selectorPropDocumentation,
} from "./selectorAttributeHelp";
import { selectorCombinatorCompletions, typedCombinator } from "./selectorCombinatorHelp";
import { styledNames } from "./styledNames";
import { DATA_ATTRIBUTE_PROPS, KIND_PROP, toDataAttributeName } from "@impower/sparkdown/src/compiler/syntax";
import { getTextDirectiveCompletions } from "./textDirectiveHelp";

const IMAGE_CONTROL_KEYWORDS =
  GRAMMAR_DEFINITION.variables.IMAGE_CONTROL_KEYWORDS || [];
const AUDIO_CONTROL_KEYWORDS =
  GRAMMAR_DEFINITION.variables.AUDIO_CONTROL_KEYWORDS || [];
const MOVIE_CONTROL_KEYWORDS: string[] =
  GRAMMAR_DEFINITION.variables.MOVIE_CONTROL_KEYWORDS || [];
const BRACKET_CONTROL_KEYWORDS = [
  ...IMAGE_CONTROL_KEYWORDS,
  ...MOVIE_CONTROL_KEYWORDS,
  ...LAYOUT_VERBS,
];
const LOAD_CONTROL_KEYWORDS: string[] =
  GRAMMAR_DEFINITION.variables.LOAD_CONTROL_KEYWORDS || [];
const CUTSCENE_CLAUSE_KEYWORDS = ["loop", "mute", "using"];

const playsWith = (control: string): boolean =>
  !MOVIE_CONTROL_KEYWORDS.includes(control) && !LOAD_CONTROL_KEYWORDS.includes(control) && control !== LayoutVerb.clear;

const IMAGE_CLAUSE_KEYWORDS =
  GRAMMAR_DEFINITION.variables.IMAGE_CLAUSE_KEYWORDS || [];
const AUDIO_CLAUSE_KEYWORDS =
  GRAMMAR_DEFINITION.variables.AUDIO_CLAUSE_KEYWORDS || [];

const FLOW_BEAT_KEYWORDS =
  GRAMMAR_DEFINITION.variables.FLOW_BEAT_KEYWORDS || [];
const FLOW_MODULE_KEYWORDS =
  GRAMMAR_DEFINITION.variables.FLOW_MODULE_KEYWORDS || [];

const CHOICE_CODE_RULES: SparkdownNodeName[] = [
  "LuauInterpolatedStringExpression",
  "LuauFunctionCallShorthand",
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "TextCommand",
];

const END_KEYWORDS = GRAMMAR_DEFINITION.variables.LUAU_END_KEYWORDS || [];
const FLOW_BLOCK_KEYWORDS =
  GRAMMAR_DEFINITION.variables.LUAU_FLOW_BLOCK_KEYWORDS || [];
const LOOP_BLOCK_KEYWORDS =
  GRAMMAR_DEFINITION.variables.LUAU_LOOP_BLOCK_KEYWORDS || [];
const REPEAT_BLOCK_KEYWORDS =
  GRAMMAR_DEFINITION.variables.LUAU_REPEAT_BLOCK_KEYWORDS || [];
const RETURN_KEYWORDS = GRAMMAR_DEFINITION.variables.LUAU_RETURN_KEYWORDS || [];
const MODULE_KEYWORDS = GRAMMAR_DEFINITION.variables.LUAU_MODULE_KEYWORDS || [];
const DECLARATION_WORDS: string[] = [
  ...new Set([
    ...(GRAMMAR_DEFINITION.variables.LUAU_FILE_SPARKDOWN_WORDS || []),
    ...(GRAMMAR_DEFINITION.variables.LUAU_GLOBAL_DECLARATION_KEYWORDS || []),
  ]),
];
const DECLARATION_WORD_DESCRIPTIONS: Record<string, string> = {
  define: "style, theme, morph…",
  store: "a saved variable",
  layout: "a piece of interface",
  component: "a reusable piece",
  override: "change a definition",
  replace: "rewrite a definition",
};
const LOCAL_DECLARATION_KEYWORDS =
  GRAMMAR_DEFINITION.variables.LUAU_LOCAL_DECLARATION_KEYWORDS || [];
const LUAU_KEYWORD_DESCRIPTIONS: Record<string, string> = {
  local: "declare",
  const: "declare",
  function: "declare",
  and: "logic",
  or: "logic",
  not: "logic",
  in: "iteration",
  true: "value",
  false: "value",
  nil: "value",
};

const STYLING_DEFINE_TYPES: string[] = ["style"];

const REFERENCE_NAME = /^[\p{L}_][\p{L}\p{N}_@]*$/u;
const BARE_VALUE_WORD = /^(?:[\p{L}_][\p{L}\p{N}_]*)?$/u;
const IMAGE_TYPES = ["filteredimage", "layeredimage", "image"];
const IMAGE_COMMAND_NAME_TYPES = [...IMAGE_TYPES, "video"];
const MOVIE_CLAUSE_KEYWORDS = ["loop", "once", "mute"];
const WITH_REPEAT_KEYWORDS = DIRECTIVE_WITH_OWNED_WORDS.filter((word) => !DIRECTIVE_TIMING_WORDS.includes(word));
const VALUE_CLAUSE_KEYWORDS: readonly string[] = ASSET_VALUE_CLAUSE_WORDS;
const AUDIO_TYPES = ["layeredaudio", "audio", "synth"];
const VIDEO_TYPES = ["video"];
const FLOW_KEYWORDS = ["DONE", "END"];

const INSERT_TEXT_CURSOR_REGEX = /[$]\d+/g;

const isPrefilteredName = (name: string) => name.includes(":");

const unclosedOpenerBefore = (
  tree: Tree,
  lineFrom: number,
  offset: number,
  read: (from: number, to: number) => string,
): string | undefined => {
  let opener: { from: number; to: number } | undefined;
  tree.iterate({
    from: lineFrom,
    to: offset,
    enter: (node) => {
      if (node.name === "LiteralDirectiveOpener" && node.to <= offset) {
        opener = { from: node.from, to: node.to };
      }
    },
  });
  if (!opener || !/^(?:[_\p{L}][0-9_\p{L}-]*(?:@[0-9_\p{L}][0-9_\p{L}-]*)*)?$/u.test(read(opener.to, offset))) {
    return undefined;
  }
  return read(opener.from, opener.to);
};

const STRUCTURAL_DEFINE_TYPE: Partial<Record<SparkdownNodeName, string>> = {
  LuauLayout: "layout",
  LuauComponent: "component",
};

const STRUCTURAL_DEFINE_TYPES: ReadonlySet<string> = new Set(Object.values(STRUCTURAL_DEFINE_TYPE));

const PARENT_HEADER_NAMES: SparkdownNodeName[] = [
  "LuauDefineNameAndInheritance",
  "LuauComponentNameAndInheritance",
];

const DECLARATION_HEADER_NAMES: SparkdownNodeName[] = [...PARENT_HEADER_NAMES, "LuauLayoutNameHeader"];

const DECLARATION_NAMES = nodeNameSet(["LuauDefine", "LuauLayout", "LuauComponent"]);

const DECLARATION_HEADER_END_NAMES = nodeNameSet(["LuauDefineName", "LuauDefineParentName"]);

const HEADER_WORD_NAMES = nodeNameSet(["LuauUnreadName", "LuauAsKeyword", "ERROR_UNRECOGNIZED"]);

const PARENT_CLAUSE_AHEAD = /^[^({\r\n]*(?<!\w)as(?!\w)/;

const wordAfterDeclarationName = (
  leftStack: GrammarSyntaxNode<SparkdownNodeName>[],
  prevNode: GrammarSyntaxNode<SparkdownNodeName>,
  cursor: number,
  read: (from: number, to: number) => string,
): { typed: string; takesParent: boolean } | undefined => {
  const node = leftStack[0];
  const declaration = leftStack.find((n) => DECLARATION_NAMES.has(n.name));
  const header = declaration && getDescendent(DECLARATION_HEADER_NAMES, declaration);
  if (!node || !header || leftStack.some((n) => n.name === "LuauFunctionParameters")) return undefined;
  const writing = HEADER_WORD_NAMES.has(node.name);
  if (writing) {
    if (cursor < node.to || (node.from > header.to && !/^[ \t]*$/.test(read(header.to, node.from)))) return undefined;
  } else if (
    !isWhitespaceNode(node.name) ||
    cursor > header.to ||
    !(DECLARATION_HEADER_END_NAMES.has(prevNode.name) || read(node.from - 1, node.from) === ")")
  ) {
    return undefined;
  }
  const asKeyword = getDescendent("LuauAsKeyword", header);
  const keepsParent = declaration.name === "LuauDefine" && amendKeywordNode(declaration.node) !== null;
  const namesParent =
    !!getDescendent("LuauDefineParentName", header) || (!!asKeyword && !(writing && asKeyword.from === node.from));
  return {
    typed: writing ? read(node.from, cursor) : "",
    takesParent: PARENT_HEADER_NAMES.includes(header.name) && !namesParent && !keepsParent,
  };
};

const getDefineContext = (
  leftStack: GrammarSyntaxNode<SparkdownNodeName>[],
  read: (from: number, to: number) => string,
): { type: string; name: string; amends?: boolean } | null => {
  const structuralNode = leftStack.find((n) => STRUCTURAL_DEFINE_TYPE[n.name]);
  if (structuralNode) {
    const nameNode = getDescendent("LuauDefineName", structuralNode);
    return {
      type: STRUCTURAL_DEFINE_TYPE[structuralNode.name]!,
      name: nameNode ? read(nameNode.from, nameNode.to).trim() : "$default",
    };
  }
  const defineNode = leftStack.find((n) => n.name === "LuauDefine");
  if (defineNode) {
    const amends = amendKeywordNode(defineNode.node) !== null;
    const configKind = configKindOf(defineNode.node, read);
    const kindNode = defineKindNode(defineNode.node);
    const nameNode = getDescendent("LuauDefineName", defineNode);
    if (configKind) {
      return { type: configKind, name: configDefinitionName(defineNode.node, read), amends };
    }
    const kind = kindNode ? read(kindNode.from, kindNode.to).trim() : "";
    const name = nameNode ? read(nameNode.from, nameNode.to).trim() : "";
    return { type: kind || name, name: kind ? name : "$default", amends };
  }
  return null;
};

const DEFINE_VALUE_ASSET_TYPES: ReadonlySet<string> = new Set(ASSET_TYPES);

const TYPED_KEY = /(?:\([^(){}=,;\r\n]*(?:\([^()\r\n]*\)?)?|[\p{L}\p{N}_@.%-]+|(?<=(?:^|[\r\n])\s*)(?:>{1,2}|[+]))$/u;

const REST_OF_KEY = /^[\p{L}\p{N}_@%-]*\)?/u;

const typedKeyAt = (
  { entry, entryFrom }: DefineCursor,
  define: SyntaxNode,
  offset: number,
  read: (from: number, to: number) => string,
) => {
  const typed = TYPED_KEY.exec(read(Math.min(entryFrom, offset), offset))?.[0] ?? "";
  const from = offset - typed.length;
  if (!typed) return { typed, from, to: offset };
  const renames =
    !!entry && entry.kind !== "item" && from <= entry.keySpan.to && entry.keySpan.from < offset && offset <= entry.keySpan.to;
  const to = renames ? Math.max(entry.line.to, offset) : offset + REST_OF_KEY.exec(read(offset, define.to))![0].length;
  return { typed, from, to };
};

const DEFINE_VALUE_REFERENCE = /^([A-Za-z_]\w*)\.[^.]*$/;

const defineFieldText = (field: ConfigDefineFieldAt["field"], read: (from: number, to: number) => string): string => {
  if (field.value.kind !== "scalar") return "";
  const { expr, span } = field.value;
  return expr instanceof AstExprConstantString ? expr.value.trim() : read(span.from, span.to).trim();
};

const defineBlockStates = (
  define: SyntaxNode,
  read: (from: number, to: number) => string,
): { states: { container: string; state: string }[]; keyframes: boolean; trigger?: string } => {
  const reading = readConfigBody(define, read);
  if (!reading) return { states: [], keyframes: false };
  const states = configDefineFields(reading.fields, (key) => key === "state").flatMap(({ path, field }) => {
    const container = path.at(-1);
    return container ? [{ container: container === "0" ? "-" : container, state: defineFieldText(field, read) }] : [];
  });
  const keyframes = reading.fields.some((field) => field.kind !== "item" && field.key === "keyframes");
  const timing = reading.fields.findLast((field) => field.kind === "field" && field.key === "timing");
  const written =
    timing?.kind === "field" && timing.value.kind === "table"
      ? timing.value.fields.findLast((field) => field.kind === "field" && field.key === "trigger")
      : undefined;
  return { states, keyframes, ...(written?.kind === "field" ? { trigger: defineFieldText(written, read) } : {}) };
};

const morphParent = (declaration: SyntaxNode, read: (from: number, to: number) => string): string | null => {
  const parentNode = getDescendent("LuauDefineParentName", declaration);
  return parentNode ? read(parentNode.from, parentNode.to).trim() || null : null;
};

const writtenMorphTrigger = (
  name: string,
  scripts: Map<string, AnnotatedScript>,
  seen: Set<string> = new Set(),
): { unwritten: string } | { trigger: string | null } => {
  if (seen.has(name)) return { trigger: null };
  seen.add(name);
  for (const script of scripts.values()) {
    const tree = script.tree;
    if (!tree) continue;
    let found: SyntaxNode | undefined;
    tree.iterate({
      enter: (ref) => {
        if (found) return false;
        if (ref.name === "LuauDefine" && (amendKeywordNode(ref.node) || configKindOf(ref.node, script.read) !== "morph")) return false;
        if (ref.name !== "LuauDefine") return undefined;
        const nameNode = getDescendent("LuauDefineName", ref.node);
        if (nameNode && script.read(nameNode.from, nameNode.to).trim() === name) found = ref.node;
        return false;
      },
    });
    if (!found) continue;
    const { trigger } = defineBlockStates(found, script.read);
    if (trigger !== undefined) return { trigger };
    const parent = morphParent(found, script.read);
    return parent ? writtenMorphTrigger(parent, scripts, seen) : { trigger: null };
  }
  return { unwritten: name };
};

const morphParentTrigger = (
  parent: string | null,
  scripts: Map<string, AnnotatedScript>,
  config: SparkdownCompilerConfig | undefined,
): { parent: string | null; parentTrigger?: string | null } => {
  if (!parent) return { parent };
  const resolved = writtenMorphTrigger(parent, scripts);
  if (!("unwritten" in resolved)) return { parent, parentTrigger: resolved.trigger };
  if (!config) return { parent: resolved.unwritten };
  const builtin = (config.definitions?.builtins as Record<string, Record<string, any>> | undefined)?.["morph"]?.[resolved.unwritten];
  const trigger = builtin?.timing?.trigger;
  return { parent, parentTrigger: typeof trigger === "string" ? trigger : null };
};

const STORY_BLOCK_NODE_NAMES: SparkdownNodeName[] = [
  "LuauSparkdownIfBlock",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauSparkdownForLoop",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownDoBlock",
];

const STORY_BLOCK_NODES = nodeNameSet(STORY_BLOCK_NODE_NAMES);

const STORY_ENDED_BLOCK_NODES = nodeNameSet([
  ...STORY_BLOCK_NODE_NAMES,
  "LuauSparkdownChooseBlock",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
]);

const STORY_LOOP_NODES = nodeNameSet([
  "LuauSparkdownForLoop",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownRepeatLoop",
]);

const STORY_BRANCH_NODES = nodeNameSet(["LuauSparkdownElseifBlock", "LuauSparkdownElseBlock"]);

const CAPTURE_NODE = /_(?:begin|content|end)(?:_c\d+)?$/;

const closedByUntil = (repeat: SyntaxNode) => {
  const end = repeat.getChild("LuauSparkdownRepeatLoop_end") as GrammarSyntaxNode<SparkdownNodeName> | null;
  return !!end && !!getDescendent("LuauUntilKeyword", end);
};

const storyBlockKeywords = (stack: GrammarSyntaxNode<SparkdownNodeName>[], offset: number): string[] => {
  const blocks = stack.filter((node) => STORY_ENDED_BLOCK_NODES.has(node.name));
  const innermost = blocks[0];
  const keywords: string[] = [];
  if (innermost?.name === "LuauSparkdownIfBlock" || innermost?.name === "LuauSparkdownElseifBlock") {
    let branch = blocks
      .find((node) => node.name === "LuauSparkdownIfBlock")
      ?.node.getChild("LuauSparkdownIfBlock_content")?.firstChild;
    while (branch && (branch.from < offset || !STORY_BRANCH_NODES.has(branch.name))) {
      branch = branch.nextSibling;
    }
    keywords.push(
      ...branchKeywordsBefore(branch ? (branch.name === "LuauSparkdownElseBlock" ? "else" : "elseif") : undefined),
    );
  }
  if (blocks.some((node) => STORY_LOOP_NODES.has(node.name))) {
    keywords.push(...LOOP_BLOCK_KEYWORDS);
  }
  if (innermost?.name === "LuauSparkdownRepeatLoop" && !closedByUntil(innermost.node)) {
    keywords.push(...REPEAT_BLOCK_KEYWORDS);
  }
  return keywords;
};

const isWhitespaceNode = (name?: SparkdownNodeName) =>
  name === "RequiredWhitespace" ||
  name === "OptionalWhitespace" ||
  name === "ExtraWhitespace" ||
  name === "Whitespace";

interface AttributeChoice {
  label: string;
  offset: number;
  attribute?: string;
}

const attributeCompletionChoices = (
  vocabulary: AttributeVocabulary,
  current: string,
  written: readonly string[],
): AttributeChoice[] => {
  const { selection } = resolveAttributes(vocabulary, written);
  const dot = current.indexOf(".");
  if (dot >= 0) {
    const group = current.slice(0, dot);
    const info = Object.hasOwn(vocabulary.groups, group) ? vocabulary.groups[group] : undefined;
    return (info?.options ?? [])
      .filter((option) => selection[group] !== option)
      .map((option) => ({ label: option, offset: dot + 1, attribute: `${group}.${option}` }));
  }
  const choices = new Map<string, AttributeChoice>();
  for (const [group, info] of Object.entries(vocabulary.groups)) {
    if (group in selection) continue;
    choices.set(group, info.switch ? { label: group, offset: 0, attribute: group } : { label: group, offset: 0 });
    if (info.switch) continue;
    for (const option of info.options) {
      if (choices.has(option) || Object.hasOwn(vocabulary.groups, option)) continue;
      const bare = resolveAttributes(vocabulary, [option]);
      const targets = Object.keys(bare.selection);
      if (!bare.diagnostics.length && targets.includes(group) && targets.every((target) => !(target in selection))) {
        choices.set(option, { label: option, offset: 0, attribute: option });
      }
    }
  }
  return [...choices.values()];
};

const attributeCompletionItem = (
  choice: AttributeChoice,
  description: string,
  range: Range,
  data: (attribute: string) => CompletionItem["data"],
): CompletionItem => ({
  label: choice.label,
  kind: choice.attribute ? CompletionItemKind.EnumMember : CompletionItemKind.Enum,
  labelDetails: { description },
  textEdit: { newText: choice.attribute ? choice.label : `${choice.label}.`, range },
  ...(choice.attribute
    ? { data: data(choice.attribute) }
    : { command: Command.create("suggest", "editor.action.triggerSuggest") }),
});

const rankMostRecentTexts = (
  type: keyof SparkdownAnnotations,
  scripts: Map<string, AnnotatedScript>,
  uri: string,
  contentNode: GrammarSyntaxNode<SparkdownNodeName> | undefined,
  strict: boolean,
  include?: string[],
) => {
  const before: string[] = [];
  const after: string[] = [];
  const scriptEntries = Array.from(scripts.entries());
  const currentScriptIndex = scriptEntries.findIndex(
    ([k]) => k === uri,
  );
  if (currentScriptIndex < 0) {
    return [];
  }
  const beforeScriptEntries = scriptEntries.slice(
    0,
    currentScriptIndex,
  );
  const currentScriptEntries = [scriptEntries[currentScriptIndex]!];
  const afterScriptEntries = scriptEntries.slice(
    currentScriptIndex + 1,
  );
  const currentRead = scriptEntries[currentScriptIndex]![1].read;
  const currentText = contentNode
    ? currentRead(contentNode.from, contentNode.to)?.trim()
    : "";
  for (const [, { annotations, read }] of beforeScriptEntries) {
    const cur = annotations[type]?.iter();
    if (cur) {
      while (cur.value) {
        const text = read(cur.from, cur.to);
        if (
          (!strict && text !== currentText) ||
          (strict && text.startsWith(currentText))
        ) {
          before.push(text);
        }
        cur.next();
      }
    }
  }
  for (const [, { annotations, read }] of currentScriptEntries) {
    const cur = annotations[type]?.iter();
    if (cur) {
      while (cur.value) {
        if (!contentNode || cur.to < contentNode.from) {
          const text = read(cur.from, cur.to);
          if (
            (!strict && text !== currentText) ||
            (strict && text.startsWith(currentText))
          ) {
            before.push(text);
          }
        } else if (cur.from > contentNode.from && cur.to > contentNode.to) {
          const text = read(cur.from, cur.to);
          if (
            (!strict && text !== currentText) ||
            (strict && text.startsWith(currentText))
          ) {
            after.push(text);
          }
        }
        cur.next();
      }
    }
  }
  for (const [, { annotations, read }] of afterScriptEntries) {
    const cur = annotations[type]?.iter();
    if (cur) {
      while (cur.value) {
        const text = read(cur.from, cur.to);
        if (
          (!strict && text !== currentText) ||
          (strict && text.startsWith(currentText))
        ) {
          after.push(text);
        }
        cur.next();
      }
    }
  }
  const mostRecentTexts = Array.from(
    new Set([...before.toReversed(), ...after]),
  );
  const mostRecentText = mostRecentTexts.shift();
  if (mostRecentText) {
    mostRecentTexts.push(mostRecentText);
  }
  if (include) {
    for (const name of include) {
      if (name && !name.startsWith("$")) {
        if (!strict || name.startsWith(currentText)) {
          mostRecentTexts.push(name);
        }
      }
    }
  }
  return mostRecentTexts;
};

const addCharacterCompletions = (
  completions: Map<string, CompletionItem>,
  scripts: Map<string, AnnotatedScript>,
  uri: string,
  contentNode: GrammarSyntaxNode<SparkdownNodeName> | undefined,
  insertTextPrefix: string = "",
  insertTextSuffix: string = "",
  strict = false,
  program?: SparkProgram,
) => {
  const characters = program?.context?.["character"] || {};
  const mostRecentTexts = rankMostRecentTexts(
    "characters",
    scripts,
    uri,
    contentNode,
    strict,
    [
      ...Object.keys(characters),
      ...Object.values(characters).flatMap((character: any) =>
        Array.isArray(character?.aliases)
          ? character.aliases.filter(
              (alias: unknown): alias is string => typeof alias === "string",
            )
          : [],
      ),
    ],
  );
  for (const text of mostRecentTexts) {
    const labelDetails = { description: "character" };
    const kind = CompletionItemKind.Constant;
    const completion: CompletionItem = {
      label: text,
      insertText: insertTextPrefix + text + insertTextSuffix,
      labelDetails,
      kind,
    };
    if (completion.label && !completions.has(completion.label)) {
      completions.set(completion.label, completion);
    }
  }
};

const addSpeakerCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  range: Range,
  insertTextSuffix = "",
) => {
  for (const name of Object.keys(program?.context?.["character"] || {})) {
    if (name.startsWith("$") || completions.has(name)) continue;
    completions.set(name, {
      label: name,
      textEdit: { range, newText: name + insertTextSuffix },
      labelDetails: { description: "character" },
      kind: CompletionItemKind.Constant,
    });
  }
};

const cueBeingTyped = (text: string, program: SparkProgram | undefined) =>
  !/\p{Ll}/u.test(text) ||
  Object.entries<any>(program?.context?.["character"] || {}).some(
    ([name, character]) =>
      !name.startsWith("$") &&
      (name === text ||
        nameText(character?.name) === text ||
        (Array.isArray(character?.aliases) &&
          character.aliases.includes(text))),
  );

const addTriggeredKeywordCompletions = (
  completions: Map<string, CompletionItem>,
  description: string | undefined,
  keywords: string[],
  contentNode: GrammarSyntaxNode<SparkdownNodeName> | undefined,
  read: (from: number, to: number) => string,
) => {
  const currentText = contentNode
    ? read(contentNode.from, contentNode.to)?.trim()
    : "";
  for (const keyword of keywords) {
    if (keyword.startsWith(currentText)) {
      const completion: CompletionItem = {
        label: keyword,
        insertText: keyword,
        labelDetails: { description },
        kind: CompletionItemKind.Constant,
      };
      if (completion.label && !completions.has(completion.label)) {
        completions.set(completion.label, completion);
      }
    }
  }
};

const addKeywordCompletions = (
  completions: Map<string, CompletionItem>,
  description: string,
  keywords: string[],
  exclude?: string[],
  insertTextPrefix: string = "",
  insertTextSuffix: string = "",
) => {
  for (const keyword of keywords) {
    if (!exclude || !exclude.includes(keyword)) {
      const completion: CompletionItem = {
        label: keyword,
        insertText: insertTextPrefix + keyword + insertTextSuffix,
        labelDetails: { description },
        kind: CompletionItemKind.Constant,
      };
      if (completion.label && !completions.has(completion.label)) {
        completions.set(completion.label, completion);
      }
    }
  }
};

const addClauseCompletions = (
  completions: Map<string, CompletionItem>,
  bracket: DirectiveBracket,
  control: string,
  clauses: string[],
  exclude?: string[],
) => {
  for (const clause of clauses) {
    if (completions.has(clause) || exclude?.includes(clause)) continue;
    const description = directiveClauseDescription(bracket, control, clause);
    completions.set(clause, {
      label: clause,
      insertText: clause,
      labelDetails: { description: "clause" },
      kind: CompletionItemKind.Constant,
      ...(description ? { documentation: { kind: MarkupKind.Markdown, value: description } } : {}),
    });
  }
};

const addLayoutCompletion = (
  completions: Map<string, CompletionItem>,
  name: string,
) => {
  if (!completions.has(name)) {
    completions.set(name, {
      label: name,
      labelDetails: { description: "layout" },
      kind: CompletionItemKind.Constructor,
    });
  }
};

const pastDirectiveWords = (typed: string, bracket: "image" | "audio"): boolean =>
  typed.includes(DIRECTIVE_CLOSERS[bracket]) || typed.split(/[ \t]+/).some((word) => /^#+$/.test(word));

const clauseValueAt = (
  directive: { from: number; to: number } | undefined,
  bracket: "image" | "audio",
  cursor: number,
  read: (from: number, to: number) => string,
): { keyword: string; reading: DirectiveReading } | undefined => {
  if (!directive || cursor < directive.from + 2) return undefined;
  const typed = read(directive.from + 2, cursor);
  if (pastDirectiveWords(typed, bracket)) return undefined;
  const reading = readDirective(bracket, typed);
  const last = reading.clauses.at(-1);
  if (!last || !last.takesValue) return undefined;
  if (last.value && last.value.to !== typed.length) return undefined;
  if (!last.value && last.word.to === typed.length) return undefined;
  return { keyword: last.word.text, reading };
};

const openPathBefore = (typed: string): string | undefined => {
  const { control, target, path = [], names, clauses } = readDirective("image", typed);
  return control?.text === LayoutVerb.open && names.length === 0 && clauses.length === 0
    ? (path.at(-1) ?? target)?.text
    : undefined;
};

const openPathStepAt = (typed: string): string | undefined => {
  const before = /^(.*[ \t])to[ \t]+[^ \t]*$/.exec(typed)?.[1];
  return before === undefined ? undefined : openPathBefore(before);
};

const addMorphPickCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  assets: readonly string[],
) => {
  const none: CompletionItem = {
    label: MORPH_PICK_NONE,
    insertText: MORPH_PICK_NONE,
    labelDetails: { description: "plays no speech morph" },
    kind: CompletionItemKind.Keyword,
    documentation: { kind: MarkupKind.Markdown, value: MORPH_CLAUSE_DOC },
    sortText: "0",
  };
  completions.set(none.label, none);
  const context = program?.context;
  const channel = program?.morphs;
  if (!context || !channel) return;
  const names = new Set<string>();
  for (const asset of assets) {
    const image = resolveImageReference(context, { $type: "", $name: sortFilteredName(asset) });
    if (!image) continue;
    for (const name of resolvePictureLook(context, channel, image).speech) names.add(name);
  }
  for (const name of [...names].sort()) {
    const isDefault = Boolean(channel.speech?.[name]?.default);
    completions.set(name, {
      label: name,
      insertText: name,
      labelDetails: { description: isDefault ? "speech morph, default" : "speech morph" },
      kind: CompletionItemKind.Reference,
      documentation: { kind: MarkupKind.Markdown, value: MORPH_CLAUSE_DOC },
      sortText: isDefault ? `1${name}` : `2${name}`,
      ...(isDefault ? { preselect: true } : {}),
    });
  }
};

const addBracketControlCompletions = (
  completions: Map<string, CompletionItem>,
) => {
  addKeywordCompletions(completions, "control", BRACKET_CONTROL_KEYWORDS);
  for (const verb of LAYOUT_VERBS) {
    const completion = completions.get(verb);
    if (completion) {
      completion.documentation = {
        kind: MarkupKind.Markdown,
        value: LAYOUT_CONTROL_DESCRIPTIONS[verb],
      };
    }
  }
};

const addSnippet = (
  completions: Map<string, CompletionItem>,
  description: string,
  label: string,
  insertText: string,
) => {
  const completion: CompletionItem = {
    label,
    insertText,
    labelDetails: { description },
    kind: CompletionItemKind.Constant,
  };
  if (completion.label && !completions.has(completion.label)) {
    completions.set(completion.label, completion);
  }
};

const addStructTypeNameCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  typeText: string,
) => {
  if (program?.context) {
    for (const type of Object.keys(program?.context).sort()) {
      if (!type.startsWith("$") && type !== typeText && !STRUCTURAL_DEFINE_TYPES.has(type)) {
        const completion: CompletionItem = {
          label: type,
          labelDetails: { description: "type" },
          kind: CompletionItemKind.TypeParameter,
        };
        if (completion.label && !completions.has(completion.label)) {
          completions.set(completion.label, completion);
        }
      }
    }
  }
};


const addDefineKindCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
) => {
  for (const type of Object.keys(program?.context ?? {}).sort()) {
    if (type.startsWith("$") || STRUCTURAL_DEFINE_TYPES.has(type) || completions.has(type)) continue;
    completions.set(type, {
      label: type,
      labelDetails: { description: "kind" },
      kind: CompletionItemKind.TypeParameter,
      insertText: `${type}.\${1:name}`,
      insertTextFormat: InsertTextFormat.Snippet,
    });
  }
};

const definedNamesOfKind = (program: SparkProgram | undefined, kind: string): string[] =>
  Object.keys(program?.context?.[kind] ?? {}).filter((name) => !name.startsWith("$")).sort();

const addDefineParentCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  kind: string,
  excluded: readonly string[],
) => {
  for (const name of definedNamesOfKind(program, kind)) {
    if (excluded.includes(name) || completions.has(name)) continue;
    completions.set(name, {
      label: name,
      labelDetails: { description: kind },
      kind: CompletionItemKind.TypeParameter,
    });
  }
};

const readAssetCommandAttributes = (
  leftStack: GrammarSyntaxNode<SparkdownNodeName>[],
  read: (from: number, to: number) => string,
  offset: number,
  tokenStart: number,
): { asset: string; before: string[]; after: string[] } => {
  const nameNode = leftStack.find((n) => n.name === "AssetCommandName");
  if (!nameNode) {
    return { asset: "", before: [], after: [] };
  }
  const cursorNode = leftStack[0];
  let image = "";
  const before: string[] = [];
  const after: string[] = [];
  const cur = nameNode.node.cursor();
  let depth = 0;
  walk: for (;;) {
    if (!image && cur.name === "AssetCommandFileName") {
      image = read(cur.from, cur.to).trim();
    }
    if (
      cur.name === "AssetCommandFilterName" &&
      !(cursorNode && cur.from === cursorNode.from && cur.to === cursorNode.to) &&
      !(cur.from <= offset && cur.to >= tokenStart)
    ) {
      const attribute = read(cur.from, cur.to).trim();
      if (attribute) {
        (cur.to <= offset ? before : after).push(attribute);
      }
    }
    if (cur.firstChild()) {
      depth += 1;
      continue;
    }
    for (;;) {
      if (depth === 0) {
        break walk;
      }
      if (cur.nextSibling()) {
        break;
      }
      cur.parent();
      depth -= 1;
    }
  }
  return { asset: image, before, after };
};

const addStructReferenceCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  types: string[],
  exclude?: string[] | ((name: string) => boolean),
  buildData?: (type: string, name: string) => object | undefined,
) => {
  if (program) {
    for (const type of types) {
      const structs = program?.context?.[type];
      if (structs) {
        for (const name of Object.keys(structs)) {
          if (
            !name.startsWith("$") &&
            (!exclude ||
              (Array.isArray(exclude) && !exclude.includes(name)) ||
              (!Array.isArray(exclude) && !exclude(name)))
          ) {
            const completion: CompletionItem = {
              label: name,
              labelDetails: { description: type },
              kind: CompletionItemKind.Constructor,
            };
            const data =
              buildData?.(type, name) ??
              (IMAGE_TYPES.includes(type) ? { type, name } : undefined);
            if (data) {
              completion.data = data;
            }
            if (completion.label && !completions.has(completion.label)) {
              completions.set(completion.label, completion);
            }
          }
        }
      }
    }
  }
};

const SHOWING_ARGUMENT_BEFORE = /@showing\([ \t]*[\p{L}\p{N}_@-]*$/u;

const addShowingNameCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
) => {
  const layouts = layoutNames(program);
  const elements = [...showingNames(program)].filter((name) => !layouts.has(name));
  for (const [names, description] of [
    [[...layouts], "layout"],
    [elements, "element"],
  ] as const) {
    for (const name of [...names].sort()) {
      if (!completions.has(name)) {
        completions.set(name, {
          label: name,
          labelDetails: { description },
          kind: CompletionItemKind.Constructor,
        });
      }
    }
  }
};

const LINE_ARGUMENT_BEFORE = /@(variant|speaker)\([ \t]*[\p{L}\p{N}_@]*$/u;

const addLineLabelCompletions = (
  completions: Map<string, CompletionItem>,
  state: string,
  scripts: Map<string, AnnotatedScript>,
  program: SparkProgram | undefined,
) => {
  const labels = new Set<string>();
  if (state === "speaker") {
    for (const name of Object.keys(program?.context?.["character"] ?? {})) {
      if (!name.startsWith("$")) labels.add(name);
    }
  } else {
    for (const script of scripts.values()) {
      script.tree?.iterate({
        enter: (node) => {
          if (node.name !== "DialogueCharacterPositionContent") return undefined;
          const variant = cueVariant(script.read(node.from, node.to));
          if (variant) labels.add(variant);
          return false;
        },
      });
    }
  }
  for (const label of [...labels].sort()) {
    if (!completions.has(label)) {
      completions.set(label, {
        label,
        labelDetails: { description: state === "speaker" ? "character" : "variant" },
        kind: state === "speaker" ? CompletionItemKind.Constant : CompletionItemKind.EnumMember,
      });
    }
  }
};

const SELECTOR_ATTRIBUTE_BEFORE = /^\s*([#[])([\p{L}\p{N}_-]*)(?:([~|^$*]?=)[\p{L}\p{N}_@-]*)?$/u;

const addSelectorAttributeCompletions = (
  completions: Map<string, CompletionItem>,
  typed: RegExpExecArray,
  range: Range,
  scripts: Map<string, AnnotatedScript>,
  program: SparkProgram | undefined,
  written: "text" | "value",
) => {
  const [, opener, name = "", operator] = typed;
  if (operator) {
    const prop = opener === "#" ? name : propOfAttribute(name);
    const kind = labelKindOfProp(prop);
    if (kind) {
      addLineLabelCompletions(completions, kind, scripts, program);
    }
    if (prop === KIND_PROP) {
      for (const item of kindCompletions(program, scripts)) {
        completions.set(item.label, item);
      }
    }
    return;
  }
  for (const prop of SELECTABLE_PROPS) {
    const attribute = opener === "#" ? prop : toDataAttributeName(prop);
    const assigned = written === "value" || isValuelessAttribute(prop) ? "" : "=$1";
    const key = opener === "#" ? `#${prop}${assigned}` : `[${attribute}${assigned}`;
    const label = opener === "#" ? `#${prop}` : `[${attribute}]`;
    completions.set(label, {
      label,
      filterText: `${opener}${attribute}`,
      textEdit: {
        range,
        newText: key,
      },
      insertTextFormat: InsertTextFormat.Snippet,
      sortText: `${DATA_ATTRIBUTE_PROPS.has(prop) ? 0 : 1}${prop}`,
      labelDetails: {
        description: opener === "#" ? "prop" : attribute === prop ? "attribute" : `written by #${prop}`,
      },
      kind: CompletionItemKind.Property,
      documentation: {
        kind: MarkupKind.Markdown,
        value: opener === "#" ? selectorPropDocumentation(prop) : selectorAttributeDocumentation(attribute),
      },
    });
  }
};

const addElementReferenceCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  contentTypes: ("image" | "text" | "animation")[],
  insertTextPrefix = "",
  insertTextSuffix = "",
) => {
  const add = (label: string | undefined) => {
    if (label && label !== CONTENT_TAG && !completions.has(label)) {
      completions.set(label, {
        label,
        insertText: insertTextPrefix + label + insertTextSuffix,
        labelDetails: { description: "layer" },
        kind: CompletionItemKind.Constructor,
      });
    }
  };
  for (const contentType of contentTypes) {
    for (const v of Object.values(program?.context?.["layout"] ?? {})) {
      traverse(v, (fieldPath) => {
        if (fieldPath.endsWith(`.${contentType}`)) {
          add(fieldPath.split(".").at(-2)?.split(" ")[0]);
        }
      });
    }
  }
  if (contentTypes.includes("text")) {
    const sparkle = program?.sparkle;
    for (const layout of Object.keys(sparkle?.layouts ?? {})) {
      layoutKinds(sparkle, layout).forEach(add);
    }
  }
};

const addRunCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  scriptUri: string,
  typed: string,
  position: Position,
) => {
  if (!program?.files) {
    return;
  }
  const quote = typed[0] === '"' || typed[0] === "'" ? typed[0] : "";
  const written = quote ? typed.slice(1) : typed;
  if (quote && written.includes(quote)) {
    return;
  }
  const asWritten = config?.uriPathsAsWritten;
  const uris = new Set(Object.values(program.files).map((file) => file.uri));
  const luauFiles = projectLuauFiles(
    program.uri,
    uris,
    (uri) => uris.has(uri),
    config?.mainScriptFilename,
    asWritten,
  );
  const range = {
    start: { line: position.line, character: position.character - written.length },
    end: position,
  };
  const add = (label: string, description: string) => {
    if (label && !completions.has(label)) {
      completions.set(label, {
        label,
        labelDetails: { description },
        kind: CompletionItemKind.File,
        filterText: label,
        textEdit: { newText: label, range },
      });
    }
  };
  if (quote) {
    for (const uri of luauFiles) {
      add(quotedRunPath(relativeRunPath(scriptUri, uri, asWritten)), "Module file");
    }
    return;
  }
  const counts = new Map<string, number>();
  for (const uri of luauFiles) {
    const name = luauFileName(uri, asWritten);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  for (const [name, count] of counts) {
    if (count === 1) {
      add(name, "Module file");
    }
  }
};

const getTypeKind = (v: unknown): CompletionItemKind | undefined => {
  if (
    v &&
    typeof v === "object" &&
    "$type" in v &&
    v.$type &&
    typeof v.$type === "string"
  ) {
    return CompletionItemKind.Constructor;
  }
  if (v && typeof v === "object" && Array.isArray(v)) {
    return CompletionItemKind.Class;
  }
  if (typeof v === "object") {
    return CompletionItemKind.Class;
  }
  if (typeof v === "string") {
    return CompletionItemKind.Constant;
  }
  if (typeof v === "number") {
    return CompletionItemKind.Unit;
  }
  return undefined;
};

const SPARKLE_BODY_TYPES = new Set(["layout", "component"]);

const elementNamesBesideCursor = (
  declaration: SyntaxNode,
  cursorOffset: number,
  read: (from: number, to: number) => string,
): string[] => {
  const names: string[] = [];
  declaration.cursor().iterate((node) => {
    if (
      node.name === "LuauSparkleElementName" &&
      (cursorOffset < node.from || cursorOffset > node.to)
    ) {
      names.push(read(node.from, node.to).trim());
    }
  });
  return names;
};

const addSparkleBodyCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  type: string,
  editedName: string,
  namesBesideCursor: readonly string[],
  owner: string | undefined,
  offersFill: boolean,
) => {
  if (owner) {
    completions.set("template", templateElementCompletion(owner));
  }
  if (holdsSlot(type, editedName)) {
    completions.set("slot", slotCompletion());
  } else if (type === "component") {
    completions.set("slot", componentSlotCompletion());
  }
  if (offersFill) {
    completions.set("fill", fillCompletion());
  }
  const content = contentElementCompletion();
  completions.set(content.label, content);
  for (const item of templatedElementCompletions()) {
    completions.set(item.label, item);
  }
  for (const item of [...componentCompletions(program?.sparkle?.components), ...builtinElementCompletions()]) {
    if (!completions.has(item.label)) {
      completions.set(item.label, item);
    }
  }
  const tags = new Set<string>(namesBesideCursor);
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") {
      return;
    }
    const node = value as { kind?: unknown; tag?: unknown };
    if (node.kind === "element" && typeof node.tag === "string") {
      tags.add(node.tag);
    }
    Object.values(value).forEach(visit);
  };
  const visitUnedited = (kind: string, bodies: object | undefined) => {
    for (const [name, body] of Object.entries(bodies ?? {})) {
      if (kind !== type || name !== editedName) {
        visit(body);
      }
    }
  };
  visitUnedited("layout", program?.sparkle?.layouts);
  visitUnedited("component", program?.sparkle?.components);
  tags.delete(TEMPLATE_ELEMENT);
  for (const tag of tags) {
    const taken = namesNoElement(nameKindsOf(tag, (kind) => program?.sparkle?.[`${kind}s`]?.[tag] !== undefined));
    if (!completions.has(tag) && !isBuiltInLineKind(tag) && !taken) {
      completions.set(tag, {
        label: tag,
        kind: CompletionItemKind.Property,
        labelDetails: { description: "element" },
      });
    }
  }
};

const addStructPropertyValueSchemaCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  schemaStruct: any,
  modifier: string,
  path: string,
  valueText: string,
  valueCursorOffset: number,
  context: CompletionContext | undefined,
) => {
  if (!modifier) {
    if (schemaStruct) {
      const relativePath = path.startsWith(".") ? path : `.${path}`;
      const lookupPath = program?.context?.[schemaStruct.$type]?.["$default"]?.[
        "$recursive"
      ]
        ? relativePath.split(".").at(-1)
        : relativePath;
      if (lookupPath) {
        const value = getProperty(schemaStruct, lookupPath);
        const property = lookupPath.split(".").at(-1) ?? "";
        const describeStyleValue = (completion: CompletionItem, option: string) => {
          const documentation =
            schemaStruct.$type === "style"
              ? getStyleValueDescription(property, option)
              : undefined;
          if (documentation) {
            completion.documentation = documentation;
          }
        };
        if (Array.isArray(value)) {
          const isStyling = STYLING_DEFINE_TYPES.includes(schemaStruct.$type);
          const listedValues = new Set(
            valueText
              .slice(0, valueCursorOffset)
              .split(",")
              .slice(0, -1)
              .map((entry) => entry.trim()),
          );
          for (const option of value) {
            const kind = getTypeKind(option);
            const insertTextPrefix =
              context?.triggerCharacter === "=" ? " " : "";
            const insertText = insertTextPrefix + option;
            if (typeof option === "string") {
              if (isStyling) {
                const label = option.replace(INSERT_TEXT_CURSOR_REGEX, "");
                if (label && !listedValues.has(label)) {
                  const insertTextFormat = insertText.includes("$")
                    ? InsertTextFormat.Snippet
                    : undefined;
                  const completion: CompletionItem = {
                    label,
                    insertText,
                    kind,
                    insertTextFormat,
                  };
                  describeStyleValue(completion, option);
                  if (!completions.has(completion.label)) {
                    completions.set(completion.label, completion);
                  }
                }
              } else if (!valueText) {
                const insertTextWithoutCursorSyntax = insertText.replace(
                  INSERT_TEXT_CURSOR_REGEX,
                  "",
                );
                if (insertTextWithoutCursorSyntax) {
                  const label = `"${insertTextWithoutCursorSyntax}"`;
                  const insertTextFormat = insertText.includes("$")
                    ? InsertTextFormat.Snippet
                    : undefined;
                  const completion: CompletionItem = {
                    label,
                    insertText,
                    kind,
                    insertTextFormat,
                  };
                  describeStyleValue(completion, option);
                  if (completion.label && !completions.has(completion.label)) {
                    completions.set(completion.label, completion);
                  }
                }
              } else if (
                context?.triggerCharacter === '"' &&
                valueCursorOffset === 1
              ) {
                const label = insertText.replace(INSERT_TEXT_CURSOR_REGEX, "");
                if (label) {
                  const insertTextFormat = insertText.includes("$")
                    ? InsertTextFormat.Snippet
                    : undefined;
                  const completion: CompletionItem = {
                    label,
                    insertText,
                    kind,
                    insertTextFormat,
                  };
                  describeStyleValue(completion, option);
                  if (completion.label && !completions.has(completion.label)) {
                    completions.set(completion.label, completion);
                  }
                }
              }
            } else if (typeof option === "boolean") {
              const keyword = String(option);
              addKeywordCompletions(completions, LUAU_KEYWORD_DESCRIPTIONS[keyword]!, [keyword]);
            } else if (
              typeof option === "object" &&
              "$type" in option &&
              typeof option.$type === "string"
            ) {
              addStructReferenceCompletions(completions, program, [
                option.$type,
              ]);
            }
          }
        }
      }
    }
  }
};

const addStructPropertyValueContextCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  typeStruct: any,
  modifier: string,
  path: string,
) => {
  if (!modifier) {
    if (typeStruct) {
      const relativePath = path.startsWith(".") ? path : `.${path}`;
      const value = getProperty(typeStruct, relativePath);
      if (
        value &&
        typeof value === "object" &&
        "$type" in value &&
        typeof value.$type === "string"
      ) {
        addStructReferenceCompletions(completions, program, typedImageTypes(value.$type));
      }
    }
  }
};

const isBooleanValue = ({ kind, labelDetails }: CompletionItem): boolean =>
  kind === CompletionItemKind.Constant && labelDetails?.description === LUAU_KEYWORD_DESCRIPTIONS["true"];

const addConfigValueCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  type: string,
  name: string,
  path: string,
  quote: "none" | "open" | "closed",
  mark: string,
  range: Range,
  context: CompletionContext | undefined,
  listed: ReadonlySet<string>,
  spacing: string,
  kinds: readonly string[] = [],
) => {
  const quoted = quote !== "none";
  const options = new Map<string, CompletionItem>();
  addStructPropertyValueCompletions(options, program, config, "", type, name, path, "", 0, context);
  addStructReferenceCompletions(options, program, kinds.flatMap(typedImageTypes));
  for (const [label, item] of options) {
    const reference = item.kind === CompletionItemKind.Constructor ? item.labelDetails?.description : undefined;
    if (reference && type !== "style") {
      if (!quoted) {
        completions.set(label, { ...item, filterText: label, textEdit: { range, newText: `${spacing}${reference}.${label}` } });
      }
      continue;
    }
    if (isBooleanValue(item)) {
      if (!quoted) {
        completions.set(label, { ...item, filterText: label, insertText: undefined, textEdit: { range, newText: `${spacing}${label}` } });
      }
      continue;
    }
    const option = String(item.insertText ?? label).trim().replace(INSERT_TEXT_CURSOR_REGEX, "").replace(/^"(.*)"$/, "$1");
    if (!option || listed.has(option)) continue;
    const text = option.replace(mark === "'" ? /['\\]/g : /["\\]/g, "\\$&");
    completions.set(option, {
      ...item,
      label: option,
      filterText: option,
      insertText: undefined,
      insertTextFormat: undefined,
      textEdit: { range, newText: quote === "closed" ? text : quote === "open" ? `${text}${mark}` : `${spacing}${mark}${text}${mark}` },
    });
  }
};

const pictureKindOf = (context: SparkProgram["context"], name: string, offered: string, written: string | undefined): string | undefined => {
  const isDefined = (kind: string) => Object.hasOwn(context?.[kind] ?? {}, name);
  const look = isDefined("filteredimage") ? context?.["filteredimage"]?.[name] : undefined;
  const isWrapper =
    look?.image?.$name === name && look.image.$type === (isDefined("layeredimage") ? "layeredimage" : "image") && !look.attributes?.length;
  const accepted = offered === "filteredimage" ? IMAGE_TYPES : ["layeredimage", "image"];
  return accepted.find((kind) => kind !== written && isDefined(kind) && !(kind === "filteredimage" && isWrapper));
};

const addPlainValueCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  type: string,
  name: string,
  path: string,
  range: Range,
  context: CompletionContext | undefined,
  spacing: string,
  edited: { type: string; name: string } | undefined,
  kinds: readonly string[],
) => {
  const options = new Map<string, CompletionItem>();
  addConfigValueCompletions(options, program, config, type, name, path, "none", '"', range, context, new Set(), spacing, kinds);
  for (const [label, item] of options) {
    if (item.kind !== CompletionItemKind.Constructor || STYLING_DEFINE_TYPES.includes(type)) {
      completions.set(label, item);
      continue;
    }
    if (!REFERENCE_NAME.test(label)) continue;
    const offered = item.labelDetails?.description ?? "";
    const written = label === edited?.name ? edited.type : undefined;
    if (!IMAGE_TYPES.includes(offered)) {
      if (offered !== written) completions.set(label, item);
      continue;
    }
    const kind = pictureKindOf(program?.context, label, offered, written);
    if (!kind) continue;
    completions.set(label, {
      ...item,
      labelDetails: { description: kind },
      data: { type: kind, name: label },
      textEdit: { range, newText: `${spacing}${kind}.${label}` },
    });
  }
};

const addStructPropertyValueCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  modifier: string,
  type: string,
  name: string,
  path: string,
  valueText: string,
  valueCursorOffset: number,
  context: CompletionContext | undefined,
) => {
  if (type) {
    addStructPropertyValueSchemaCompletions(
      completions,
      program,
      program?.context?.[type]?.[`$schema:${name}`],
      modifier,
      path,
      valueText,
      valueCursorOffset,
      context,
    );
    addStructPropertyValueSchemaCompletions(
      completions,
      program,
      program?.context?.[type]?.["$schema"],
      modifier,
      path,
      valueText,
      valueCursorOffset,
      context,
    );
    addStructPropertyValueSchemaCompletions(
      completions,
      program,
      config?.definitions?.schemas?.[type]?.["$schema"],
      modifier,
      path,
      valueText,
      valueCursorOffset,
      context,
    );
    addStructPropertyValueContextCompletions(
      completions,
      program,
      program?.context?.[type]?.["$default"],
      modifier,
      path,
    );
    addStructPropertyValueContextCompletions(
      completions,
      program,
      program?.context?.[type]?.[`$optional:${name}`],
      modifier,
      path,
    );
    addStructPropertyValueContextCompletions(
      completions,
      program,
      program?.context?.[type]?.["$optional"],
      modifier,
      path,
    );
    addStructPropertyValueContextCompletions(
      completions,
      program,
      config?.definitions?.optionals?.[type]?.["$optional"],
      modifier,
      path,
    );
  }
};

const addFrontMatterValueCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  value: FrontMatterValueAt,
  range: Range,
  context: CompletionContext | undefined,
) => {
  const options = new Map<string, CompletionItem>();
  addConfigValueCompletions(options, program, config, "metadata", "", value.field, "none", "", range, context, new Set(), value.spacing);
  const descriptions = getProperty<Record<string, string>>(
    config?.definitions?.descriptions?.["metadata"]?.["$description"],
    `.${value.field}`,
  );
  for (const [option, item] of options) {
    const description = descriptions?.[option];
    completions.set(
      option,
      description ? { ...item, documentation: { kind: MarkupKind.Markdown, value: description } } : item,
    );
  }
};

const addFieldMembers = (completions: Map<string, CompletionItem>, members: MemberCompletions | undefined) => {
  for (const member of members?.items ?? []) {
    if (members?.fieldNames?.has(member.label) && !completions.has(member.label)) completions.set(member.label, member);
  }
};

const readsAssetKind = (members: MemberCompletions) =>
  DEFINE_VALUE_ASSET_TYPES.has(members.globalName ?? "");

const addAssetMembers = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  members: MemberCompletions,
) => {
  if (members.globalPath && members.typed !== undefined) {
    const path = `${members.globalPath}.${members.typed}`;
    addStructAccessPathCompletions(completions, program, path, path.length);
  }
  addFieldMembers(completions, members);
};

const VALUE_RULES: SparkdownNodeName[] = ["LuauAccessPath", "LuauDivertTargetLiteral"];

const HANDLER_TYPES: DeclarationType[] = ["function", "scene"];

const addHandlerCompletions = (
  completions: Map<string, CompletionItem>,
  scopes: DeclarationScopes,
  range: Range,
) => {
  for (const type of HANDLER_TYPES) {
    for (const name of scopes[""]?.[type] ?? []) {
      if (!name || completions.has(name)) continue;
      completions.set(name, {
        label: name,
        textEdit: { newText: name, range },
        labelDetails: { description: type },
        kind: type === "function" ? CompletionItemKind.Function : CompletionItemKind.Class,
      });
    }
  }
};

const isWithinSection = (scopePath: string, path: string) =>
  !path || scopePath === path || scopePath.startsWith(path + ".");

const addMutableAccessPathCompletions = (
  completions: Map<string, CompletionItem>,
  scopes: DeclarationScopes,
  valueText: string,
  valueCursorOffset: number,
  scopePath: string,
  insertTextPrefix: string = "",
) => {
  const valueTextAfterCursor = valueText.slice(valueCursorOffset);
  if (!valueTextAfterCursor) {
    const parts = valueText?.split(".") || [];
    if (scopes) {
      const types: DeclarationType[] = ["var", "param"];
      for (const [path, declarations] of Object.entries(scopes)) {
        if (parts.length <= 1 && isWithinSection(scopePath, path)) {
          for (const type of types) {
            if (declarations[type]) {
              for (const name of declarations[type]) {
                if (name) {
                  const description = type;
                  const kind = CompletionItemKind.Class;
                  const completion: CompletionItem = {
                    label: name,
                    insertText: insertTextPrefix + name,
                    labelDetails: { description },
                    kind,
                  };
                  if (completion.label && !completions.has(completion.label)) {
                    completions.set(completion.label, completion);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
};

const addImmutableAccessPathCompletions = (
  completions: Map<string, CompletionItem>,
  scopes: DeclarationScopes,
  valueText: string,
  valueCursorOffset: number,
  scopePath: string,
  insertTextPrefix: string = "",
) => {
  const valueTextAfterCursor = valueText.slice(valueCursorOffset);
  if (!valueTextAfterCursor) {
    const parts = valueText?.split(".") || [];
    if (scopes) {
      const types: DeclarationType[] = ["const", "function", "define"];
      for (const [path, declarations] of Object.entries(scopes)) {
        if (parts.length <= 1 && isWithinSection(scopePath, path)) {
          for (const type of types) {
            if (declarations[type]) {
              for (const name of declarations[type]) {
                if (name) {
                  const description = type;
                  const kind = type === "function"
                    ? CompletionItemKind.Function
                    : CompletionItemKind.Class;
                  const completion: CompletionItem = {
                    label: name,
                    insertText: insertTextPrefix + name,
                    labelDetails: { description },
                    kind,
                  };
                  if (completion.label && !completions.has(completion.label)) {
                    completions.set(completion.label, completion);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
};

const addStructAccessPathCompletions = (
  completions: Map<string, CompletionItem>,
  program: SparkProgram | undefined,
  valueText: string,
  valueCursorOffset: number,
  insertTextPrefix: string = "",
) => {
  const valueTextAfterCursor = valueText.slice(valueCursorOffset);
  if (!valueTextAfterCursor) {
    const parts = valueText?.split(".") || [];
    const type = parts[0];
    if (program?.context) {
      if (parts.length === 2 && type) {
        addStructReferenceCompletions(completions, program, typedImageTypes(type));
      } else {
        const parentPath =
          parts.length === 1
            ? ""
            : valueText.endsWith(".")
              ? valueText.slice(0, -1)
              : valueText;
        const props = getProperty(program.context, parentPath);
        if (props) {
          for (const [propName, v] of Object.entries(props)) {
            if (!propName.startsWith("$")) {
              const keyStartsWith = parts.at(-1) || "";
              if (!keyStartsWith || propName.startsWith(keyStartsWith)) {
                const description =
                  typeof v === "object" ? undefined : typeof v;
                const kind =
                  parts.length <= 1
                    ? CompletionItemKind.TypeParameter
                    : parts.length === 2
                      ? CompletionItemKind.Variable
                      : CompletionItemKind.Property;
                const completion: CompletionItem = {
                  label: propName,
                  insertText: insertTextPrefix + propName,
                  labelDetails: { description },
                  kind,
                  insertTextMode: InsertTextMode.asIs,
                };
                if (completion.label && !completions.has(completion.label)) {
                  completions.set(completion.label, completion);
                }
              }
            }
          }
        }
      }
    }
  }
};

const LUAU_DIVERT_PLACES: SparkdownNodeName[] = [
  "LuauDivertTargetLiteral",
  "LuauDivertMissingTarget",
  "LuauEmptyDivert",
  "LuauAlternatorSeparator",
  "LuauAlternatorArms",
];

const enclosingRule = (node: GrammarSyntaxNode<SparkdownNodeName>) => {
  let parent = node.parent;
  while (parent?.name.endsWith("_content")) parent = parent.parent;
  return parent as GrammarSyntaxNode<SparkdownNodeName> | null;
};

const SHOWN_VALUE_HOLDERS: SparkdownNodeName[] = [
  "LuauAlternatorSeparator",
  "LuauAlternatorArms",
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorBlock",
  "LuauSparkdownInlineGluedAlternatorArm",
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "LuauParenthetical",
  "LuauTernaryExpression",
  "LuauThenExpression",
  "LuauElseExpression",
  "LuauThenNextLineArm",
  "LuauInterpolatedStringExpression",
  "LuauDoubleQuotedStringInterpolation",
  "LuauDoubleQuotedString",
  "LuauBacktickStringInterpolation",
  "LuauInterpolatedString",
  "LuauStoryTextInterpolation",
  "LuauStoryTextLiteral",
];

const SHOWN_TEXT_PREFIXES = ["StoryText", "Arm", "GluedArm", "Nested"];

const isLogicalOperation = (node: GrammarSyntaxNode<SparkdownNodeName>) => isExplicitRuleName(node.name, "LuauLogicalOperation");

const significantSibling = (node: GrammarSyntaxNode<SparkdownNodeName>, side: "nextSibling" | "prevSibling") => {
  let sibling = node[side];
  while (sibling && isWhitespaceNode(sibling.name as SparkdownNodeName)) sibling = sibling[side];
  return sibling;
};

const logicalOperatorOf = (operation: GrammarSyntaxNode<SparkdownNodeName>, read: (from: number, to: number) => string) => {
  const operator = getDescendent(["LuauLogicalOperator", "LuauSparkdownExplicitLogicalOperator"], operation);
  return operator ? read(operator.from, operator.to).trim() : "";
};

const isNegated = (operand: GrammarSyntaxNode<SparkdownNodeName>, read: (from: number, to: number) => string) => {
  const before = significantSibling(operand, "prevSibling");
  return !!before && isExplicitRuleName(before.name, "LuauLogicalOperator") && read(before.from, before.to).trim() === "not";
};

const isLostFirstOperand = (node: GrammarSyntaxNode<SparkdownNodeName>, read: (from: number, to: number) => string) => {
  let next = significantSibling(node, "nextSibling") as GrammarSyntaxNode<SparkdownNodeName> | null;
  while (next && isExplicitRuleName(next.name, "LuauTypeCastOperation")) {
    next = significantSibling(next, "nextSibling") as GrammarSyntaxNode<SparkdownNodeName> | null;
  }
  if (!next?.name.endsWith("Operation")) return false;
  return !isLogicalOperation(next) || logicalOperatorOf(next, read) !== "or";
};

const holdsArguments = (node: GrammarSyntaxNode<SparkdownNodeName>) => {
  if (!isExplicitRuleName(node.name, "LuauParenthetical")) return false;
  const before = significantSibling(node, "prevSibling")?.name;
  return before !== undefined && !before.endsWith("Operator") && !isExplicitRuleName(before, "LuauAlternatorSeparator");
};

const showsOperand = (
  holder: GrammarSyntaxNode<SparkdownNodeName>,
  operand: GrammarSyntaxNode<SparkdownNodeName>,
  read: (from: number, to: number) => string,
) => {
  if (isLogicalOperation(holder)) return !isNegated(operand, read);
  return (
    SHOWN_TEXT_PREFIXES.some((prefix) => holder.name.startsWith(prefix)) ||
    SHOWN_VALUE_HOLDERS.some((name) => isExplicitRuleName(holder.name, name))
  );
};

const isShownInChoiceText = (stack: GrammarSyntaxNode<SparkdownNodeName>[], read: (from: number, to: number) => string) => {
  const choice = stack.find((n) => n.name === "Choice");
  if (!choice) return false;
  let rule: GrammarSyntaxNode<SparkdownNodeName> | null =
    stack.find((n) => LUAU_DIVERT_PLACES.some((place) => isExplicitRuleName(n.name, place))) ?? null;
  if (!rule) {
    const divert = stack.find((n) => n.name === "Divert");
    return !!divert && isGluedOptionDivert(choice, divert);
  }
  let bindsLoosest = false;
  while (rule && !rule.name.startsWith("Choice")) {
    if (isLostFirstOperand(rule, read) || holdsArguments(rule)) return false;
    const holder = enclosingRule(rule);
    const inOperation = holder?.name.endsWith("Operation") ?? false;
    bindsLoosest = inOperation && (bindsLoosest || (isLogicalOperation(rule) && logicalOperatorOf(rule, read) !== "not"));
    if (holder && !bindsLoosest && !holder.name.startsWith("Choice") && !showsOperand(holder, rule, read)) return false;
    rule = holder;
  }
  return rule !== null;
};

const isInChoiceText = (node: GrammarSyntaxNode<SparkdownNodeName>) => {
  for (let rule = enclosingRule(node); rule; rule = enclosingRule(rule)) {
    if (rule.name.startsWith("Choice")) return true;
  }
  return false;
};

const isStoryArms = (arms: GrammarSyntaxNode<SparkdownNodeName> | null): boolean => {
  if (!arms || !isExplicitRuleName(arms.name, "LuauAlternatorArms")) return false;
  const block = enclosingRule(arms);
  const holder = block && enclosingRule(block);
  if (!holder) return false;
  if (isExplicitRuleName(holder.name, "LuauAlternatorArms")) return isStoryArms(holder);
  return (
    holder.name === "LuauInterpolatedStringExpression" &&
    !enclosingRule(holder)?.name.startsWith("Luau") &&
    !isInChoiceText(holder)
  );
};

const acceptsTerminator = (stack: GrammarSyntaxNode<SparkdownNodeName>[]) => {
  const place = stack.find(
    (n) => n.name === "Divert" || n.name === "ArmDivert" || LUAU_DIVERT_PLACES.some((rule) => isExplicitRuleName(n.name, rule)),
  );
  if (!place || place.name === "Divert" || place.name === "ArmDivert") return true;
  return isStoryArms(isExplicitRuleName(place.name, "LuauAlternatorArms") ? place : enclosingRule(place));
};

const addDivertPathKeywords = (
  completions: Map<string, CompletionItem>,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  valueText: string,
  valueCursorOffset: number,
  insertTextPrefix: string = "",
) => {
  if (!acceptsTerminator(stack)) return;
  const valueTextAfterCursor = valueText.slice(valueCursorOffset);
  if (!valueTextAfterCursor) {
    const parts = valueText?.split(".") || [];
    if (parts.length <= 1) {
      addKeywordCompletions(
        completions,
        "terminator",
        FLOW_KEYWORDS,
        undefined,
        insertTextPrefix,
      );
    }
  }
};

const addDivertPathCompletions = (
  completions: Map<string, CompletionItem>,
  scopes: DeclarationScopes,
  valueText: string,
  valueCursorOffset: number,
  scopePath: string,
  insertTextPrefix: string = "",
) => {
  const valueTextAfterCursor = valueText.slice(valueCursorOffset);
  if (!valueTextAfterCursor) {
    const parts = valueText?.split(".") || [];
    if (scopes) {
      const types: DeclarationType[] = ["scene", "branch", "label"];
      for (const [path, declarations] of Object.entries(scopes)) {
        if (
          (parts.length <= 1 && isWithinSection(scopePath, path)) ||
          (parts.length > 1 && path === parts.slice(0, -1).join("."))
        ) {
          for (const type of types) {
            if (declarations[type]) {
              for (const name of declarations[type]) {
                if (name) {
                  const description = type;
                  const kind = CompletionItemKind.Class;
                  const completion: CompletionItem = {
                    label: name,
                    insertText: insertTextPrefix + name,
                    labelDetails: { description },
                    kind,
                  };
                  if (completion.label && !completions.has(completion.label)) {
                    completions.set(completion.label, completion);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
};

const completionsAt = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  scripts: Map<string, AnnotatedScript>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  position: Position,
  context: CompletionContext | undefined,
): CompletionItem[] | null | undefined => {
  if (!document) {
    return undefined;
  }
  if (!tree) {
    return undefined;
  }

  const documentCursorOffset = document.offsetAt(position);
  const cursor = { uri: document.uri, offset: documentCursorOffset };

  const completions: Map<string, CompletionItem> = new Map();

  const leftStack = getStack<SparkdownNodeName>(
    tree,
    document.offsetAt(position),
    -1,
  );

  if (!leftStack[0]) {
    return null;
  }

  const amendTargets = amendTargetCompletions(document, tree, program, position);
  if (amendTargets) {
    return amendTargets;
  }

  const read = (from: number, to: number) => document.read(from, to);
  let configCursorCache: ConfigBodyCursor | null | undefined;
  let configValuePart: DefineValueReading["part"];
  const configCursor = () => {
    if (configCursorCache === undefined) {
      const cursor = configCursorAt(tree, documentCursorOffset, read);
      const reading = cursor?.value ? readDefineValue(tree, documentCursorOffset, cursor.value, read) : undefined;
      configValuePart = reading?.part;
      configCursorCache = cursor && reading ? { ...cursor, value: reading.value } : cursor;
    }
    return configCursorCache;
  };
  const defineNode = leftStack.find((node) => node.name === "LuauDefine")?.node;
  const plainDefine = defineNode && !configDefineBodyKind(defineNode, read) ? defineNode : undefined;
  let plainCursorCache: DefineCursor | null | undefined;
  let plainValuePart: DefineValueReading["part"];
  const plainCursor = () => {
    if (plainCursorCache === undefined) {
      const cursor = plainDefine ? plainDefineCursorAt(plainDefine, documentCursorOffset, read) : null;
      const reading = cursor?.value ? readDefineValue(tree, documentCursorOffset, cursor.value, read) : undefined;
      plainValuePart = reading?.part;
      plainCursorCache = cursor && reading ? { ...cursor, value: reading.value } : cursor;
    }
    return plainCursorCache;
  };

  let fieldStart: DefineFieldStart | null = null;

  const getNodeText = (node: SyntaxNode | undefined | null) =>
    node ? read(node.from, node.to) : "";

  const clauseKeywordsWritten = (commandName: SparkdownNodeName) => {
    const command = leftStack.find((n) => n.type.name === commandName);
    const written: { text: string; from: number }[] = [];
    if (command) {
      tree.iterate({
        from: command.from,
        to: command.to,
        enter: (node) => {
          if (
            node.name === "AssetCommandClauseKeyword" &&
            (documentCursorOffset <= node.from || documentCursorOffset > node.to)
          ) {
            written.push({ text: read(node.from, node.to), from: node.from });
          }
        },
      });
    }
    return written;
  };

  const withOwning = (written: readonly { text: string; from: number }[], offset: number) => {
    const owner = written.findLast((keyword) => (keyword.text === "with" || keyword.text === "using") && keyword.from < offset);
    return owner?.text === "with" ? owner.from : -1;
  };

  const writtenClauses = (commandName: SparkdownNodeName, severalWiths = false) => {
    const written = clauseKeywordsWritten(commandName);
    if (!severalWiths) {
      return written.map(({ text }) => text);
    }
    const cursorOwner = withOwning(written, documentCursorOffset);
    return written
      .filter(
        ({ text, from }) =>
          text !== "with" && (!DIRECTIVE_WITH_OWNED_WORDS.includes(text) || withOwning(written, from) === cursorOwner),
      )
      .map(({ text }) => text);
  };

  const isNameAfterName = (node: SyntaxNode | undefined) => {
    if (node?.name !== "AssetCommandFileName" || node.prevSibling) return false;
    let name = node.parent;
    while (name && name.name !== "AssetCommandName") name = name.parent;
    const gap = name?.prevSibling;
    if (gap?.name === "AssetCommandNoneName") return /[ \t]$/.test(read(gap.from, gap.to));
    return gap?.name === "AssetCommandSeparator" && gap.prevSibling?.name === "AssetCommandName";
  };

  const isClauseStart = (node: SyntaxNode | undefined) => {
    if (node?.name !== "NameValue") {
      return false;
    }
    return !keywordOfValue(node);
  };

  const getCursorOffset = (node: SyntaxNode | undefined) =>
    node
      ? documentCursorOffset < node.from
        ? 0
        : documentCursorOffset > node.to
          ? node.to - node.from
          : documentCursorOffset - node.from
      : 0;

  const isCursorAfterNodeText = (node: SyntaxNode | undefined) => {
    if (!node) {
      return true;
    }
    const nodeText = getNodeText(node);
    const nodeCursorOffset = getCursorOffset(node);
    const nodeTextAfterCursor = nodeText.slice(nodeCursorOffset);
    return !nodeTextAfterCursor.trim();
  };

  const buildCompletions = () => {
    const fieldTable = (fieldStart?.form ?? (configCursor() ?? plainCursor())?.container.form) === "table";
    return Array.from(completions.values()).map((c, index) => ({
      ...(fieldTable ? asTableEntry(c) : c),
      sortText: c.sortText ?? String(index).padStart(10, "0"),
    }));
  };

  const cueStartBeingWritten = (contentNode: SyntaxNode | undefined) => {
    const written =
      contentNode &&
      readSpeakerBeingWritten(
        read(contentNode.from, documentCursorOffset).trimStart(),
        read(documentCursorOffset, contentNode.to),
      );
    const speakerEndsCue =
      written && written.endsCue ? cueBeingTyped(written.name, program) : false;
    return { written, speakerEndsCue };
  };

  const addCueStartCompletions = (
    contentNode: GrammarSyntaxNode<SparkdownNodeName> | undefined,
    { written, speakerEndsCue }: ReturnType<typeof cueStartBeingWritten>,
  ) => {
    if (written && speakerEndsCue) {
      addSpeakerCompletions(
        completions,
        program,
        document.range(
          documentCursorOffset - written.typed.length,
          documentCursorOffset + written.rest.length + written.tail.length,
        ),
        `${written.tail.trimEnd()}: `,
      );
    } else {
      addCharacterCompletions(
        completions,
        scripts,
        document.uri,
        contentNode,
        "",
        ": ",
        true,
        program,
      );
    }
  };

  const addMissing = (items: CompletionItem[]) => {
    for (const item of items) if (!completions.has(item.label)) completions.set(item.label, item);
  };

  const addFieldValues = (places: readonly DefinitionPlace[], value: ConfigDefineValueAt) => {
    const { key, quote, closed, typedFrom, restTo } = value;
    const typed = read(typedFrom, documentCursorOffset);
    for (const place of places) {
      const { type, name, path } = place;
      const comma = quote && STYLING_DEFINE_TYPES.includes(type) ? typed.lastIndexOf(",") : -1;
      const entryFrom = comma < 0 ? typedFrom : typedFrom + comma + 1 + /^\s*/.exec(typed.slice(comma + 1))![0].length;
      addConfigValueCompletions(
        completions,
        program,
        config,
        type,
        name,
        "." + [...path, key].join("."),
        quote ? (closed ? "closed" : "open") : "none",
        quote ?? '"',
        document.range(entryFrom, restTo),
        context,
        new Set(comma < 0 ? [] : typed.slice(0, comma).split(",").map((entry) => entry.trim())),
        valueSpacing(value, entryFrom, read),
        writtenKindsAt(program, config, place, value.key),
      );
    }
  };

  const addPlainFieldValues = (places: readonly DefinitionPlace[], value: ConfigDefineValueAt, edited?: { type: string; name: string }) => {
    for (const place of places) {
      const { type, name, path } = place;
      addPlainValueCompletions(
        completions,
        program,
        config,
        type,
        name,
        "." + [...path, value.key].join("."),
        document.range(value.typedFrom, value.restTo),
        context,
        valueSpacing(value, value.typedFrom, read),
        edited,
        writtenKindsAt(program, config, place, value.key),
      );
    }
  };

  const addPropertyValues = ({ places, value }: PropertyValueAt) => {
    if (value.quote) addFieldValues(places, value);
    else addPlainFieldValues(places, value);
    for (const [index, [label, item]] of [...completions].entries()) completions.set(label, asPropertyValue(item, index));
  };

  if (insideComment(tree, documentCursorOffset, read)) {
    return [];
  }

  const newProperties = newPropertyCompletions(document, tree, scripts, program, config, position);
  if (newProperties && !newProperties.mayListItem) {
    addMissing(newProperties.names);
    return buildCompletions();
  }

  const slotLayouts = getSlotListCompletions(document, tree, documentCursorOffset, program);
  if (slotLayouts) {
    return slotLayouts;
  }

  const atLiterals = getAtLiteralCompletions(document, tree, position);
  if (atLiterals) {
    for (const item of atLiterals) {
      completions.set(item.label, item);
    }
    return buildCompletions();
  }

  const madeByNew = definitionsAfterNew(tree, documentCursorOffset, read, program);
  if (madeByNew) {
    return madeByNew;
  }

  const tagBeingTyped = storyTagBeingTyped(document, tree, position);
  if (tagBeingTyped) {
    const opening = new Map(getStoryTagCompletions(tagBeingTyped).map((item) => [item.label, item]));
    addStructReferenceCompletions(opening, program, ["texteffect"], isBuiltInTagName);
    for (const item of opening.values()) {
      if (!tagBeingTyped.closing || item.label.startsWith("/")) {
        completions.set(item.label, item);
      }
      const closing = closingTagCompletion(item, tagBeingTyped);
      if (closing) {
        completions.set(closing.label, closing);
      }
    }
    for (const item of completions.values()) {
      item.textEdit ??= { range: tagBeingTyped.range, newText: item.label };
    }
    return buildCompletions();
  }

  const selectorFunction = leftStack.find((node) => node.name === "SelectorValueFunction");
  const styleSelectorFunction = !!selectorFunction && !inPlainDefineKey(selectorFunction, read);
  const showingTyped = styleSelectorFunction
    ? SHOWING_ARGUMENT_BEFORE.exec(
        read(document.offsetAt({ line: position.line, character: 0 }), documentCursorOffset),
      )
    : null;
  if (showingTyped) {
    addShowingNameCompletions(completions, program);
    return buildCompletions();
  }
  const lineTyped = styleSelectorFunction
    ? LINE_ARGUMENT_BEFORE.exec(
        read(document.offsetAt({ line: position.line, character: 0 }), documentCursorOffset),
      )
    : null;
  if (lineTyped) {
    completions.set(NO_LINE_LABEL, {
      label: NO_LINE_LABEL,
      labelDetails: { description: `no ${lineTyped[1]}` },
      kind: CompletionItemKind.Keyword,
    });
    addLineLabelCompletions(completions, lineTyped[1]!, scripts, program);
    return buildCompletions();
  }

  const configDeclaration = configDeclarationAt(leftStack, read);
  const configValue = configDeclaration ? configCursor()?.value : null;
  const readsLuau =
    !!configValue?.key &&
    !configValue.quote &&
    !(configDeclaration?.kind === "morph" && MORPH_LITERAL_KEYS.has(configValue.key));
  const configValueMembers = readsLuau
    ? getMemberCompletions(document, tree, scripts, program, documentCursorOffset)
    : undefined;
  if (configValueMembers && readsAssetKind(configValueMembers)) {
    const wholeValue =
      configDeclaration?.kind !== "morph" &&
      DEFINE_VALUE_REFERENCE.test(read(configValue!.typedFrom, documentCursorOffset)) &&
      read(documentCursorOffset, Math.max(documentCursorOffset, configValue!.to)).trim() === "";
    if (wholeValue) addAssetMembers(completions, program, configValueMembers);
    else addFieldMembers(completions, configValueMembers);
  } else {
    for (const member of configValueMembers?.items ?? []) completions.set(member.label, member);
  }
  const numberConstants =
    configValueMembers?.globalPath === "math" && /\bmath\.\w*$/.test(read(configValue!.typedFrom, documentCursorOffset));
  if (completions.size > 0 || (configValueMembers && !numberConstants)) return buildCompletions();
  const morphNode = configDeclaration?.kind === "morph" ? configDeclaration.node : null;
  if (morphNode) {
    const morphCursor = configCursor();
    const defineEntry = morphCursor ? defineMorphEntry(morphCursor, documentCursorOffset, read) : null;
    if (morphCursor && !defineEntry) {
      return [];
    }
    const morphLiteral =
      morphCursor?.value?.key && MORPH_LITERAL_KEYS.has(morphCursor.value.key) && !stringPartAt(tree, documentCursorOffset);
    const morphStringValue = morphCursor?.value && configValuePart && !morphLiteral ? morphCursor.value : null;
    if (morphStringValue) {
      const variables = new Map<string, CompletionItem>();
      if (configValuePart === "code" && morphStringValue.key) {
        addDefineVariableCompletions(variables, scripts, document, tree, documentCursorOffset, "morph", morphStringValue.key, morphStringValue);
      }
      return [...variables.values()];
    }
    const morphCompletions = getMorphCompletions(
      (line) => document.getLineText(line),
      {
        startLine: morphCursor ? position.line - 1 : document.positionAt(morphNode.from).line,
        endLine: morphCursor ? position.line + 1 : document.positionAt(morphNode.from).line,
        name: configDeclaration?.name ?? "",
      },
      program,
      position,
      {
        path: (morphCursor?.path ?? []).map((key) => (key === "0" ? "-" : key)),
        entry: defineEntry
          ? defineEntry.entry
          : braceEntryAt(
              tree,
              documentCursorOffset,
              document.offsetAt({ line: position.line, character: 0 }),
              read,
            ),
        ...defineBlockStates(morphNode, read),
        ...morphParentTrigger(morphParent(morphNode, read), scripts, config),
      },
    );
    if (morphCompletions) {
      if (!defineEntry) return morphCompletions;
      const fieldTable = morphCursor?.container.form === "table";
      const items = defineMorphItems(morphCompletions, defineEntry, fieldTable);
      const written = fieldTable ? items.map(asTableEntry) : items;
      const morphValue = morphCursor?.value;
      if (morphValue?.key && !morphValue.quote) {
        const variables = new Map(written.map((item) => [String(item.label), item]));
        addDefineVariableCompletions(variables, scripts, document, tree, documentCursorOffset, "morph", morphValue.key, morphValue);
        return [...variables.values()];
      }
      return written;
    }
  }

  const lineBeforeCursor = document.getLineText(position.line).slice(0, position.character);
  const lineAfterCursor = document.getLineText(position.line).slice(position.character);
  const optionStart = alternatorOptionStartAt(tree, documentCursorOffset, read);
  const action = leftStack.find((node) => node.name === "ImplicitAction");
  const isLabelPlace =
    !optionStart?.isSingleLine &&
    startsLabelStatement(optionStart?.typed ?? lineBeforeCursor, lineAfterCursor) &&
    (!action || startsLabelStatement(read(action.from, documentCursorOffset), lineAfterCursor));
  const optionKeywords = optionStart
    ? ALTERNATOR_KEYWORDS.filter((keyword) => keyword.startsWith(optionStart.typed))
    : [];
  if (optionKeywords.length) {
    for (const keyword of optionKeywords) {
      completions.set(keyword, {
        label: keyword,
        insertText: keyword,
        labelDetails: { description: "nested set" },
        kind: CompletionItemKind.Keyword,
        documentation: {
          kind: MarkupKind.Markdown,
          value: alternatorKeywordDocumentation(keyword),
        },
      });
    }
    if (isLabelPlace) {
      addMissing([labelCompletion()]);
    }
    return buildCompletions();
  }

  if (program?.context && leftStack.some((node) => node.name === "ImageCommand")) {
    const asset = leftStack.find((node) => node.name === "AssetCommandName");
    const prefix = asset ? read(asset.from, documentCursorOffset) : "";
    const match = prefix.match(/(?:^|[+])\s*([a-zA-Z_]\w*(?:@\w+)*)((?::[\w.-]*)+)$/);
    if (match) {
      const name = match[1]!;
      const current = match[2]!.split(":").at(-1) ?? "";
      const start = documentCursorOffset - current.length;
      const { before, after } = readAssetCommandAttributes(leftStack, read, documentCursorOffset, start);
      const attributeNode = leftStack.find((node) => node.name === "AssetCommandFilterName");
      const image = getContextEntry(program.context, "filteredimage", name) ?? getContextEntry(program.context, "layeredimage", name) ?? getContextEntry(program.context, "image", name);
      const vocabulary = resolveImageAttributes(program.context, image, { visibility: false }).vocabulary;
      if (vocabulary) {
        const pick = directiveOwnLookPick(tree, read, start);
        for (const choice of attributeCompletionChoices(vocabulary, current, [...before, ...after])) {
          completions.set(choice.label, attributeCompletionItem(
            choice,
            `${name} attribute`,
            document.range(start + choice.offset, attributeNode?.to ?? documentCursorOffset),
            (attribute) => ({ type: "filteredimage", name,
              filtered: { image: name, attributes: [...before, attribute, ...after] },
              ...(pick === undefined ? {} : { pick }) }),
          ));
        }
      }
      return buildCompletions();
    }
  }

  const pictureCursor = leftStack.some((node) => node.name === "LuauDefine") ? configCursor() : null;
  const pictureTyping = pictureCursor
    ? pictureCursor.value && !configValuePart
      ? stylePictureTypingInDefine(pictureCursor.value, pictureCursor.reading.kind, documentCursorOffset, read)
      : undefined
    : stylePictureTypingAt(
        leftStack,
        read(document.offsetAt({ line: position.line, character: 0 }), documentCursorOffset),
        documentCursorOffset,
        read,
      );
  if (program?.context && pictureTyping) {
    const request = pictureAttributeRequest(pictureTyping);
    if (request) {
      const image =
        getContextEntry(program.context, "filteredimage", request.name) ??
        getContextEntry(program.context, "layeredimage", request.name) ??
        getContextEntry(program.context, "image", request.name);
      const vocabulary = resolveImageAttributes(program.context, image, { visibility: false }).vocabulary;
      if (vocabulary) {
        for (const choice of attributeCompletionChoices(vocabulary, request.current, request.written)) {
          completions.set(choice.label, attributeCompletionItem(
            choice,
            `${request.name} attribute`,
            document.range(request.start + choice.offset, documentCursorOffset),
            (attribute) => ({ type: "filteredimage", name: request.name,
              filtered: { image: request.name, attributes: [...request.written, attribute] } }),
          ));
        }
      }
      return buildCompletions();
    }
    for (const item of getStylePictureNameCompletions(program, pictureTyping, (from, to) => document.range(from, to), documentCursorOffset)) {
      completions.set(String(item.label), item);
    }
    const pictureValue = pictureCursor?.value;
    if (pictureCursor && pictureValue?.key && !pictureValue.quote) {
      addDefineVariableCompletions(completions, scripts, document, tree, documentCursorOffset, pictureCursor.reading.kind, pictureValue.key, pictureValue);
    }
    return buildCompletions();
  }

  const synthFields = getSynthFieldCompletions(tree, documentCursorOffset, read, program, config);
  if (synthFields) {
    for (const item of synthFields) {
      completions.set(item.label, item);
    }
    return buildCompletions();
  }

  const quotedAttribute = leftStack.find((node) =>
    node.name === "LuauDoubleQuotedString" || node.name === "LuauSingleQuotedString",
  );
  const attributeTable = leftStack.find((node) => isExplicitRuleName(node.name, "LuauTable"));
  const attributeProperty = leftStack.find((node) => node.name === "LuauPropertyDefinition");
  const attributeValue = attributeProperty && propertyValueCandidates(attributeProperty.node).opNode;
  const attributeDefine = getDefineContext(leftStack, read);
  if (program?.context && quotedAttribute && attributeTable && attributeProperty &&
      attributeDefine?.type === "filteredimage" &&
      leftStack.filter((node) => isExplicitRuleName(node.name, "LuauTable")).length === 1 &&
      getNodeText(getDescendent("LuauVariableName", attributeProperty)) === "attributes" &&
      attributeValue && getDescendent("LuauTable", attributeValue)?.from === attributeTable.from) {
    const content = attributeTable.getChild("LuauTable_content");
    const entries: SyntaxNode[] = [];
    let literalList = !!content;
    for (let node = content?.firstChild; node; node = node.nextSibling) {
      if (node.name === "LuauDoubleQuotedString" || node.name === "LuauSingleQuotedString") entries.push(node);
      else if (!["ExtraWhitespace", "Newline", "LuauCommaSeparator", "LuauSemicolonSeparator"].includes(node.name)) literalList = false;
    }
    const open = getDescendent(["PunctuationStringDoubleQuoteOpen", "PunctuationStringSingleQuoteOpen"], quotedAttribute);
    const close = getDescendent(["PunctuationStringDoubleQuoteClose", "PunctuationStringSingleQuoteClose"], quotedAttribute);
    const image = getContextEntry(program.context, "filteredimage", attributeDefine.name);
    const vocabulary = resolveImageAttributes(program.context, image, { visibility: false }).vocabulary;
    if (literalList && vocabulary && open && close && documentCursorOffset >= open.to && documentCursorOffset <= close.from &&
        inWholeQuotedText(tree, documentCursorOffset, quotedAttribute.from, quotedAttribute.to, read)) {
      const before: string[] = [];
      const after: string[] = [];
      for (const entry of entries) {
        if (entry.from === quotedAttribute.from) continue;
        const value = getNodeText(entry).trim().slice(1, -1);
        (entry.to <= quotedAttribute.from ? before : after).push(value);
      }
      const current = read(open.to, documentCursorOffset);
      for (const choice of attributeCompletionChoices(vocabulary, current, [...before, ...after])) {
        completions.set(choice.label, attributeCompletionItem(
          choice,
          `${attributeDefine.name} attribute`,
          document.range(open.to + choice.offset, close.from),
          (attribute) => ({ type: "filteredimage", name: attributeDefine.name,
            filtered: { image: image.image?.$name, attributes: [...before, attribute, ...after] } }),
        ));
      }
      return buildCompletions();
    }
  }

  if (program?.context && quotedAttribute && attributeProperty &&
      attributeDefine?.type === "character" &&
      getNodeText(getDescendent("LuauVariableName", attributeProperty)) === "avatar" &&
      attributeValue && getDescendent(["LuauDoubleQuotedString", "LuauSingleQuotedString"], attributeValue)?.from === quotedAttribute.from) {
    const open = getDescendent(["PunctuationStringDoubleQuoteOpen", "PunctuationStringSingleQuoteOpen"], quotedAttribute);
    const close = getDescendent(["PunctuationStringDoubleQuoteClose", "PunctuationStringSingleQuoteClose"], quotedAttribute);
    if (open && documentCursorOffset >= open.to && (!close || documentCursorOffset <= close.from) &&
        inWholeQuotedText(tree, documentCursorOffset, quotedAttribute.from, attributeProperty.to, read)) {
      const typing = { inline: false, typed: read(open.to, documentCursorOffset), start: open.to };
      for (const item of getStylePictureNameCompletions(program, typing, (from, to) => document.range(from, to), documentCursorOffset)) {
        if (item.label !== "none") {
          completions.set(String(item.label), item);
        }
      }
      return buildCompletions();
    }
  }

  const propPlace = addPropPlace(leftStack, read, program);
  const propLineBefore = read(document.offsetAt({ line: position.line, character: 0 }), documentCursorOffset);
  const propLineAfter = document.getLineText(position.line).slice(position.character);
  const attributeTyping = sparkleAttributeTypingAt(tree, propLineBefore, propLineAfter, documentCursorOffset);
  const customPropertyTyping = customPropertyTypingAt(leftStack, propLineBefore, documentCursorOffset, read, attributeTyping, leftStack.some((node) => node.name === "LuauDefine") ? configCursor() : null);
  if (customPropertyTyping) {
    for (const item of getCustomPropertyCompletions(program, customPropertyTyping, propLineAfter, (from, to) => document.range(from, to))) {
      completions.set(String(item.label), item);
    }
    return buildCompletions();
  }
  const propValues = getPropValueCompletions(
    propPlace,
    propLineBefore,
    propLineAfter,
    documentCursorOffset,
    (from, to) => document.range(from, to),
  );
  if (propValues.length > 0) {
    for (const value of propValues) {
      completions.set(value.label, value);
    }
    return buildCompletions();
  }
  const kindValues = getKindValueCompletions(
    () => takesKindAt(leftStack, read, program),
    () => kindCompletions(program, scripts, cursor),
    propLineBefore,
    propLineAfter,
    documentCursorOffset,
    (from, to) => document.range(from, to),
  );
  if (kindValues.length > 0) {
    for (const value of kindValues) {
      completions.set(value.label, value);
    }
    return buildCompletions();
  }
  const fromValues = getFromValueCompletions(
    propPlace,
    () => layoutWords(program?.sparkle, leftStack, read, innermostElement(leftStack)),
    propLineBefore,
    propLineAfter,
    documentCursorOffset,
    (from, to) => document.range(from, to),
  );
  if (fromValues.length > 0) {
    for (const value of fromValues) {
      completions.set(value.label, value);
    }
    return buildCompletions();
  }
  if (attributeTyping) {
    const attributeRange = (from: number, to: number) => document.range(from, to);
    const attributes =
      attributeTyping.sigil === "@"
        ? getSparkleEventCompletions(attributeTyping, attributeRange)
        : getLayoutPropCompletions(attributeTyping, attributeRange, propPlace, takesKindAt(leftStack, read, program));
    for (const attribute of attributes) {
      completions.set(attribute.label, attribute);
    }
    return buildCompletions();
  }

  const handlerTyping = sparkleHandlerTypingAt(tree, propLineBefore, propLineAfter, documentCursorOffset);
  if (handlerTyping) {
    addHandlerCompletions(
      completions,
      getDeclarationScopes(scripts, cursor),
      document.range(handlerTyping.from, handlerTyping.to),
    );
    return buildCompletions();
  }

  const side = -1;
  const prevCursor = tree.cursorAt(leftStack[0].from - 1, side);
  const nextCursor = tree.cursorAt(leftStack[0].to + 1, side);
  const prevNode = prevCursor.node as GrammarSyntaxNode<SparkdownNodeName>;
  const nextNode = nextCursor.node as GrammarSyntaxNode<SparkdownNodeName>;
  const prevText = getNodeText(prevNode);

  const frontMatterValue = frontMatterValueAt(leftStack, documentCursorOffset, read);
  if (frontMatterValue) {
    addFrontMatterValueCompletions(
      completions,
      program,
      config,
      frontMatterValue,
      document.range(frontMatterValue.from, frontMatterValue.to),
      context,
    );
    if (completions.size > 0) {
      return buildCompletions();
    }
  }

  if (
    leftStack.some((n) => n.name === "FrontMatter") &&
    document.getLineText(position.line) === ""
  ) {
    const exclude = getDescendentsInsideParent(
      "FrontMatterFieldKeyword",
      "FrontMatter",
      leftStack,
    ).map((n) => getNodeText(n).toLowerCase());
    addStructPropertyNameCompletions(
      completions,
      program,
      config,
      "",
      "metadata",
      "",
      "",
      ": ",
      false,
      "",
      position,
      exclude,
    );
    return buildCompletions();
  }
  if (leftStack[0]?.name === "FrontMatterFieldKeyword") {
    const lineText = document.getLineText(position.line);
    const exclude = getOtherNodesInsideParent(
      "FrontMatterField",
      "FrontMatter",
      leftStack,
    ).map((n) => getNodeText(getDescendent("FrontMatterFieldKeyword", n)).toLowerCase());
    addStructPropertyNameCompletions(
      completions,
      program,
      config,
      "",
      "metadata",
      "",
      "",
      ": ",
      false,
      lineText,
      position,
      exclude,
    );
    return buildCompletions();
  }

  if (
    (isWhitespaceNode(leftStack[0]?.name) &&
      prevNode?.name === "RunKeyword") ||
    (isWhitespaceNode(leftStack[0]?.name) &&
      leftStack.some((n) => n?.name === "Run_begin")) ||
    leftStack.some((n) => n?.name === "RunContent")
  ) {
    const runContentNode = getDescendentInsideParent(
      "RunContent",
      "Run",
      leftStack,
    );
    const runKeywordNode = getDescendentInsideParent(
      "RunKeyword",
      "Run",
      leftStack,
    );
    const typed = runKeywordNode
      ? read(runKeywordNode.to, documentCursorOffset).trimStart()
      : "";
    const after = runContentNode
      ? getNodeText(runContentNode).slice(getCursorOffset(runContentNode)).trim()
      : "";
    if (!after || (after.length === 1 && after === typed[0])) {
      addRunCompletions(
        completions,
        program,
        config,
        document.uri,
        typed,
        position,
      );
    }
    return buildCompletions();
  }

  const isSpaceInHead =
    isWhitespaceNode(leftStack[0]?.name) &&
    tree.resolveInner(leftStack[0].from, -1).name !== "ColonSeparator";

  if (
    (isSpaceInHead &&
      leftStack.some((n) => n?.name === "BlockDialogue_begin")) ||
    (isSpaceInHead &&
      leftStack.some((n) => n?.name === "InlineDialogue_begin")) ||
    leftStack.some((n) => n?.name === "DialogueCharacter")
  ) {
    const dialogueCharacterNode = getDescendentInsideParent(
      "DialogueCharacter",
      ["BlockDialogue_begin", "InlineDialogue_begin", "ChoiceCue"],
      leftStack,
    );
    const written =
      dialogueCharacterNode &&
      readSpeakerBeingWritten(
        read(dialogueCharacterNode.from, documentCursorOffset),
        read(documentCursorOffset, dialogueCharacterNode.to),
      );
    const isAfterCueMark =
      dialogueCharacterNode &&
      /[)\]~]\s*$/.test(
        read(
          getDescendent("DialogueCharacterDirectives", dialogueCharacterNode)?.to ??
            dialogueCharacterNode.from,
          documentCursorOffset,
        ),
      );
    if (written) {
      addSpeakerCompletions(
        completions,
        program,
        document.range(
          documentCursorOffset - written.typed.length,
          documentCursorOffset + written.rest.length,
        ),
      );
    } else if (isCursorAfterNodeText(dialogueCharacterNode) && !isAfterCueMark) {
      addCharacterCompletions(
        completions,
        scripts,
        document.uri,
        dialogueCharacterNode,
      );
    }
    return buildCompletions();
  }

  if (leftStack[0]?.name === "WriteMark") {
    if (isCursorAfterNodeText(leftStack[0])) {
      addElementReferenceCompletions(completions, program, ["text"], " ");
    }
    return buildCompletions();
  }
  if (
    (isWhitespaceNode(leftStack[0]?.name) && prevNode?.name === "WriteMark") ||
    (isSpaceInHead &&
      leftStack.some((n) => n?.name === "BlockWrite_begin")) ||
    leftStack.some((n) => n?.name === "WriteTarget")
  ) {
    const writeTargetNode = getDescendentInsideParent(
      "WriteTarget",
      "BlockWrite_begin",
      leftStack,
    );
    if (isCursorAfterNodeText(writeTargetNode)) {
      addElementReferenceCompletions(completions, program, ["text"]);
    }
    return buildCompletions();
  }

  const unclosedOpener = unclosedOpenerBefore(
    tree,
    document.offsetAt({ line: position.line, character: 0 }),
    documentCursorOffset,
    read,
  );
  if (unclosedOpener === "[[") {
    addBracketControlCompletions(completions);
    addStructReferenceCompletions(
      completions,
      program,
      IMAGE_COMMAND_NAME_TYPES,
      isPrefilteredName,
    );
    return buildCompletions();
  }
  if (unclosedOpener === "((") {
    addKeywordCompletions(completions, "control", AUDIO_CONTROL_KEYWORDS);
    addStructReferenceCompletions(completions, program, AUDIO_TYPES);
    return buildCompletions();
  }

  const textDirectiveCompletions = getTextDirectiveCompletions(
    document,
    tree,
    position,
    program,
  );
  if (textDirectiveCompletions) {
    return textDirectiveCompletions;
  }

  const typedDefine = leftStack.find((n) => n.name === "LuauDefine");
  const types =
    typedDefine && !isInDefineMethod(leftStack)
      ? definitionTypeCompletions(document, tree, typedDefine.node, documentCursorOffset, program?.typeNames)
      : undefined;
  if (types) {
    for (const item of types) completions.set(item.label, item);
    return buildCompletions();
  }

  if (leftStack.some((n) => n.type.name === "ImageCommand")) {
    const showsPicture = (control: string) =>
      control === "" || control === "show" || control === "animate";
    const imageControl = () =>
      getNodeText(
        getDescendentInsideParent(
          "AssetCommandControl",
          "ImageCommand",
          leftStack,
        ),
      );
    const takesUsing = (control: string) => {
      if (control === "" || control === "show" || control === "hide" || LOAD_CONTROL_KEYWORDS.includes(control)) return true;
      if (isLayoutVerb(control)) return control !== LayoutVerb.clear;
      const command = leftStack.find((n) => n.type.name === "ImageCommand");
      return (
        control === "animate" &&
        !!command &&
        readDirective("image", read(command.from + 2, documentCursorOffset)).names.length > 0
      );
    };
    const typedBefore = (offset: number) => {
      const command = leftStack.find((n) => n.type.name === "ImageCommand");
      const typed = command && offset >= command.from + 2 ? read(command.from + 2, offset) : "";
      return pastDirectiveWords(typed, "image") ? "" : typed;
    };
    const takesTiming = (control: string) => control !== LayoutVerb.clear && !LOAD_CONTROL_KEYWORDS.includes(control);
    const takesClause = (control: string, clause: string) => {
      if (clause === "at") return false;
      if (clause === "using") return takesUsing(control);
      if (clause === "morph") return showsPicture(control);
      return !DIRECTIVE_TIMING_WORDS.includes(clause) || takesTiming(control);
    };
    const repeatsWith = (control: string) =>
      isLayoutVerb(control) &&
      playsWith(control) &&
      withOwning(clauseKeywordsWritten("ImageCommand"), documentCursorOffset) >= 0;
    const takesPathStep = () => {
      const outer = openPathBefore(typedBefore(documentCursorOffset).replace(/[^ \t]*$/, ""));
      const command = leftStack.find((n) => n.type.name === "ImageCommand");
      const stepFollows = command && /^\S*\s+to\b/.test(read(documentCursorOffset, command.to));
      return outer !== undefined && !stepFollows && holdsLayouts(program, outer);
    };
    const addImageClauseCompletions = (control: string) => {
      if (takesPathStep()) {
        addClauseCompletions(completions, "image", control, ["to"]);
      }
      const imageClauses = [
        ...IMAGE_CLAUSE_KEYWORDS.filter((k) => takesClause(control, k)),
        ...(control === "animate" ? ["to"] : showsPicture(control) ? ["at"] : []),
      ];
      const clauses = MOVIE_CONTROL_KEYWORDS.includes(control)
        ? CUTSCENE_CLAUSE_KEYWORDS
        : control === "animate"
          ? ["with", ...imageClauses.filter((k) => k !== "with")]
          : !playsWith(control)
            ? imageClauses.filter((k) => k !== "with")
            : imageClauses;
      addClauseCompletions(
        completions,
        "image",
        control,
        [
          ...clauses,
          ...(showsPicture(control) ? MOVIE_CLAUSE_KEYWORDS : repeatsWith(control) ? WITH_REPEAT_KEYWORDS : []),
        ],
        writtenClauses(
          "ImageCommand",
          DIRECTIVE_KINDS_WITH_SEVERAL_WITHS.includes(directiveKind("image", control)),
        ),
      );
    };
    const beforeImageNode = leftStack.find(
      (n) => n.type.name === "ImageBeginMark",
    );
    if (beforeImageNode) {
      if (isCursorAfterNodeText(beforeImageNode)) {
        addBracketControlCompletions(completions);
        addStructReferenceCompletions(
          completions,
          program,
          IMAGE_COMMAND_NAME_TYPES,
          isPrefilteredName,
        );
      }
      return buildCompletions();
    }
    if (
      prevNode.name === "ImageBeginMark" &&
      leftStack[0]?.name === "AssetCommandFileName"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        addBracketControlCompletions(completions);
        addStructReferenceCompletions(
          completions,
          program,
          IMAGE_COMMAND_NAME_TYPES,
          isPrefilteredName,
        );
      }
      return buildCompletions();
    }
    if (leftStack[0]?.name === "AssetCommandControl") {
      if (isCursorAfterNodeText(leftStack[0])) {
        addBracketControlCompletions(completions);
      }
      return buildCompletions();
    }
    if (
      (isWhitespaceNode(leftStack[0]?.name) &&
        prevNode.name === "AssetCommandControl") ||
      leftStack[0]?.name === "AssetCommandTarget"
    ) {
      const controlNode = getDescendentInsideParent(
        "AssetCommandControl",
        "ImageCommand",
        leftStack,
      );
      const control = getNodeText(controlNode);
      if (isCursorAfterNodeText(leftStack[0])) {
        if (MOVIE_CONTROL_KEYWORDS.includes(control)) {
          addStructReferenceCompletions(completions, program, VIDEO_TYPES);
          return buildCompletions();
        }
        if (isLayoutVerb(control)) {
          for (const name of layoutDirectiveTargetNames(program)) {
            if (control === LayoutVerb.clear || !opensByPath(program, name)) {
              addLayoutCompletion(completions, name);
            }
          }
          return buildCompletions();
        }
        addElementReferenceCompletions(
          completions,
          program,
          control === "animate" ? ["animation", "image"] : ["image"],
        );
        if (control === "hide" || control === "animate") {
          for (const name of picturedCharacters(finishedProgramView(program))) {
            if (!completions.has(name)) {
              completions.set(name, {
                label: name,
                labelDetails: { description: "character" },
                kind: CompletionItemKind.Constant,
              });
            }
          }
        }
      }
      return buildCompletions();
    }
    if (
      (isWhitespaceNode(leftStack[0]?.name) &&
        (prevNode.name === "AssetCommandTarget" ||
          prevNode.name === "AssetCommandFileName" ||
          prevNode.name === "AssetCommandAddOperator")) ||
      leftStack[0]?.name === "AssetCommandAddOperator"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        const control = imageControl();
        addImageClauseCompletions(control);
        if (control !== "hide" && !MOVIE_CONTROL_KEYWORDS.includes(control) && !isLayoutVerb(control)) {
          addStructReferenceCompletions(
            completions,
            program,
            IMAGE_COMMAND_NAME_TYPES,
            isPrefilteredName,
          );
        }
      }
      return buildCompletions();
    }
    if (
      leftStack[0]?.name === "AssetCommandName" ||
      leftStack[0]?.name === "AssetCommandFileName"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        const control = imageControl();
        if (MOVIE_CONTROL_KEYWORDS.includes(control)) {
          addImageClauseCompletions(control);
          return buildCompletions();
        }
        if (isLayoutVerb(control)) {
          addImageClauseCompletions(control);
          return buildCompletions();
        }
        if (isNameAfterName(leftStack[0]?.node) || LOAD_CONTROL_KEYWORDS.includes(control)) {
          addImageClauseCompletions(control);
        }
        addStructReferenceCompletions(
          completions,
          program,
          IMAGE_COMMAND_NAME_TYPES,
          isPrefilteredName,
        );
      }
      return buildCompletions();
    }
    if (
      leftStack[0]?.name === "AssetCommandFilterOperator" ||
      leftStack[0]?.name === "AssetCommandFilterName"
    ) {
      return buildCompletions();
    }
    const outer = openPathStepAt(typedBefore(documentCursorOffset));
    if (outer !== undefined) {
      return pathStepCompletions(program, outer);
    }
    const imageValue = clauseValueAt(
      leftStack.find((n) => n.type.name === "ImageCommand"),
      "image",
      documentCursorOffset,
      read,
    );
    if (imageValue) {
      const { keyword, reading } = imageValue;
      if (keyword === "morph" && reading.kind === "image") {
        addMorphPickCompletions(completions, program, reading.names.map((name) => name.text));
      } else if (keyword === "with") {
        const control = reading.control?.text ?? "";
        if (playsWith(control)) {
          addStructReferenceCompletions(completions, program, ["animation"]);
        }
      } else if (keyword === "using") {
        addStructReferenceCompletions(completions, program, ["transition"]);
      } else if (keyword === "ease") {
        addStructReferenceCompletions(completions, program, ["ease"]);
      } else if ((keyword === "at" || keyword === "to") && reading.kind === "image") {
        addStructReferenceCompletions(completions, program, ["framing"]);
      }
      return buildCompletions();
    }
    if (
      (isWhitespaceNode(leftStack[0]?.name) &&
        prevNode?.name === "AssetCommandClauseKeyword" &&
        (prevText === "with" ||
          prevText === "using" ||
          prevText === "ease" ||
          prevText === "morph" ||
          prevText === "at" ||
          prevText === "to")) ||
      (leftStack[0]?.name === "NameValue" && !!keywordOfValue(leftStack[0].node))
    ) {
      return buildCompletions();
    }
    if (isClauseStart(leftStack[0]?.node)) {
      if (isCursorAfterNodeText(leftStack[0])) {
        addImageClauseCompletions(imageControl());
      }
      return buildCompletions();
    }
    if (
      isWhitespaceNode(leftStack[0]?.name) &&
      nextNode?.name !== "AssetCommandAddOperator" &&
      nextNode?.name !== "AssetCommandFileName" &&
      prevNode?.name !== "ImageBeginMark" &&
      prevNode?.name !== "ImageEndMark"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        const prevClauseTakesArgument =
          prevNode?.name === "AssetCommandClauseKeyword" &&
          VALUE_CLAUSE_KEYWORDS.includes(prevText);
        if (!prevClauseTakesArgument) {
          addImageClauseCompletions(imageControl());
        }
      }
      return buildCompletions();
    }
  }

  if (leftStack.some((n) => n.type.name === "AudioCommand")) {
    const addAudioClauseCompletions = () =>
      addClauseCompletions(completions, "audio", "", AUDIO_CLAUSE_KEYWORDS, writtenClauses("AudioCommand"));
    const beforeAudioNode = leftStack.find(
      (n) => n.type.name === "AudioBeginMark",
    );
    if (beforeAudioNode) {
      if (isCursorAfterNodeText(beforeAudioNode)) {
        addKeywordCompletions(completions, "control", AUDIO_CONTROL_KEYWORDS);
        addStructReferenceCompletions(completions, program, AUDIO_TYPES);
      }
      return buildCompletions();
    }
    if (
      prevNode.name === "AudioBeginMark" &&
      leftStack[0]?.name === "AssetCommandFileName"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        addKeywordCompletions(completions, "control", AUDIO_CONTROL_KEYWORDS);
        addStructReferenceCompletions(completions, program, AUDIO_TYPES);
      }
      return buildCompletions();
    }
    if (leftStack[0]?.name === "AssetCommandControl") {
      if (isCursorAfterNodeText(leftStack[0])) {
        addKeywordCompletions(completions, "control", AUDIO_CONTROL_KEYWORDS);
      }
      return buildCompletions();
    }
    if (
      (isWhitespaceNode(leftStack[0]?.name) &&
        prevNode.name === "AssetCommandControl") ||
      leftStack[0]?.name === "AssetCommandTarget"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        addStructReferenceCompletions(completions, program, ["channel"]);
      }
      return buildCompletions();
    }
    if (
      (isWhitespaceNode(leftStack[0]?.name) &&
        (prevNode.name === "AssetCommandTarget" ||
          prevNode.name === "AssetCommandFileName" ||
          prevNode.name === "AssetCommandAddOperator")) ||
      leftStack[0]?.name === "AssetCommandAddOperator"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        const controlNode = getDescendentInsideParent(
          "AssetCommandControl",
          "AudioCommand",
          leftStack,
        );
        const control = getNodeText(controlNode);
        addAudioClauseCompletions();
        if (control !== "stop") {
          addStructReferenceCompletions(completions, program, AUDIO_TYPES);
        }
      }
      return buildCompletions();
    }
    if (
      leftStack[0]?.name === "AssetCommandName" ||
      leftStack[0]?.name === "AssetCommandFileName"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        if (isNameAfterName(leftStack[0]?.node)) {
          addAudioClauseCompletions();
        }
        addStructReferenceCompletions(completions, program, AUDIO_TYPES);
      }
      return buildCompletions();
    }
    if (
      leftStack[0]?.name === "AssetCommandFilterOperator" ||
      leftStack[0]?.name === "AssetCommandFilterName"
    ) {
      return buildCompletions();
    }
    if (isClauseStart(leftStack[0]?.node)) {
      if (isCursorAfterNodeText(leftStack[0])) {
        addAudioClauseCompletions();
      }
      return buildCompletions();
    }
    const audioValue = clauseValueAt(
      leftStack.find((n) => n.type.name === "AudioCommand"),
      "audio",
      documentCursorOffset,
      read,
    );
    if (audioValue) {
      if (audioValue.keyword === "with") {
        addStructReferenceCompletions(completions, program, ["modulation"]);
      }
      return buildCompletions();
    }
    if (
      (isWhitespaceNode(leftStack[0]?.name) &&
        prevNode?.name === "AssetCommandClauseKeyword" &&
        prevText === "with") ||
      (leftStack[0]?.name === "NameValue" && !!keywordOfValue(leftStack[0].node))
    ) {
      return buildCompletions();
    }
    if (isClauseStart(leftStack[0]?.node)) {
      if (isCursorAfterNodeText(leftStack[0])) {
        addAudioClauseCompletions();
      }
      return buildCompletions();
    }
    if (
      isWhitespaceNode(leftStack[0]?.name) &&
      nextNode?.name !== "AssetCommandAddOperator" &&
      nextNode?.name !== "AssetCommandFileName" &&
      prevNode?.name !== "AudioBeginMark" &&
      prevNode?.name !== "AudioEndMark"
    ) {
      if (isCursorAfterNodeText(leftStack[0])) {
        const prevClauseTakesArgument =
          prevNode?.name === "AssetCommandClauseKeyword" &&
          VALUE_CLAUSE_KEYWORDS.includes(prevText);
        if (!prevClauseTakesArgument) {
          addAudioClauseCompletions();
        }
        return buildCompletions();
      }
    }
  }

  const addNames = (valueText: string, valueCursorOffset: number) => {
    const scopes = getDeclarationScopes(scripts, cursor);
    const scopePath = getParentSectionPath(leftStack, read).join(".");
    addMutableAccessPathCompletions(completions, scopes, valueText, valueCursorOffset, scopePath);
    addImmutableAccessPathCompletions(completions, scopes, valueText, valueCursorOffset, scopePath);
    if (leftStack.some((node) => node.name === "LuauDefine") && !isInDefineMethod(leftStack)) {
      for (const [name, item] of completions) {
        if (item.labelDetails?.description === "define" && !Object.hasOwn(program?.context ?? {}, name)) completions.delete(name);
      }
    }
    addDivertPathCompletions(completions, scopes, valueText, valueCursorOffset, scopePath);
  };

  const addLibraryGlobals = (valueText: string, valueCursorOffset: number) => {
    if (!configValue && valueCursorOffset >= valueText.length && !valueText.includes(".")) {
      addMissing(standardLibraryGlobals());
    }
  };

  const isDeclared = (name: string) => {
    const declared = new Map<string, CompletionItem>();
    const scopes = getDeclarationScopes(scripts, cursor, name);
    const scopePath = getParentSectionPath(leftStack, read).join(".");
    addMutableAccessPathCompletions(declared, scopes, "", 0, scopePath);
    addImmutableAccessPathCompletions(declared, scopes, "", 0, scopePath);
    return declared.has(name);
  };

  const lineStartOffset = document.offsetAt({ line: position.line, character: 0 });
  const members = getMemberCompletions(document, tree, scripts, program, documentCursorOffset);
  const luauPosition = members
    ? undefined
    : luauPositionAt(tree, documentCursorOffset, lineStartOffset, read, isLuauFile(document.uri));
  const newValue = members ? null : newPropertyValueAtCursor(document, tree, scripts, program, config, documentCursorOffset);
  if (newValue) {
    const { value, keywords } = newValue;
    for (const item of keywords) completions.set(item.label, item);
    addPropertyValues(newValue);
    addMissing(newProperties?.names ?? []);
    if (value.quote && completions.size > 0) return buildCompletions();
    if (!value.quote && !luauPosition) {
      const typed = read(value.typedFrom, documentCursorOffset);
      addNames(typed, typed.length);
      addLibraryGlobals(typed, typed.length);
      return buildCompletions();
    }
  } else if (newProperties) {
    addMissing(newProperties.names);
    return buildCompletions();
  }
  if (luauPosition) {
    const { typed } = luauPosition;
    const { names, keywords } = (isAfterSpace(context) && luauPosition.continuing) || luauPosition;
    if (names) {
      addNames(typed, typed.length);
    }
    for (const keyword of keywords) {
      addKeywordCompletions(completions, LUAU_KEYWORD_DESCRIPTIONS[keyword] ?? "flow", [keyword]);
    }
    if (names) {
      addLibraryGlobals(typed, typed.length);
    }
    return buildCompletions();
  }

  const headerDefine = leftStack.find((n) => n.name === "LuauDefine");
  const headerKind = headerDefine ? defineWrittenKindNode(headerDefine.node) : null;
  if (
    headerDefine &&
    ((isWhitespaceNode(leftStack[0]?.name) && prevNode.name === "LuauDefineKeyword") ||
      (leftStack[0]?.name === "LuauDefineName" && !headerKind && isCursorAfterNodeText(leftStack[0])))
  ) {
    addDefineKindCompletions(completions, program);
    return buildCompletions();
  }
  if (
    headerDefine &&
    (leftStack[0]?.name === "LuauDefineName" ||
      leftStack.some((n) => n.name === "LuauDefineKindPrefix") ||
      (getNodeText(leftStack[0]) === "." && prevNode.name === "LuauDefineName"))
  ) {
    const afterKindDot = getNodeText(leftStack[0]) === "." && prevNode.name === "LuauDefineName";
    const atName = !afterKindDot && leftStack[0]?.name === "LuauDefineName";
    const kindText = headerKind ? getNodeText(headerKind) : afterKindDot ? getNodeText(prevNode) : "";
    const trimmedKind = kindText.trim();
    if ((afterKindDot || atName) && (trimmedKind === "style" || trimmedKind === "typewriter")) {
      const typed = atName ? read(leftStack[0]!.from, documentCursorOffset) : "";
      const ownName = atName ? getNodeText(leftStack[0]).trim() : "";
      const range = document.range(documentCursorOffset - typed.length, documentCursorOffset);
      const names = trimmedKind === "style" ? [...styledNames(program)].sort() : definedNamesOfKind(program, trimmedKind);
      for (const name of names) {
        if (name === ownName || !name.startsWith(typed) || completions.has(name)) continue;
        completions.set(name, {
          label: name,
          textEdit: { range, newText: name },
          labelDetails: { description: trimmedKind },
          kind: CompletionItemKind.TypeParameter,
        });
      }
    }
    return buildCompletions();
  }

  if (
    (isWhitespaceNode(leftStack[0]?.name) &&
      prevNode.name === "LuauAsKeyword") ||
    leftStack.some((n) => n.name === "LuauDefineParentName")
  ) {
    const parentNode = leftStack.find(
      (n) => n.type.name === "LuauDefineParentName",
    );
    const keepsParent = headerDefine && amendKeywordNode(headerDefine.node) !== null;
    if (!keepsParent && isCursorAfterNodeText(parentNode)) {
      const type = parentNode ? getNodeText(parentNode) : "";
      const structural = headerDefine ? null : getDefineContext(leftStack, read);
      if (headerKind) {
        const header = headerDefine ? defineHeader(headerDefine.node) : null;
        const ownName = header ? getDescendent("LuauDefineName", header) : null;
        const excluded = ownName ? [type, getNodeText(ownName).trim()] : [type];
        addDefineParentCompletions(completions, program, getNodeText(headerKind).trim(), excluded);
      } else if (structural) {
        addDefineParentCompletions(completions, program, structural.type, [type, structural.name]);
      } else {
        addStructTypeNameCompletions(completions, program, type);
      }
    }
    return buildCompletions();
  }

  const headerWord = wordAfterDeclarationName(leftStack, prevNode, documentCursorOffset, read);
  if (headerWord) {
    const restOfLine = document.getLineText(position.line).slice(position.character);
    if (headerWord.takesParent && "as".startsWith(headerWord.typed) && !PARENT_CLAUSE_AHEAD.test(textBeforeComment(restOfLine))) {
      completions.set("as", {
        label: "as",
        insertText: "as ",
        labelDetails: { description: "parent" },
        kind: CompletionItemKind.Keyword,
        command: Command.create("suggest", "editor.action.triggerSuggest"),
      });
    }
    return buildCompletions();
  }

  const braceDefine = getDefineContext(leftStack, read);
  const braceBlock = braceDefine
    ? braceBlockPathAt(tree, documentCursorOffset, read)
    : null;
  if (braceDefine && !isInDefineMethod(leftStack) && leftStack.some((node) => !isTopLevelNode(node) && node.name.endsWith("_content"))) {
    const lineText = document.getLineText(position.line);
    const configDefine = !!defineNode && !plainDefine;
    const bodyCursor = configDefine ? configCursor() : null;
    const settingCursor = configSettingCursorAt(tree, documentCursorOffset, read);
    const entryCursor = bodyCursor ?? plainCursor();
    const typedKey = entryCursor && defineNode ? typedKeyAt(entryCursor, defineNode, documentCursorOffset, read) : null;
    fieldStart =
      typedKey && defineNode ? defineFieldStartAt(tree, { define: defineNode, from: typedKey.from, to: typedKey.to }, read, document.uri) : null;
    const entryBefore =
      (fieldStart && typedKey?.typed) ??
      entryCursor?.entryText ??
      braceEntryAt(tree, documentCursorOffset, document.offsetAt({ line: position.line, character: 0 }), read);
    const keying = entryCursor
      ? fieldStart !== null
      : !entryInsideValue(entryBefore) && !insideElementValue(tree, documentCursorOffset);
    const parenKey = leftStack.some((node) => node.name === "LuauDefine")
      ? /^(\s*)\((?![^()]*\))/.exec(entryBefore)
      : null;
    const keyBefore = parenKey
      ? parenKey[1] + entryBefore.slice(parenKey[0].length)
      : entryBefore;
    const typedState = /@[\w-]*$/.exec(keyBefore);
    if (
      keying &&
      bodyCursor &&
      braceDefine.type === "style" &&
      typedState &&
      /^\s*@[\w-]*$/.test(keyBefore)
    ) {
      const after = lineText.slice(position.character);
      const nameRest = /^[\w-]*/.exec(after)![0].length;
      const parenClosed = !!parenKey && after.startsWith(")", nameRest);
      const withBlock = (key: string, block = " { $0 }") =>
        parenKey ? (parenClosed ? key : `${key})${block}`) : `(${key})${block}`;
      const range = document.range(
        documentCursorOffset - typedState[0].length,
        documentCursorOffset + nameRest,
      );
      for (const presence of PRESENCE_STATES) {
        completions.set(`@${presence}`, {
          label: `@${presence}`,
          filterText: `@${presence}`,
          textEdit: { range, newText: withBlock(`@${presence}`) },
          insertTextFormat: InsertTextFormat.Snippet,
          labelDetails: { description: "appearing and leaving" },
          kind: CompletionItemKind.Keyword,
          documentation: {
            kind: MarkupKind.Markdown,
            value: presenceBlockDocumentation(presence),
          },
        });
      }
      completions.set("@showing(…)", {
        label: "@showing(…)",
        filterText: "@showing",
        textEdit: { range, newText: withBlock("@showing($0)", " {  }") },
        insertTextFormat: InsertTextFormat.Snippet,
        labelDetails: { description: "while on screen" },
        kind: CompletionItemKind.Keyword,
        documentation: { kind: MarkupKind.Markdown, value: SHOWING_DOCUMENTATION },
      });
      for (const [state, value] of Object.entries(STREAM_ENTRY_STATE_DOCS)) {
        completions.set(`@${state}`, {
          label: `@${state}`,
          filterText: `@${state}`,
          textEdit: { range, newText: withBlock(`@${state}`) },
          insertTextFormat: InsertTextFormat.Snippet,
          labelDetails: { description: "stream entry" },
          kind: CompletionItemKind.Keyword,
          documentation: { kind: MarkupKind.Markdown, value },
        });
      }
      return buildCompletions();
    }
    const combinator = typedCombinator(keyBefore);
    if (keying && bodyCursor && braceDefine.type === "style" && combinator && fieldStart?.form !== "table") {
      const after = lineText.slice(position.character).trimEnd();
      const combinatorRest = /^>*/.exec(after)![0].length;
      const range = document.range(
        documentCursorOffset - combinator.length,
        documentCursorOffset + combinatorRest,
      );
      for (const item of selectorCombinatorCompletions(after.slice(combinatorRest), !!parenKey, range)) {
        completions.set(item.label, item);
      }
      return buildCompletions();
    }
    const typedSelector = SELECTOR_ATTRIBUTE_BEFORE.exec(keyBefore);
    if (
      bodyCursor &&
      parenKey &&
      braceDefine.type === "style" &&
      typedSelector &&
      !insideElementValue(tree, documentCursorOffset)
    ) {
      const typedLength = typedSelector[0].trimStart().length;
      const after = lineText
        .slice(position.character)
        .replace(/[\r\n]+$/, "");
      const nameRest = /^[\p{L}\p{N}_-]*/u.exec(after)![0];
      const written = /^\s*[~|^$*]?=/.test(after.slice(nameRest.length)) ? "value" : "text";
      addSelectorAttributeCompletions(
        completions,
        typedSelector,
        document.range(
          documentCursorOffset - typedLength,
          documentCursorOffset + (written === "value" ? nameRest.length : 0),
        ),
        scripts,
        program,
        written,
      );
      return buildCompletions();
    }
    if (
      keying &&
      SPARKLE_BODY_TYPES.has(braceDefine.type) &&
      /^\s*(?:[A-Za-z_][\w-]*)?$/.test(entryBefore)
    ) {
      const edited = leftStack.find((node) => STRUCTURAL_DEFINE_TYPE[node.name]);
      addSparkleBodyCompletions(
        completions,
        program,
        braceDefine.type,
        braceDefine.name,
        edited ? elementNamesBesideCursor(edited.node, documentCursorOffset, read) : [],
        templatedOwnerOf(braceBlock, read),
        holdsFill(tree, documentCursorOffset, braceBlock, program, read),
      );
      return buildCompletions();
    }
    if (keying && bodyCursor && /^\s*\(?[A-Za-z]*$/.test(entryBefore)) {
      if (fieldStart?.path.at(-1) === "keyframes") {
        const typed = /[A-Za-z]*$/.exec(entryBefore)![0];
        const opened = entryBefore.slice(0, entryBefore.length - typed.length).endsWith("(");
        const after = textAfterCursor(bodyCursor, documentCursorOffset, read);
        const positionRest = KEYFRAME_POSITION_REST.exec(after)![0].length;
        const closed = after.startsWith(")", positionRest);
        const table = fieldStart.form === "table";
        const range = table
          ? document.range(
              documentCursorOffset - typed.length - (opened ? 1 : 0),
              documentCursorOffset + positionRest + (opened && closed ? 1 : 0),
            )
          : document.range(documentCursorOffset - typed.length, documentCursorOffset + positionRest);
        for (const keyword of KEYFRAME_POSITION_KEYWORDS) {
          completions.set(keyword, {
            label: keyword,
            filterText: keyword,
            textEdit: {
              range,
              newText: table ? `${keyword} = { $0 }` : !opened ? `(${keyword}) { $0 }` : closed ? keyword : `${keyword}) { $0 }`,
            },
            insertTextFormat: InsertTextFormat.Snippet,
            labelDetails: { description: "keyframe position" },
            kind: CompletionItemKind.Constant,
          });
        }
        return buildCompletions();
      }
    }
    if (keying && isNamingNewProperty(propLineBefore)) {
      return buildCompletions();
    }
    const openMark = keying ? typedOpenMark(entryBefore) : undefined;
    if (openMark) {
      const inTable = fieldStart
        ? fieldStart.form === "table"
        : insideDefineTable(tree, documentCursorOffset) || stringPartAt(tree, documentCursorOffset);
      if (inTable) {
        return buildCompletions();
      }
      const path = fieldStart?.path ?? defineBlockPathAt(tree, documentCursorOffset, read);
      const range = document.range(documentCursorOffset - openMark.length, documentCursorOffset);
      for (const item of openMarkCompletions(program, config, braceDefine, path, range)) {
        completions.set(item.label, item);
      }
      return buildCompletions();
    }
    if (
      keying &&
      (!fieldStart || fieldStart.separated) &&
      (!configDefine || bodyCursor) &&
      (/^\s*[A-Za-z_][\w-]*$/.test(entryBefore) || (fieldStart && /^\s*$/.test(entryBefore))) &&
      (fieldStart || !stringPartAt(tree, documentCursorOffset))
    ) {
      if (!fieldStart && insideDefineTable(tree, documentCursorOffset)) {
        return buildCompletions();
      }
      const blockPath = fieldStart?.path ?? defineBlockPathAt(tree, documentCursorOffset, read);
      addStructPropertyNameCompletions(
        completions,
        program,
        config,
        "",
        braceDefine.type,
        braceDefine.name,
        blockPath.length ? "." + blockPath.join(".") : "",
        " = ",
        true,
        lineText,
        position,
        [],
      );
      addDeclaredPropertyCompletions(
        completions,
        program,
        config,
        braceDefine,
        blockPath,
        lineText,
        position,
        fieldStart?.form !== "table",
      );
      if (settingCursor) {
        addConfigSettingCompletions(completions, config, { ...settingCursor, path: blockPath }, documentCursorOffset, read);
      }
      if (braceDefine.amends) {
        for (const key of writtenKeysAt(tree, documentCursorOffset, blockPath, read)) completions.delete(key);
      }
      const image = bodyCursor && braceDefine.type === "style" ? completions.get("image") : undefined;
      if (image) {
        completions.set("image", { ...image, documentation: DEFINE_STYLE_IMAGE_COMPLETION_DOCUMENTATION });
      }
      const imageSlice = bodyCursor && braceDefine.type === "style" ? completions.get("image_slice") : undefined;
      if (imageSlice) {
        completions.set("image_slice", { ...imageSlice, documentation: DEFINE_STYLE_IMAGE_SLICE_COMPLETION_DOCUMENTATION });
      }
      const typedEntry = plainDefine && fieldStart ? listEntryAt(documentCursorOffset, read) : null;
      const listed = typedEntry ? listedPlacesIn(program, config, definitionPlacesAt(program, config, braceDefine, blockPath)) : [];
      if (typedEntry && listed.length > 0) {
        const typed = read(typedEntry.from, documentCursorOffset);
        const names = [...completions.values()];
        completions.clear();
        addPlainFieldValues(listed, typedEntry, braceDefine);
        addMissing(names);
        addNames(typed, typed.length);
        addLibraryGlobals(typed, typed.length);
        return buildCompletions();
      }
      const mayListItem = plainDefine && braceDefine.type !== "config" && fieldStart?.form === "table";
      if (!mayListItem || completions.size > 0) return buildCompletions();
    }
    const plainValue = bodyCursor ? null : entryCursor?.value;
    if (entryCursor && plainValue?.key && !plainValuePart) {
      const typed = read(plainValue.typedFrom, documentCursorOffset);
      if (plainValue.quote || BARE_VALUE_WORD.test(typed)) {
        const around = definitionPlacesAt(program, config, braceDefine, entryCursor.path);
        const places = plainValue.isItem ? listedPlacesIn(program, config, around) : around;
        if (plainValue.quote) {
          addFieldValues(places, plainValue);
        } else {
          addPlainFieldValues(places, plainValue, braceDefine);
          addNames(typed, typed.length);
          addLibraryGlobals(typed, typed.length);
        }
        return buildCompletions();
      }
    }
    const valueTyping = bodyCursor?.value && !insideElementValue(tree, documentCursorOffset) ? bodyCursor.value : null;
    const valuePart = valueTyping ? configValuePart : undefined;
    if (bodyCursor && valueTyping?.key && valuePart === "text") {
      return buildCompletions();
    }
    if (bodyCursor && valueTyping?.key) {
      const { key, quote, typedFrom } = valueTyping;
      const typed = read(typedFrom, documentCursorOffset);
      if (
        valuePart !== "text" &&
        !quote &&
        DEFINE_VALUE_ASSET_TYPES.has(DEFINE_VALUE_REFERENCE.exec(typed)?.[1] ?? "") &&
        read(documentCursorOffset, Math.max(documentCursorOffset, valueTyping.to)).trim() === ""
      ) {
        addStructAccessPathCompletions(completions, program, typed, typed.length);
        return buildCompletions();
      }
      if (!valuePart) addFieldValues(definitionPlacesAt(program, config, braceDefine, bodyCursor.path), valueTyping);
      if (!quote) {
        addDefineVariableCompletions(completions, scripts, document, tree, documentCursorOffset, braceDefine.type, key, valueTyping);
        for (const { type, name, path } of definitionPlacesAt(program, config, braceDefine, bodyCursor.path)) {
          addDefineNumberCompletions(
            completions,
            program,
            config,
            document,
            tree,
            documentCursorOffset,
            type,
            name,
            [...path, key],
            valueTyping,
            !!defineNode && !!configKindOf(defineNode, read),
          );
        }
      }
      return buildCompletions();
    }
  }

  const structKeyNode = leftStack.find(
    (n) =>
      n.type.name === "BuiltinComponentName" ||
      n.type.name === "CustomComponentName" ||
      n.type.name === "SelectorPropertyNamePart",
  );
  if (
    structKeyNode &&
    document.positionAt(structKeyNode.from).line === position.line
  ) {
    if (isCursorAfterNodeText(structKeyNode) && !leftStack.some((node) => node.name === "LuauDefineParenKeyText")) {
      const defineContext = getDefineContext(leftStack, read);
      if (defineContext) {
        const lineText = document.getLineText(position.line);
        addStructPropertyNameCompletions(
          completions,
          program,
          config,
          "",
          defineContext.type,
          defineContext.name,
          "",
          " = ",
          true,
          lineText,
          position,
          [],
        );
      }
    }
    return buildCompletions();
  }

  const divertMark = isWhitespaceNode(leftStack[0]?.name) ? prevNode.name : leftStack[0]?.name;
  const inLuauDivert = divertMark === "LuauEmptyDivertMark";
  const valueNode = inLuauDivert
    ? undefined
    : leftStack.find((n) => VALUE_RULES.some((rule) => isExplicitRuleName(n.type.name, rule)));
  const accessPathNode = isExplicitRuleName(valueNode?.type.name, "LuauAccessPath") ? valueNode : undefined;
  const inDefineAssetReference =
    DEFINE_VALUE_ASSET_TYPES.has(getNodeText(accessPathNode).split(".")[0] ?? "") && !!getDefineContext(leftStack, read);
  if (members) {
    if (members.globalPath && readsAssetKind(members) && getDefineContext(leftStack, read)) {
      addAssetMembers(completions, program, members);
    } else {
      for (const member of members.items) completions.set(member.label, member);
    }
    if (!configValue && members.library.length > 0 && !isDeclared(members.globalName!)) addMissing(members.library);
    if (members.globalPath) {
      const path = `${members.globalPath}.`;
      const scopePath = getParentSectionPath(leftStack, read).join(".");
      addDivertPathCompletions(completions, getDeclarationScopes(scripts, cursor), path, path.length, scopePath);
    }
    return buildCompletions();
  }
  if (accessPathNode && stringPartAt(tree, documentCursorOffset) !== "text") {
    const valueText = getNodeText(accessPathNode);
    const valueCursorOffset = getCursorOffset(accessPathNode);
    if (inDefineAssetReference) {
      addStructAccessPathCompletions(
        completions,
        program,
        valueText,
        valueCursorOffset,
      );
    }
    addNames(valueText, valueCursorOffset);
    addLibraryGlobals(valueText, valueCursorOffset);
    return buildCompletions();
  }

  const divertPathNode = leftStack.find((n) => isExplicitRuleName(n.type.name, "DivertPath"));
  if ((inLuauDivert || divertMark === "DivertMark" || divertPathNode) && isShownInChoiceText(leftStack, read)) {
    return buildCompletions();
  }
  if (
    !isWhitespaceNode(leftStack[0]?.name) &&
    (inLuauDivert ||
      (divertMark === "DivertMark" &&
        !getNodeText(
          getDescendentInsideParent("Divert_content", "Divert", leftStack),
        )))
  ) {
    if (isCursorAfterNodeText(leftStack[0])) {
      const scopes = getDeclarationScopes(scripts, cursor);
      addDivertPathKeywords(completions, leftStack, "", 0, " ");
      addDivertPathCompletions(
        completions,
        scopes,
        "",
        0,
        getParentSectionPath(leftStack, read).join("."),
        " ",
      );
    }
    return buildCompletions();
  }
  if (
    isWhitespaceNode(leftStack[0]?.name) &&
    (inLuauDivert ||
      (divertMark === "DivertMark" &&
        !getNodeText(
          getDescendentInsideParent("Divert_content", "Divert", leftStack),
        ).trim()))
  ) {
    if (isCursorAfterNodeText(leftStack[0])) {
      const scopes = getDeclarationScopes(scripts, cursor);
      addDivertPathKeywords(completions, leftStack, "", 0);
      addDivertPathCompletions(
        completions,
        scopes,
        "",
        0,
        getParentSectionPath(leftStack, read).join("."),
      );
    }
    return buildCompletions();
  }
  if (isExplicitRuleName(leftStack[0]?.name, "DivertPath")) {
    if (isCursorAfterNodeText(leftStack[0])) {
      const valueText = getNodeText(leftStack[0]);
      const valueCursorOffset = getCursorOffset(leftStack[0]);
      const scopes = getDeclarationScopes(scripts, cursor);
      addDivertPathKeywords(completions, leftStack, "", 0);
      addDivertPathCompletions(
        completions,
        scopes,
        valueText,
        valueCursorOffset,
        getParentSectionPath(leftStack, read).join("."),
      );
    }
    return buildCompletions();
  }
  if (
    divertPathNode &&
    (leftStack[0]?.name === "PunctuationAccessor" ||
      leftStack[0]?.name === "DivertPartName")
  ) {
    if (isCursorAfterNodeText(divertPathNode)) {
      const valueText = getNodeText(divertPathNode);
      const valueCursorOffset = getCursorOffset(divertPathNode);
      const scopes = getDeclarationScopes(scripts, cursor);
      addDivertPathKeywords(completions, leftStack, "", 0);
      addDivertPathCompletions(
        completions,
        scopes,
        valueText,
        valueCursorOffset,
        getParentSectionPath(leftStack, read).join("."),
      );
    }
    return buildCompletions();
  }

  const choiceStartText = leftStack.find((n) => n.name === "ChoiceStartText");
  const choiceNode = leftStack.find((n) => n.name === "Choice");
  const inChoiceCode = leftStack.some((n) =>
    CHOICE_CODE_RULES.some((rule) => isExplicitRuleName(n.name, rule)),
  );
  if (choiceNode && !inChoiceCode) {
    const trailing = leftStack[0];
    const beforeTrailing =
      trailing?.name === "ExtraWhitespace" && trailing.parent?.name === "Choice_content"
        ? trailing.prevSibling
        : null;
    const startText =
      choiceStartText ??
      (beforeTrailing?.name === "ChoiceStartText"
        ? (beforeTrailing as GrammarSyntaxNode<SparkdownNodeName>)
        : undefined);
    const labelTyped = labelTypedAtOptionStart(
      read(choiceNode.from, documentCursorOffset),
      lineAfterCursor,
    );
    const startsEmptyOption = labelTyped === "" && !startText;
    const offersLabel =
      labelTyped !== undefined &&
      !(startsEmptyOption && context?.triggerKind === CompletionTriggerKind.TriggerCharacter);
    if ((startText && !getDescendent("ChoiceCue", choiceNode.node)) || (startsEmptyOption && offersLabel)) {
      const cueStart = cueStartBeingWritten(startText);
      if (cueStart.speakerEndsCue || isCursorAfterNodeText(startText)) {
        addCueStartCompletions(startText, cueStart);
        if (!offersLabel) {
          return buildCompletions();
        }
      }
    }
    if (offersLabel) {
      addMissing([labelCompletion()]);
      return buildCompletions();
    }
    return undefined;
  }

  const rootLevelNode = statementHolding(leftStack[0]);

  if (rootLevelNode && stringPartAt(tree, documentCursorOffset) !== "text") {
    if (leftStack.some((n) => STORY_BLOCK_NODES.has(n.name)) || rootLevelNode.name === "ImplicitAction") {
      const contentNode = leftStack.find((n) => n.name === "ImplicitAction");
      const place = leftStack.find((n) => !isWhitespaceNode(n.name) && !CAPTURE_NODE.test(n.name));
      if (!contentNode && !(place && STORY_BLOCK_NODES.has(place.name))) {
        return undefined;
      }
      const typed = contentNode ? read(contentNode.from, documentCursorOffset).trimStart() : "";
      if (!NAME_AFTER.exec(read(documentCursorOffset, documentCursorOffset + 1))![0]) {
        const keywords = storyBlockKeywords(leftStack, documentCursorOffset).filter((keyword) => keyword.startsWith(typed));
        addKeywordCompletions(completions, "flow", keywords);
      }
      const text = getNodeText(contentNode).trimStart();
      const cueStart = cueStartBeingWritten(contentNode);
      if (cueStart.speakerEndsCue || isCursorAfterNodeText(contentNode)) {
        if (text === "@") {
          addElementReferenceCompletions(
            completions,
            program,
            ["text"],
            " ",
            ": ",
          );
        } else if (text === "^") {
          addSnippet(completions, "title", "^:", ": ");
        } else if (text === "$") {
          addSnippet(completions, "heading", "$:", ": ");
        } else if (text === "%") {
          addSnippet(completions, "transitional", "%:", ": ");
        } else {
          addCueStartCompletions(contentNode, cueStart);
        }

        addTriggeredKeywordCompletions(
          completions,
          "flow",
          END_KEYWORDS,
          contentNode,
          read,
        );
        addTriggeredKeywordCompletions(
          completions,
          "flow",
          RETURN_KEYWORDS,
          contentNode,
          read,
        );
        addTriggeredKeywordCompletions(
          completions,
          "declare",
          LOCAL_DECLARATION_KEYWORDS,
          contentNode,
          read,
        );
        addTriggeredKeywordCompletions(
          completions,
          "flow",
          FLOW_BLOCK_KEYWORDS,
          contentNode,
          read,
        );
        addTriggeredKeywordCompletions(
          completions,
          "beat",
          FLOW_BEAT_KEYWORDS,
          contentNode,
          read,
        );
        if (isLabelPlace) {
          addMissing([labelCompletion()]);
        }
        addTriggeredKeywordCompletions(
          completions,
          "flow",
          FLOW_MODULE_KEYWORDS,
          contentNode,
          read,
        );
        if (rootLevelNode.name === "ImplicitAction") {
          addTriggeredKeywordCompletions(
            completions,
            "module",
            MODULE_KEYWORDS,
            contentNode,
            read,
          );
          if (!flowBlockHolding(rootLevelNode.node)) {
            for (const word of DECLARATION_WORDS) {
              addTriggeredKeywordCompletions(
                completions,
                DECLARATION_WORD_DESCRIPTIONS[word] ?? "declare",
                [word],
                contentNode,
                read,
              );
            }
          }
        }
      }
      return buildCompletions();
    }
  }

  if (isLabelPlace && action) {
    addMissing([labelCompletion()]);
    return buildCompletions();
  }

  return undefined;
};

const AT_NAME = /^[_\p{L}][_\p{L}\p{N}-]*(?:@[_\p{L}\p{N}-]+)*$/u;

const typedAtName = (
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
): { from: number; nameEnd: number } | undefined => {
  const trailing = document.read(offset - 1, offset) === "@";
  const nameEnd = trailing ? offset - 1 : offset;
  const node = tree.resolveInner(nameEnd, -1);
  if (node.to !== nameEnd || node.from >= nameEnd) {
    return undefined;
  }
  const name = document.read(node.from, nameEnd);
  if (!AT_NAME.test(name) || (!trailing && !name.includes("@"))) {
    return undefined;
  }
  return { from: node.from, nameEnd };
};

export const getCompletions = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  scripts: Map<string, AnnotatedScript>,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  position: Position,
  context: CompletionContext | undefined,
): CompletionItem[] | null | undefined => {
  if (!document || !tree) {
    return completionsAt(document, tree, scripts, program, config, position, context);
  }
  const offset = document.offsetAt(position);
  if (staysClosedAt(document, tree, offset, context)) {
    return [];
  }
  const typed = typedAtName(document, tree, offset);
  if (!typed) {
    return completionsAt(document, tree, scripts, program, config, position, context);
  }
  const items = completionsAt(
    document,
    tree,
    scripts,
    program,
    config,
    document.positionAt(typed.nameEnd),
    typed.nameEnd === offset ? context : undefined,
  );
  const range = document.range(typed.from, offset);
  return items?.map((item) =>
    item.textEdit ? item : { ...item, textEdit: { range, newText: item.insertText ?? item.label } },
  );
};
