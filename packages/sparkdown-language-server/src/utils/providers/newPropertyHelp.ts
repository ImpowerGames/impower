import { type SparkdownAnnotations, type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownCompilerConfig, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import {
  type DefinedTarget,
  ITEM,
  kindSetByNew,
  newPropertyKeyAt,
  newPropertyPlaceAt,
  newPropertyValueAt,
  type NewPropertyPlace,
  type ProgramScript,
} from "@impower/sparkdown/src/compiler/validators";
import { type ConfigDefineValueAt } from "@impower/sparkdown/src/compiler/lower";
import { KIND_DEFAULTS } from "@impower/sparkdown/src/compiler/syntax";
import { type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind, type Hover, InsertTextFormat, MarkupKind, type Position } from "vscode-languageserver";
import { type AnnotatedScript } from "../annotations/getDeclarationScopes";
import { WORD_AFTER } from "./configCursor";
import { addConfigSettingsAt, configSettingText } from "./configSettingHelp";
import { customPropertyText, getCustomPropertyCompletions } from "./customPropertyHelp";
import { addDeclaredPropertyCompletions, type DefinitionPlace, definitionPlacesAt, listedPlacesIn } from "./declaredPropertyHelp";
import { LIST_ITEM } from "./defineFieldPath";
import { defineMorphItems, morphValueEntry } from "./defineMorphEntry";
import { holdsCode, listEntryValue, NAME_AFTER, NAME_BEFORE, quotedTextAt, stringPartNodeAt } from "./defineValueAt";
import { getMorphCompletions } from "./getMorphCompletions";
import { morphFieldText } from "./morphFieldText";
import { asTableEntry } from "./structPropertyCompletion";
import { addStructPropertyNameCompletions, holdsKeyframes, KEYFRAME_POSITION_KEYWORDS } from "./structPropertyNames";
import { defineStyleImageText } from "./styleImageHelp";
import { synthFieldsAt, synthFieldText } from "./synthFieldHelp";

type Scripts = ReadonlyMap<string, AnnotatedScript>;

const TEXT_BEFORE_COMMENT = /^(?:(?!--)[^\r\n])*/;

const CUSTOM_PROPERTY_BEFORE = /_[\p{L}\p{N}_]*$/u;

const SETS_PROPERTY = / (?:= |\{ \$0 \})$/;

const kindAt = (
  place: NewPropertyPlace,
  uri: string,
  scripts: Scripts,
  program: SparkProgram,
  config: SparkdownCompilerConfig | undefined,
) => {
  const written = [...scripts].flatMap(([uri, { tree, read, luauCache }]): ProgramScript[] =>
    tree ? [{ uri, tree, read, ...(luauCache ? { cache: luauCache } : {}) }] : [],
  );
  return kindSetByNew(program, config?.definitions, written, uri, place);
};

const withListItems = (path: readonly string[]): string[] => path.map((segment) => (segment === ITEM ? LIST_ITEM : segment));

const MORPH_LIST_ITEM = "-";

const morphSegment = (segment: string): string => (segment === ITEM ? MORPH_LIST_ITEM : segment);

const morphCompletions = (
  document: SparkdownDocument,
  name: string,
  { path, written }: NewPropertyPlace,
  entry: string,
  program: SparkProgram | undefined,
  position: Position,
): CompletionItem[] => {
  const trigger = written.find(({ path }) => path.join(".") === "timing.trigger")?.text;
  const states = written.flatMap(({ path, text }) => {
    const container = path.at(-2);
    return path.at(-1) === "state" && container && text ? [{ container: morphSegment(container), state: text }] : [];
  });
  return getMorphCompletions(
    (line) => document.getLineText(line),
    { startLine: position.line - 1, endLine: position.line + 1, name },
    program,
    position,
    {
      path: path.map(morphSegment),
      entry,
      states,
      keyframes: written.some(({ path }) => path[0] === "keyframes"),
      parent: name === KIND_DEFAULTS ? null : name,
      ...(trigger === undefined ? {} : { trigger }),
    },
  ) ?? [];
};

const setsProperty = ({ textEdit }: CompletionItem): boolean => textEdit !== undefined && SETS_PROPERTY.test(textEdit.newText);

const keyframePosition = (position: string): CompletionItem => ({
  label: position,
  insertText: `${position} = { $0 }`,
  insertTextFormat: InsertTextFormat.Snippet,
  labelDetails: { description: "keyframe position" },
  kind: CompletionItemKind.Constant,
});

const declaredProperties = (
  document: SparkdownDocument,
  { type, name }: DefinedTarget,
  place: NewPropertyPlace,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  position: Position,
): CompletionItem[] => {
  const { path } = place;
  if (type === "morph") {
    const entry = document.read(place.from, document.offsetAt(position));
    return morphCompletions(document, name, place, entry, program, position).filter(setsProperty).map(asTableEntry);
  }
  if (holdsKeyframes(type, path)) return KEYFRAME_POSITION_KEYWORDS.map(keyframePosition);
  const line = document.getLineText(position.line);
  const before = line.slice(0, position.character);
  const after = TEXT_BEFORE_COMMENT.exec(line.slice(position.character))![0];
  const customProperty = type === "style" ? CUSTOM_PROPERTY_BEFORE.exec(before)?.[0] : undefined;
  if (customProperty) {
    const typing = { typed: customProperty, start: document.offsetAt(position) - customProperty.length };
    return getCustomPropertyCompletions(program, typing, after, (from, to) => document.range(from, to));
  }
  const completions = new Map<string, CompletionItem>();
  const at = path.map((segment) => `.${segment}`).join("");
  addStructPropertyNameCompletions(completions, program, config, "", type, name, at, " = ", true, before + after, position, []);
  addDeclaredPropertyCompletions(completions, program, config, { type, name, amends: true }, path, before + after, position, false);
  if (type === "config") addConfigSettingsAt(completions, config, name, path, after);
  return [...completions.values()].map(asTableEntry);
};

export interface PropertyValueAt {
  places: readonly DefinitionPlace[];
  value: ConfigDefineValueAt;
}

export interface NewPropertyNames {
  names: CompletionItem[];
  listed: PropertyValueAt | null;
}

export const newPropertyCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  scripts: Scripts,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  position: Position,
): NewPropertyNames | null => {
  const place = program && newPropertyPlaceAt(tree, document.offsetAt(position), document.read(0, document.length), document.uri);
  const kind = place && kindAt(place, document.uri, scripts, program, config);
  if (!kind) return null;
  const { path, siblings } = place;
  const synthFields = kind.type === "synth" ? synthFieldsAt(withListItems(path), siblings, program, config) : null;
  if (synthFields) return { names: synthFields, listed: null };
  const declared = declaredProperties(document, kind, place, program, config, position);
  if (declared.length === 0) return null;
  const places = listedPlacesIn(program, config, definitionPlacesAt(program, config, { ...kind, amends: true }, path));
  return {
    names: declared.filter(({ label }) => !siblings.includes(label)),
    listed: places.length > 0 ? { places, value: listEntryValue(place) } : null,
  };
};

