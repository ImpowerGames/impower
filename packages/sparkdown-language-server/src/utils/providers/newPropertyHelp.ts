import { type SparkdownAnnotations, type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownCompilerConfig, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import {
  kindSetByNew,
  newPropertyKeyAt,
  newPropertyPlaceAt,
  type NewPropertyPlace,
  type ProgramScript,
} from "@impower/sparkdown/src/compiler/validators";
import { KIND_DEFAULTS } from "@impower/sparkdown/src/compiler/syntax";
import { type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind, type Hover, InsertTextFormat, MarkupKind, type Position } from "vscode-languageserver";
import { type AnnotatedScript } from "../annotations/getDeclarationScopes";
import { addConfigSettingsAt, configSettingText } from "./configSettingHelp";
import { customPropertyText, getCustomPropertyCompletions } from "./customPropertyHelp";
import { addDeclaredPropertyCompletions } from "./declaredPropertyHelp";
import { LIST_ITEM } from "./defineFieldPath";
import { getMorphCompletions } from "./getMorphCompletions";
import { morphFieldText } from "./morphFieldText";
import { asTableEntry } from "./structPropertyCompletion";
import { addStructPropertyNameCompletions, KEYFRAME_POSITION_KEYWORDS } from "./structPropertyNames";
import { defineStyleImageText } from "./styleImageHelp";
import { synthFieldsAt, synthFieldText } from "./synthFieldHelp";

type Scripts = ReadonlyMap<string, AnnotatedScript>;

const TEXT_BEFORE_COMMENT = /^(?:(?!--)[^\r\n])*/;

const CUSTOM_PROPERTY_BEFORE = /_[\p{L}\p{N}_]*$/u;

const KEYFRAME_KINDS: ReadonlySet<string> = new Set(["animation", "texteffect"]);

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

const withListItems = (path: readonly string[]): string[] => path.map((segment) => (segment === "0" ? LIST_ITEM : segment));

const morphProperties = (
  document: SparkdownDocument,
  name: string,
  { path, written, from }: NewPropertyPlace,
  program: SparkProgram | undefined,
  position: Position,
): CompletionItem[] => {
  const trigger = written.find(({ path }) => path.join(".") === "timing.trigger")?.text;
  const states = written.flatMap(({ path, text }) => {
    const container = path.at(-2);
    return path.at(-1) === "state" && container && text ? [{ container: container === "0" ? LIST_ITEM : container, state: text }] : [];
  });
  const items = getMorphCompletions(
    (line) => document.getLineText(line),
    { startLine: position.line - 1, endLine: position.line + 1, name },
    program,
    position,
    {
      path: withListItems(path),
      entry: document.read(from, document.offsetAt(position)),
      states,
      keyframes: written.some(({ path }) => path[0] === "keyframes"),
      parent: name === KIND_DEFAULTS ? null : name,
      ...(trigger === undefined ? {} : { trigger }),
    },
  );
  return (items ?? []).filter(({ textEdit }) => textEdit && SETS_PROPERTY.test(textEdit.newText)).map(asTableEntry);
};

const keyframePosition = (position: string): CompletionItem => ({
  label: position,
  insertText: `${position} = { $0 }`,
  insertTextFormat: InsertTextFormat.Snippet,
  labelDetails: { description: "keyframe position" },
  kind: CompletionItemKind.Constant,
});

export const newPropertyCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  scripts: Scripts,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
  position: Position,
): Map<string, CompletionItem> => {
  const completions = new Map<string, CompletionItem>();
  const offset = document.offsetAt(position);
  const place = program && newPropertyPlaceAt(tree, offset, document.read(0, document.length), document.uri);
  const kind = place && kindAt(place, document.uri, scripts, program, config);
  if (!kind) return completions;
  const { type, name } = kind;
  const { path, siblings } = place;
  const add = (items: readonly CompletionItem[]) => {
    for (const item of items) completions.set(item.label, item);
    return completions;
  };
  if (type === "morph") return add(morphProperties(document, name, place, program, position));
  const synthFields = type === "synth" ? synthFieldsAt(withListItems(path), siblings, program, config) : [];
  if (synthFields.length > 0) return add(synthFields);
  if (KEYFRAME_KINDS.has(type) && path.length === 1 && path[0] === "keyframes") return add(KEYFRAME_POSITION_KEYWORDS.map(keyframePosition));
  const line = document.getLineText(position.line);
  const before = line.slice(0, position.character);
  const after = TEXT_BEFORE_COMMENT.exec(line.slice(position.character))![0];
  const customProperty = type === "style" ? CUSTOM_PROPERTY_BEFORE.exec(before)?.[0] : undefined;
  if (customProperty) {
    const typing = { typed: customProperty, start: offset - customProperty.length };
    return add(getCustomPropertyCompletions(program, typing, after, (from, to) => document.range(from, to)));
  }
  const at = path.map((segment) => `.${segment}`).join("");
  addStructPropertyNameCompletions(completions, program, config, "", type, name, at, " = ", true, before + after, position, []);
  addDeclaredPropertyCompletions(completions, program, config, { type, name, amends: true }, path, after, false);
  if (type === "config") {
    addConfigSettingsAt(completions, config, name, path, after);
    for (const sibling of siblings) completions.delete(sibling);
  }
  return add([...completions.values()].map(asTableEntry));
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