const NAME_LENGTH_READ = 256;

const STARTS_WITH_DIGIT = /^\p{N}/u;

const valueWrittenAt = (document: SparkdownDocument, tree: Tree, offset: number): Omit<ConfigDefineValueAt, "key"> | null => {
  const read = (from: number, to: number) => document.read(from, to);
  const string = stringPartNodeAt(tree, offset);
  if (string?.part !== "text") {
    const from = offset - NAME_BEFORE.exec(read(Math.max(0, offset - NAME_LENGTH_READ), offset))![0].length;
    const to = offset + NAME_AFTER.exec(read(offset, offset + NAME_LENGTH_READ))![0].length;
    if (STARTS_WITH_DIGIT.test(read(from, to))) return null;
    return { from, to, quote: null, closed: false, compound: false, typedFrom: from, restTo: to };
  }
  const text = quotedTextAt(string.node, offset, read);
  if (!text || (text.open !== '"' && text.open !== "'") || holdsCode(string.node)) return null;
  const closed = read(text.to, text.to + 1) === text.open;
  return {
    from: string.node.from,
    to: closed ? text.to + 1 : text.to,
    quote: text.open,
    closed,
    compound: false,
    typedFrom: text.from,
    restTo: offset + WORD_AFTER.exec(read(offset, text.to))![0].length,
  };
};

const morphKeywords = (
  document: SparkdownDocument,
  name: string,
  place: NewPropertyPlace,
  value: ConfigDefineValueAt,
  program: SparkProgram | undefined,
  offset: number,
): CompletionItem[] => {
  const written = morphValueEntry(value, offset, (from, to) => document.read(from, to));
  const items = morphCompletions(document, name, place, written.entry, program, document.positionAt(offset));
  return defineMorphItems(items.filter((item) => !setsProperty(item)), written, true);
};

export const newPropertyValueAtCursor = (
  document: SparkdownDocument,
  tree: Tree,
  scripts: Scripts,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  offset: number,
): (PropertyValueAt & { keywords: CompletionItem[] }) | null => {
  const written = program && valueWrittenAt(document, tree, offset);
  const place = written && newPropertyValueAt(tree, written, document.read(0, document.length), document.uri);
  const kind = place && kindAt(place, document.uri, scripts, program, config);
  if (!kind) return null;
  const isListed = place.key === ITEM;
  const value = { ...written, key: place.key };
  if (kind.type === "morph") {
    const keywords = morphKeywords(document, kind.name, place, isListed ? { ...value, key: "" } : value, program, offset);
    return isListed && keywords.length === 0 ? null : { places: [], value, keywords };
  }
  const places = definitionPlacesAt(program, config, { ...kind, amends: true }, place.path);
  if (!isListed) return { places, value, keywords: [] };
  const listed = listedPlacesIn(program, config, places);
  return listed.length > 0 ? { places: listed, value, keywords: [] } : null;
};

const propertyText = (
  type: string,
  name: string,
  path: readonly string[],
  key: string,
  program: SparkProgram,
  config: SparkdownCompilerConfig | undefined,
): string | undefined => {
  switch (type) {
    case "synth":
      return synthFieldText(withListItems([...path, key]), program, config);
    case "morph":
      return morphFieldText(path, key);
    case "style":
      return defineStyleImageText(key) ?? customPropertyText(key, program);
    case "config":
      return configSettingText(config, name, [...path, key]);
    default:
      return undefined;
  }
};

export const getNewPropertyHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  annotations: SparkdownAnnotations | undefined,
  scripts: (() => Scripts) | undefined,
): Hover | null => {
  const written = program && newPropertyKeyAt(tree, document.offsetAt(position), document.read(0, document.length));
  if (!written || !annotations) return null;
  const read = (from: number, to: number) => document.read(from, to);
  const kind = kindAt(written, document.uri, scripts?.() ?? new Map([[document.uri, { annotations, tree, read }]]), program, config);
  const value = kind && propertyText(kind.type, kind.name, written.path, written.key, program, config);
  return value ? { contents: { kind: MarkupKind.Markdown, value }, range: document.range(written.from, written.to) } : null;
};
