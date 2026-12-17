import { type SyntaxNode } from "@lezer/common";
import type ts from "typescript";
import { createSparkdownParser } from "../../packages/sparkdown/src/compiler/utils/createSparkdownParser";
import { findChildByName } from "../../packages/sparkdown/src/compiler/utils/findChildByName";

export type MigrationGroup = "kinds" | "ui" | "targets" | "all";

export interface MigrationSkip {
  line: number;
  reason: string;
}

export interface MigrationResult {
  text: string;
  migrated: number;
  skipped: MigrationSkip[];
}

export interface MigrationOptions {
  group?: MigrationGroup;
}

interface Edit {
  from: number;
  to: number;
  insert: string;
}

const COLOR_HUES = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
  "slate",
  "gray",
  "zinc",
  "stone",
  "neutral",
] as const;

const COMMON_SHADES = ["10", "20", "30", "40", "50", "60", "70", "80", "90", "95", "99"] as const;

function buildColorMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const hue of COLOR_HUES) {
    for (const shade of COMMON_SHADES) {
      map[`${hue}_${shade}`] = `${hue}${shade}`;
    }
  }
  for (const shade of ["45", "65", "75"]) {
    map[`slate_${shade}`] = `slate${shade}`;
  }
  for (const shade of ["0", "100"]) {
    map[`neutral_${shade}`] = `neutral${shade}`;
  }
  return map;
}

function buildEaseMap(): Record<string, string> {
  const map: Record<string, string> = {};
  const curves = ["sine", "quad", "cubic", "quart", "quint", "expo", "circ", "back"] as const;
  for (const curve of curves) {
    map[`in_${curve}`] = `in${curve}`;
    map[`out_${curve}`] = `out${curve}`;
    map[`in_out_${curve}`] = `inout${curve}`;
  }
  return map;
}

export const KIND_RENAMES: Readonly<Record<string, string>> = {
  layered_image: "layeredimage",
  filtered_image: "filteredimage",
  layered_audio: "layeredaudio",
};

export const UI_ELEMENT_RENAMES: Readonly<Record<string, string>> = {
  ordered_list: "orderedlist",
  table_header: "tablehead",
  table_body: "tablebody",
  table_footer: "tablefoot",
  table_row: "tablerow",
  foldout_label: "foldoutlabel",
};

export const UI_STYLE_RENAMES: Readonly<Record<string, string>> = {
  ...UI_ELEMENT_RENAMES,
  file_input: "fileinput",
  overflow_auto: "overflowauto",
  progress_fill: "progressfill",
  input_label: "inputlabel",
  input_field: "inputfield",
  slider_label: "sliderlabel",
  slider_field: "sliderfield",
  checkbox_label: "checkboxlabel",
  checkbox_field: "checkboxfield",
  dropdown_label: "dropdownlabel",
  dropdown_arrow: "dropdownarrow",
  dropdown_field: "dropdownfield",
};

export const COLOR_RENAMES: Readonly<Record<string, string>> = buildColorMap();

export const FRAMING_RENAMES: Readonly<Record<string, string>> = {
  top_left: "topleft",
  top_right: "topright",
  bottom_left: "bottomleft",
  bottom_right: "bottomright",
};

export const EASE_RENAMES: Readonly<Record<string, string>> = buildEaseMap();

export const ANIMATION_RENAMES: Readonly<Record<string, string>> = {
  tooltip_slide: "tooltipin",
  tooltip_caret_slide: "caretin",
  progress_indeterminate: "progresssweep",
  chat_dot_pulse: "dotpulse",
};

export const TARGET_DISPLAY_RENAMES: Readonly<Record<string, string>> = {
  character_info: "speakerinfo",
  character_name: "speakername",
  character_parenthetical: "speakerparen",
  continue_indicator: "continuemark",
  end_mark: "endmark",
};

export const TARGET_TYPEWRITER_RENAMES: Readonly<Record<string, string>> = {
  character_name: "speakername",
  character_parenthetical: "speakerparen",
};

export const TARGET_STYLE_RENAMES: Readonly<Record<string, string>> = {
  ...TARGET_DISPLAY_RENAMES,
  text_line: "textline",
  text_word: "textword",
  text_space: "textspace",
  text_letter: "textletter",
  cutscene_video: "cutscenevideo",
  screen_textbox: "screentextbox",
  layout_dialogue: "layoutdialogue",
  layout_action: "layoutaction",
  layout_title: "layouttitle",
  layout_heading: "layoutheading",
  layout_transitional: "layouttransitional",
  layout_choices: "layoutchoices",
  layout_textbox: "layouttextbox",
  layout_textstream: "layouttextstream",
  loading_backdrop: "loadingbackdrop",
  loading_content: "loadingcontent",
  loading_bar: "loadingbar",
  loading_fill: "loadingfill",
  textbox_background: "textboxbackground",
  textbox_content: "textboxcontent",
  exchange_names: "exchangenames",
  exchange_name: "exchangename",
  exchange_lines: "exchangelines",
  exchange_line: "exchangeline",
  chat_window: "chatwindow",
  chat_thread: "chatthread",
  chat_message: "chatmessage",
  chat_body: "chatbody",
  chat_name: "chatname",
  chat_row: "chatrow",
  chat_avatar: "chatavatar",
  chat_bubble: "chatbubble",
  chat_text: "chattext",
  chat_typing: "chattyping",
  chat_dot: "chatdot",
  chat_note: "chatnote",
  chat_replies: "chatreplies",
  chat_reply: "chatreply",
  textstream_column: "textstreamcolumn",
  textstream_action: "textstreamaction",
  textstream_dialogue: "textstreamdialogue",
  textstream_name: "textstreamname",
  textstream_heading: "textstreamheading",
  textstream_rule: "textstreamrule",
  textstream_options: "textstreamoptions",
  textstream_option: "textstreamoption",
  textstream_chosen: "textstreamchosen",
  textstream_end: "textstreamend",
};

interface ActiveMaps {
  kinds: Record<string, string>;
  instancesByKind: Record<string, Record<string, string>>;
  elements: Record<string, string>;
  classes: Record<string, string>;
  uiQuotedValues: Record<string, string>;
  targetQuotedValues: Record<string, string>;
  themeTypes: Record<string, Record<string, string>>;
}

function nullDict<T>(...sources: Readonly<Record<string, T>>[]): Record<string, T> {
  return Object.assign(Object.create(null), ...sources);
}

function buildActiveMaps(group: MigrationGroup): ActiveMaps {
  const includeKinds = group === "kinds" || group === "all";
  const includeUi = group === "ui" || group === "all";
  const includeTargets = group === "targets" || group === "all";

  const kinds: Record<string, string> = includeKinds ? nullDict(KIND_RENAMES) : nullDict();
  const instancesByKind: Record<string, Record<string, string>> = nullDict();
  const elements: Record<string, string> = nullDict();
  const classes: Record<string, string> = nullDict();
  const uiQuotedValues: Record<string, string> = nullDict();
  const targetQuotedValues: Record<string, string> = nullDict();
  const themeTypes: Record<string, Record<string, string>> = nullDict();

  if (includeUi) {
    instancesByKind["style"] = nullDict(instancesByKind["style"] ?? {}, UI_STYLE_RENAMES);
    instancesByKind["color"] = nullDict(COLOR_RENAMES);
    instancesByKind["framing"] = nullDict(FRAMING_RENAMES);
    instancesByKind["ease"] = nullDict(EASE_RENAMES);
    instancesByKind["animation"] = nullDict(ANIMATION_RENAMES);
    Object.assign(elements, UI_ELEMENT_RENAMES);
    Object.assign(classes, UI_STYLE_RENAMES);
    Object.assign(uiQuotedValues, COLOR_RENAMES, FRAMING_RENAMES, EASE_RENAMES, ANIMATION_RENAMES);
    themeTypes["color"] = nullDict(COLOR_RENAMES);
    themeTypes["framing"] = nullDict(FRAMING_RENAMES);
    themeTypes["ease"] = nullDict(EASE_RENAMES);
    themeTypes["animation"] = nullDict(ANIMATION_RENAMES);
  }

  if (includeTargets) {
    instancesByKind["style"] = nullDict(instancesByKind["style"] ?? {}, TARGET_STYLE_RENAMES);
    instancesByKind["typewriter"] = nullDict(TARGET_TYPEWRITER_RENAMES);
    Object.assign(elements, TARGET_STYLE_RENAMES);
    Object.assign(classes, TARGET_STYLE_RENAMES);
    Object.assign(targetQuotedValues, TARGET_DISPLAY_RENAMES);
    themeTypes["style"] = nullDict(TARGET_STYLE_RENAMES);
    themeTypes["typewriter"] = nullDict(TARGET_TYPEWRITER_RENAMES);
  }

  return { kinds, instancesByKind, elements, classes, uiQuotedValues, targetQuotedValues, themeTypes };
}

const TARGET_VALUE_FIELDS = new Set([
  "display_target",
  "data_display_target",
  "target",
  "typewriter",
]);

const UI_VALUE_FIELD_PATTERN =
  /^(?:bg|shadow_inset|b_color_[trbl]|b_[trblxy]|border_[xy])$|(?:^|_)(?:color(?:_(?:top|bottom|left|right|inline|block|start|end))?|background(?:_color)?|border(?:_(?:top|bottom|left|right|x|y|inline(?:_(?:start|end))?|block(?:_(?:start|end))?|color(?:_(?:top|bottom|left|right|inline(?:_(?:start|end))?|block(?:_(?:start|end))?))?))?|outline(?:_color)?|shadow(?:_inset)?|caret(?:_color)?|accent(?:_color)?|fill(?:_color)?|stroke(?:_color)?|tint|text_decoration|column_rule|glow|ring|filter|backdrop_filter|animation(?:_name|_timing_function|_easing)?|transition(?:_timing_function|_easing)?|ease|easing|timing_function|framing)$/;

const GRADIENT_IMAGE_FIELDS = new Set(["background_image", "bg_image"]);

const KEYWORD_BLOCK_KINDS: Readonly<Record<string, string>> = {
  LuauStyle: "style",
  LuauAnimation: "animation",
  LuauFraming: "framing",
  LuauTheme: "theme",
  LuauMorph: "morph",
  LuauComponent: "component",
};

const parser = createSparkdownParser();

function findDescendant(node: SyntaxNode, name: string, before = node.to): SyntaxNode | null {
  const cursor = node.cursor();
  do {
    if (cursor.from >= before) return null;
    if (cursor.name === name) return cursor.node;
  } while (cursor.next() && cursor.from < node.to);
  return null;
}

function directChildren(node: SyntaxNode, name: string): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) result.push(child);
  }
  return result;
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < offset; i = text.indexOf("\n", i + 1)) line += 1;
  return line;
}

function dedupeEdits(edits: Edit[]): Edit[] {
  if (edits.length === 0) return [];
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  const deduped: Edit[] = [];
  for (const edit of sorted) {
    const prev = deduped.at(-1);
    if (prev && edit.from < prev.to) continue;
    deduped.push(edit);
  }
  return deduped;
}

function applyEdits(text: string, edits: Edit[]): string {
  const deduped = dedupeEdits(edits);
  if (deduped.length === 0) return text;
  let result = "";
  let at = 0;
  for (const edit of deduped) {
    result += text.slice(at, edit.from) + edit.insert;
    at = edit.to;
  }
  return result + text.slice(at);
}

function splitLines(source: string): { lines: string[]; separators: string[] } {
  const parts = source.split(/(\r\n|\n)/);
  const lines: string[] = [];
  const separators: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    lines.push(parts[i]!);
    separators.push(parts[i + 1] ?? "");
  }
  return { lines, separators };
}

function rewriteThemeReferencesInSpan(
  source: string,
  from: number,
  to: number,
  themeTypes: Record<string, Record<string, string>>,
  edits: Edit[],
): void {
  const slice = source.slice(from, to);
  if (!slice.includes("__theme_")) return;
  const regex = /__theme_([a-z]+)_([a-z0-9_]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(slice)) !== null) {
    const type = match[1]!;
    const name = match[2]!;
    const renamed = themeTypes[type]?.[name];
    if (renamed && renamed !== name) {
      const start = from + match.index;
      edits.push({ from: start, to: start + match[0].length, insert: `__theme_${type}_${renamed}` });
    }
  }
}

function rewriteWordsInSpan(
  source: string,
  from: number,
  to: number,
  renames: Record<string, string>,
  edits: Edit[],
): void {
  const slice = source.slice(from, to);
  const regex = /(?<![A-Za-z0-9_.-])([a-z][a-z0-9_]*)(?![A-Za-z0-9_.-])/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(slice)) !== null) {
    const token = match[1]!;
    const renamed = renames[token];
    if (renamed && renamed !== token) {
      const start = from + match.index;
      edits.push({ from: start, to: start + token.length, insert: renamed });
    }
  }
}

function extractKeyFromSibling(node: SyntaxNode | null, source: string): string | null {
  let prev = node;
  while (prev && (prev.name === "ExtraWhitespace" || prev.name === "OptionalWhitespace" || prev.name === "Whitespace" || prev.name === "Newline")) {
    prev = prev.prevSibling;
  }
  if (!prev) return null;
  const varName = findDescendant(prev, "LuauVariableName");
  if (varName) return source.slice(varName.from, varName.to);
  const strContent =
    findDescendant(prev, "LuauDoubleQuotedString_content") ??
    findDescendant(prev, "LuauSingleQuotedString_content");
  if (strContent) return source.slice(strContent.from, strContent.to);
  const raw = source.slice(prev.from, prev.to).trim();
  const bracketMatch = /^\[\s*["']([^"']+)["']\s*\]$/.exec(raw);
  if (bracketMatch) return bracketMatch[1]!;
  return null;
}

function isInUiOrStyleContext(node: SyntaxNode, source: string): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (
      p.name === "LuauLayout" ||
      p.name === "LuauScreen" ||
      p.name === "LuauComponent" ||
      p.name === "LuauStyle"
    ) {
      return true;
    }
    if (p.name === "LuauDefine") {
      const begin = findChildByName(p, "LuauDefine_begin");
      const kindNode = begin ? findDescendant(begin, "LuauDefineKindName") : null;
      return kindNode !== null && source.slice(kindNode.from, kindNode.to) === "style";
    }
    if (p.name === "LuauMorph" || p.name === "LuauTheme" || p.name === "LuauAnimation" || p.name === "LuauFraming") {
      return false;
    }
  }
  return false;
}

function commentStartIn(node: SyntaxNode): number {
  let limit = node.to;
  const cursor = node.cursor();
  do {
    if (cursor.from >= limit) break;
    if (cursor.name.includes("Comment")) {
      limit = Math.min(limit, cursor.from);
    }
  } while (cursor.next() && cursor.from < node.to);
  return limit;
}

function collectDescendantsByName(node: SyntaxNode, targetName: string): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const cursor = node.cursor();
  do {
    if (cursor.name === targetName) out.push(cursor.node);
  } while (cursor.next() && cursor.from < node.to);
  return out;
}

function fieldNameForValue(node: SyntaxNode, source: string): string | null {
  for (let p = node.parent; p; p = p.parent) {
    if (p.name === "LuauAssignmentOperation" && p.parent?.name !== "LuauVariableAssignment_content") {
      const siblingKey = extractKeyFromSibling(p.prevSibling, source);
      if (siblingKey) return siblingKey;
    }
    if (p.name === "LuauVariableAssignment") {
      const begin = findChildByName(p, "LuauVariableAssignment_begin");
      const nameNode = begin ? findDescendant(begin, "LuauVariableName") : null;
      return nameNode ? source.slice(nameNode.from, nameNode.to) : null;
    }
    if (p.name === "LuauStructBlockProperty") {
      const nameNode =
        findDescendant(p, "StylingDeclarationScalarPropertyName") ??
        findDescendant(p, "DeclarationScalarPropertyKey") ??
        findDescendant(p, "PropertyName");
      return nameNode ? source.slice(nameNode.from, nameNode.to) : null;
    }
    if (
      p.name === "LuauSparklePropAttribute" ||
      p.name === "LuauSparklePropParenAttribute" ||
      p.name === "AssignedUnquotedStyleAttribute" ||
      p.name === "AssignedQuotedStyleAttribute" ||
      p.name === "SelectorAttribute"
    ) {
      const nameNode = findDescendant(p, "StyleAttributeName");
      return nameNode ? source.slice(nameNode.from, nameNode.to) : null;
    }
    if (
      p.name === "LuauDefine" ||
      p.name === "LuauLayout" ||
      p.name === "LuauScreen" ||
      p.name in KEYWORD_BLOCK_KINDS
    ) {
      return null;
    }
  }
  return null;
}

function isCustomPropertyField(field: string): boolean {
  return field.startsWith("__") && !/^_+$/.test(field);
}

function migrateLfText(source: string, group: MigrationGroup): MigrationResult {
  const maps = buildActiveMaps(group);
  const tree = parser.parse(source);
  const edits: Edit[] = [];

  tree.iterate({
    enter: (ref) => {
      const { node } = ref;
      const name = ref.name;

      if (name === "LuauDefine") {
        const begin = findChildByName(node, "LuauDefine_begin");
        if (begin) {
          const kindNode = findDescendant(begin, "LuauDefineKindName");
          const nameNode = findDescendant(begin, "LuauDefineName");
          const parentNode = findDescendant(begin, "LuauDefineParentName");
          const kindText = kindNode ? source.slice(kindNode.from, kindNode.to) : null;
          if (kindNode && kindText && maps.kinds[kindText]) {
            edits.push({ from: kindNode.from, to: kindNode.to, insert: maps.kinds[kindText]! });
          }
          if (nameNode) {
            const nameText = source.slice(nameNode.from, nameNode.to);
            if (!kindText) {
              if (maps.kinds[nameText]) {
                edits.push({ from: nameNode.from, to: nameNode.to, insert: maps.kinds[nameText]! });
              }
            } else {
              const renamed = maps.instancesByKind[kindText]?.[nameText];
              if (renamed) {
                edits.push({ from: nameNode.from, to: nameNode.to, insert: renamed });
              }
            }
          }
          if (parentNode) {
            const parentText = source.slice(parentNode.from, parentNode.to);
            const renamed = kindText
              ? maps.instancesByKind[kindText]?.[parentText]
              : maps.kinds[parentText];
            if (renamed) {
              edits.push({ from: parentNode.from, to: parentNode.to, insert: renamed });
            }
          }
        }
        return true;
      }

      if (name in KEYWORD_BLOCK_KINDS) {
        const kindText = KEYWORD_BLOCK_KINDS[name]!;
        const content = findChildByName(node, `${name}_content`) ?? node;
        const header = content.firstChild;
        if (header) {
          const nameNode = findDescendant(header, "LuauDefineName");
          if (nameNode) {
            const nameText = source.slice(nameNode.from, nameNode.to);
            const renamed = maps.instancesByKind[kindText]?.[nameText];
            if (renamed) {
              edits.push({ from: nameNode.from, to: nameNode.to, insert: renamed });
            }
          }
          const parentNode = findDescendant(header, "LuauDefineParentName");
          if (parentNode) {
            const parentText = source.slice(parentNode.from, parentNode.to);
            const renamed =
              kindText === "component"
                ? maps.elements[parentText]
                : maps.instancesByKind[kindText]?.[parentText];
            if (renamed) {
              edits.push({ from: parentNode.from, to: parentNode.to, insert: renamed });
            }
          }
        }
        return true;
      }

      if (name === "LuauNewExpression") {
        const kindNode = findDescendant(node, "LuauNewKindName");
        const classNode = findDescendant(node, "LuauNewClassName");
        const kindText = kindNode ? source.slice(kindNode.from, kindNode.to) : null;
        if (kindNode && kindText && maps.kinds[kindText]) {
          edits.push({ from: kindNode.from, to: kindNode.to, insert: maps.kinds[kindText]! });
        }
        if (classNode) {
          const classText = source.slice(classNode.from, classNode.to);
          const renamed = kindText
            ? maps.instancesByKind[kindText]?.[classText]
            : maps.kinds[classText];
          if (renamed) {
            edits.push({ from: classNode.from, to: classNode.to, insert: renamed });
          }
        }
        return true;
      }

      if (name === "StylingAccessPath") {
        const typeNode = findDescendant(node, "TypeName");
        const varNode = findDescendant(node, "VariableName");
        if (typeNode) {
          const typeText = source.slice(typeNode.from, typeNode.to);
          if (maps.kinds[typeText]) {
            edits.push({ from: typeNode.from, to: typeNode.to, insert: maps.kinds[typeText]! });
          }
          if (varNode) {
            const varText = source.slice(varNode.from, varNode.to);
            const renamed = maps.instancesByKind[typeText]?.[varText];
            if (renamed) {
              edits.push({ from: varNode.from, to: varNode.to, insert: renamed });
            }
          }
        }
        return false;
      }

      if (name === "LuauAccessPath") {
        const content = findChildByName(node, "LuauAccessPath_content") ?? node;
        const parts = directChildren(content, "LuauAccessPart");
        if (parts.length >= 2) {
          const firstVar = findDescendant(parts[0]!, "LuauVariableName");
          if (firstVar) {
            const firstText = source.slice(firstVar.from, firstVar.to);
            if (maps.kinds[firstText]) {
              edits.push({ from: firstVar.from, to: firstVar.to, insert: maps.kinds[firstText]! });
            }
            const propName = findDescendant(parts[1]!, "LuauPropertyName");
            if (propName) {
              const propText = source.slice(propName.from, propName.to);
              const renamed = maps.instancesByKind[firstText]?.[propText];
              if (renamed) {
                edits.push({ from: propName.from, to: propName.to, insert: renamed });
              }
            }
          }
        }
        return true;
      }

      if (name === "BuiltinComponentName" || name === "LuauSparkleElementName" || name === "CustomComponentName") {
        if (name !== "LuauSparkleElementName" && !isInUiOrStyleContext(node, source)) {
          return false;
        }
        const text = source.slice(node.from, node.to);
        const renamed = maps.elements[text];
        if (renamed) {
          edits.push({ from: node.from, to: node.to, insert: renamed });
        }
        return false;
      }

      if (name === "SparkleRichTextTag" || name === "TextCommand") {
        const colorMap = maps.themeTypes["color"];
        if (colorMap) {
          const raw = source.slice(node.from, node.to);
          const match = /^<\s*(?:color|mark)\s*=\s*([a-z][a-z0-9_]*)(?=[>\s])/.exec(raw);
          if (match) {
            const token = match[1]!;
            const renamed = colorMap[token];
            if (renamed && renamed !== token) {
              const tokenOffset = raw.indexOf(token, raw.indexOf("=") + 1);
              edits.push({
                from: node.from + tokenOffset,
                to: node.from + tokenOffset + token.length,
                insert: renamed,
              });
            }
            return false;
          }
        }
        return name === "TextCommand";
      }

      if (name === "SelectorCssWord") {
        const text = source.slice(node.from, node.to);
        const renamed = maps.elements[text] ?? maps.classes[text];
        if (renamed) {
          edits.push({ from: node.from, to: node.to, insert: renamed });
        }
        return false;
      }

      if (name === "LuauSparkleClassName") {
        const text = source.slice(node.from, node.to);
        const renamed = maps.classes[text];
        if (renamed) {
          edits.push({ from: node.from, to: node.to, insert: renamed });
        }
        return false;
      }

      if (name === "StyleAttributeName" || name === "LuauVariableName") {
        rewriteThemeReferencesInSpan(source, node.from, node.to, maps.themeTypes, edits);
        return false;
      }

      if (name === "ParameterStringIdentifier") {
        rewriteThemeReferencesInSpan(source, node.from, node.to, maps.themeTypes, edits);
        for (let p = node.parent; p; p = p.parent) {
          if (p.name === "SimpleSelectorFunction") {
            const stateNode = findDescendant(p, "SelectorStateName");
            if (stateNode && source.slice(stateNode.from, stateNode.to) === "showing") {
              const text = source.slice(node.from, node.to);
              const renamed = maps.targetQuotedValues[text] ?? maps.elements[text];
              if (renamed) {
                edits.push({ from: node.from, to: node.to, insert: renamed });
              }
            }
            break;
          }
          if (p.name === "LuauDefine" || p.name === "LuauLayout") break;
        }
        return false;
      }

      if (name === "AssetCommandTarget") {
        const text = source.slice(node.from, node.to);
        const renamed = maps.targetQuotedValues[text] ?? maps.elements[text];
        if (renamed) {
          edits.push({ from: node.from, to: node.to, insert: renamed });
        }
        return false;
      }

      if (name === "AssetCommandClauseValue") {
        const nameValue = findDescendant(node, "NameValue");
        if (nameValue) {
          const text = source.slice(nameValue.from, nameValue.to);
          const renamed = maps.uiQuotedValues[text];
          if (renamed) {
            edits.push({ from: nameValue.from, to: nameValue.to, insert: renamed });
          }
        }
        return false;
      }

      if (name === "WriteTarget" || name === "WriteTargetName") {
        const text = source.slice(node.from, node.to);
        const renamed = maps.targetQuotedValues[text];
        if (renamed) {
          edits.push({ from: node.from, to: node.to, insert: renamed });
        }
        return false;
      }

      if (
        name === "LuauDoubleQuotedString_content" ||
        name === "LuauSingleQuotedString_content" ||
        name === "InlinePropQuotedValue" ||
        name === "InlinePropLiteralValue" ||
        name === "LuauSparklePropWord" ||
        name === "UnquotedStyleAttributeValue" ||
        name === "StringContent" ||
        name === "StringFieldValue" ||
        name === "StylingValue" ||
        name === "UnquotedStringFieldValue"
      ) {
        if (name === "StringContent" && node.parent?.name !== "AssignedQuotedStyleAttribute_content") {
          return true;
        }
        const isQuotedWrapper = name === "InlinePropQuotedValue" || name === "StringFieldValue";
        const spanFrom = isQuotedWrapper ? node.from + 1 : node.from;
        let spanTo = isQuotedWrapper ? node.to - 1 : node.to;
        if (name === "StylingValue" || name === "UnquotedStringFieldValue") {
          spanTo = Math.min(spanTo, commentStartIn(node));
        }
        const rewriteSpan = (from: number, to: number) => {
          if (to <= from) return;
          rewriteThemeReferencesInSpan(source, from, to, maps.themeTypes, edits);
          const field = fieldNameForValue(node, source);
          if (field) {
            const normField = field.replaceAll("-", "_");
            if (TARGET_VALUE_FIELDS.has(normField)) {
              rewriteWordsInSpan(source, from, to, maps.targetQuotedValues, edits);
            }
            if (UI_VALUE_FIELD_PATTERN.test(normField) || isCustomPropertyField(normField)) {
              rewriteWordsInSpan(source, from, to, maps.uiQuotedValues, edits);
            } else if (GRADIENT_IMAGE_FIELDS.has(normField) && maps.themeTypes["color"]) {
              const slice = source.slice(from, to);
              if (/\bgradient\(/i.test(slice)) {
                rewriteWordsInSpan(source, from, to, maps.themeTypes["color"], edits);
              }
            }
          }
        };
        if (spanTo > spanFrom) {
          if (name === "InlinePropLiteralValue") {
            const rawText = source.slice(spanFrom, spanTo);
            const dotMatch = /^([A-Za-z_]\w*)\.([A-Za-z_@][\w@]*)$/.exec(rawText);
            if (dotMatch) {
              const kind = dotMatch[1]!;
              const member = dotMatch[2]!;
              if (maps.kinds[kind]) {
                edits.push({ from: spanFrom, to: spanFrom + kind.length, insert: maps.kinds[kind]! });
              }
              const renamedMember = maps.instancesByKind[kind]?.[member];
              if (renamedMember) {
                const memberStart = spanFrom + kind.length + 1;
                edits.push({ from: memberStart, to: memberStart + member.length, insert: renamedMember });
              }
              return false;
            }
          }
          if (name === "StylingValue") {
            const accessPaths = collectDescendantsByName(node, "StylingAccessPath").filter(
              (ap) => ap.from < spanTo,
            );
            if (accessPaths.length > 0) {
              let cursor = spanFrom;
              for (const ap of accessPaths) {
                rewriteSpan(cursor, Math.min(ap.from, spanTo));
                cursor = Math.max(cursor, ap.to);
              }
              rewriteSpan(cursor, spanTo);
              return true;
            }
          }
          rewriteSpan(spanFrom, spanTo);
        }
        return false;
      }

      return true;
    },
  });

  const deduped = dedupeEdits(edits);
  if (deduped.length === 0) return { text: source, migrated: 0, skipped: [] };
  const text = applyEdits(source, deduped);
  return { text, migrated: deduped.length, skipped: [] };
}

export function migrateBuiltinNames(source: string, options: MigrationOptions = {}): MigrationResult {
  const group = options.group ?? "all";
  const { lines, separators } = splitLines(source);
  const lf = lines.join("\n");
  const result = migrateLfText(lf, group);
  if (result.text === lf) return { ...result, text: source };
  const rewritten = result.text.split("\n");
  if (rewritten.length !== lines.length) {
    return { ...result, text: result.text };
  }
  return { ...result, text: rewritten.map((line, i) => line + separators[i]).join("") };
}

const FENCE = /^([ \t]*)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const SPARKDOWN_FENCE_LANGUAGES = new Set(["", "sparkdown", "sd"]);

interface Fence {
  first: number;
  last: number;
  prefixes: string[];
  code: string;
}

function sparkdownFences(lines: string[]): Fence[] {
  const fences: Fence[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = FENCE.exec(lines[i]!);
    if (!open) continue;
    const [, indent, marker, language] = open;
    const closer = new RegExp(`^[ \\t]*${marker![0]}{${marker!.length},}[ \\t]*$`);
    let close = i + 1;
    while (close < lines.length && !closer.test(lines[close]!)) close += 1;
    if (SPARKDOWN_FENCE_LANGUAGES.has(language!.toLowerCase())) {
      const body = lines.slice(i + 1, close);
      const prefixes = body.map((line) => (line.startsWith(indent!) ? indent! : /^[ \t]*/.exec(line)![0]));
      fences.push({
        first: i + 1,
        last: close,
        prefixes,
        code: body.map((line, k) => line.slice(prefixes[k]!.length)).join("\n"),
      });
    }
    i = close;
  }
  return fences;
}

export function migrateMarkdownBuiltinNames(source: string, options: MigrationOptions = {}): MigrationResult {
  const { lines, separators } = splitLines(source);
  const skipped: MigrationSkip[] = [];
  let migrated = 0;
  let changed = false;
  for (const fence of sparkdownFences(lines)) {
    const result = migrateBuiltinNames(fence.code, options);
    for (const skip of result.skipped) skipped.push({ ...skip, line: skip.line + fence.first });
    if (result.text === fence.code) continue;
    const rewritten = result.text.split("\n");
    if (rewritten.length !== fence.last - fence.first) {
      throw new Error("the rewrite changed the number of lines");
    }
    rewritten.forEach((line, k) => {
      lines[fence.first + k] = fence.prefixes[k] + line;
    });
    migrated += result.migrated;
    changed = true;
  }
  if (!changed) return { text: source, migrated: 0, skipped };
  return { text: lines.map((line, i) => line + separators[i]).join(""), migrated, skipped };
}

const SPARKDOWN_HINT =
  /(^|\n)[ \t]*(?:define[ \t]+[A-Za-z_@][\w@]*(?:\.[A-Za-z_@][\w@]*)?(?:[ \t]+as[ \t]+[A-Za-z_@][\w@.]*)?[ \t]*(?:\{|with\b)|(?:layout|component|screen|style|animation|framing|theme|morph)[ \t]+[A-Za-z_][^\n]*(?:\{|with\b)|scene[ \t]+[A-Za-z_][\w@]*)/;

interface Literal {
  rawFrom: number;
  cooked: string;
  starts: number[];
  quote: string;
  substitutions: { from: number; to: number }[];
  raw: boolean;
  tag: string | null;
}

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  v: "\v",
  "0": "\0",
};

function cook(
  raw: string,
  rawFrom: number,
  quote: string,
  masks: { from: number; to: number }[],
  tag: string | null = null,
): Literal {
  const verbatim = tag !== null;
  let cooked = "";
  const starts: number[] = [];
  const substitutions: { from: number; to: number }[] = [];
  let i = 0;
  const push = (text: string, at: number) => {
    for (let k = 0; k < text.length; k += 1) {
      starts.push(at);
      cooked += text[k];
    }
  };
  while (i < raw.length) {
    const mask = masks.find((m) => m.from === rawFrom + i);
    if (mask) {
      const from = cooked.length;
      for (let k = mask.from; k < mask.to; k += 1) push(raw[k - rawFrom] === "\n" ? "\n" : "_", k);
      substitutions.push({ from, to: cooked.length });
      i = mask.to - rawFrom;
      continue;
    }
    const at = rawFrom + i;
    const c = raw[i]!;
    if (c !== "\\" || verbatim) {
      push(c, at);
      i += 1;
      continue;
    }
    const next = raw[i + 1] ?? "";
    if (next in SIMPLE_ESCAPES && !(next === "0" && /[0-9]/.test(raw[i + 2] ?? ""))) {
      push(SIMPLE_ESCAPES[next]!, at);
      i += 2;
    } else if (next === "x") {
      push(String.fromCharCode(parseInt(raw.slice(i + 2, i + 4), 16)), at);
      i += 4;
    } else if (next === "u" && raw[i + 2] === "{") {
      const close = raw.indexOf("}", i);
      push(String.fromCodePoint(parseInt(raw.slice(i + 3, close), 16)), at);
      i = close + 1;
    } else if (next === "u") {
      push(String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16)), at);
      i += 6;
    } else if (next === "\r" || next === "\n") {
      i += next === "\r" && raw[i + 2] === "\n" ? 3 : 2;
    } else {
      push(next, at);
      i += 2;
    }
  }
  starts.push(rawFrom + raw.length);
  return { rawFrom, cooked, starts, quote, substitutions, raw: tag === "String.raw", tag };
}

function encode(text: string, quote: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === "\\") out += "\\\\";
    else if (c === quote) out += `\\${c}`;
    else if (quote === "`" && c === "$" && text[i + 1] === "{") out += "\\$";
    else if (quote !== "`" && c === "\n") out += "\\n";
    else if (quote !== "`" && c === "\r") out += "\\r";
    else out += c;
  }
  return out;
}

function cookNode(typescript: typeof ts, node: ts.Node, file: ts.SourceFile, source: string): Literal | null {
  const tagOf = (n: ts.Node) =>
    n.parent && typescript.isTaggedTemplateExpression(n.parent) ? n.parent.tag.getText(file) : null;
  if (typescript.isStringLiteral(node) || typescript.isNoSubstitutionTemplateLiteral(node)) {
    const from = node.getStart(file) + 1;
    const to = node.end - 1;
    return cook(source.slice(from, to), from, source[from - 1]!, [], tagOf(node));
  }
  if (typescript.isTemplateExpression(node)) {
    const from = node.getStart(file) + 1;
    const to = node.end - 1;
    const masks: { from: number; to: number }[] = [];
    let maskFrom = node.head.end - 2;
    for (const span of node.templateSpans) {
      masks.push({ from: maskFrom, to: span.literal.getStart(file) + 1 });
      maskFrom = span.literal.end - 2;
    }
    return cook(source.slice(from, to), from, "`", masks, tagOf(node));
  }
  return null;
}

function cookedEdits(before: string, after: string): Edit[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  const edits: Edit[] = [];
  const beforeLines = before.slice(start).split("\n");
  const afterLines = after.slice(start).split("\n");
  if (beforeLines.length !== afterLines.length) {
    return [{ from: start, to: before.length, insert: after.slice(start) }];
  }
  let at = start;
  for (let i = 0; i < beforeLines.length; i += 1) {
    const b = beforeLines[i]!;
    const a = afterLines[i]!;
    if (a !== b) {
      let head = 0;
      while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
      let tail = 0;
      while (
        tail < a.length - head &&
        tail < b.length - head &&
        a[a.length - 1 - tail] === b[b.length - 1 - tail]
      ) {
        tail += 1;
      }
      edits.push({ from: at + head, to: at + b.length - tail, insert: a.slice(head, a.length - tail) });
    }
    at += b.length + 1;
  }
  return edits;
}

export function migrateScriptBuiltinNames(
  source: string,
  typescript: typeof ts,
  fileName = "file.ts",
  options: MigrationOptions = {},
): MigrationResult {
  const file = typescript.createSourceFile(fileName, source, typescript.ScriptTarget.Latest, true);
  const edits: Edit[] = [];
  const skipped: MigrationSkip[] = [];
  let migrated = 0;
  const handledNodes = new Set<ts.Node>();

  const applyLiteralEdits = (literal: Literal, before: string, after: string, count: number) => {
    const literalLine = lineOf(source, literal.rawFrom) - 1;
    const changes = cookedEdits(before, after);
    if (literal.tag && !literal.raw) {
      skipped.push({
        line: literalLine + 1,
        reason: `its text passes through the \`${literal.tag}\` tag, which the script cannot read`,
      });
      return;
    }
    if (literal.raw && changes.some((edit) => edit.insert.includes("`") || edit.insert.includes("${"))) {
      skipped.push({
        line: literalLine + 1,
        reason: "its rewrite would need a backtick or template substitution that `String.raw` cannot hold",
      });
      return;
    }
    if (changes.some((edit) => literal.substitutions.some((s) => edit.from <= s.to && edit.to >= s.from))) {
      skipped.push({
        line: literalLine + 1,
        reason: "its rewrite would touch a `${…}` substitution",
      });
      return;
    }
    migrated += count;
    for (const edit of changes) {
      edits.push({
        from: literal.starts[edit.from]!,
        to: literal.starts[edit.to]!,
        insert: literal.raw ? edit.insert : encode(edit.insert, literal.quote),
      });
    }
  };

  const tryMigrateStringList = (nodes: readonly ts.Node[]): boolean => {
    if (nodes.length < 2) return false;
    const items: { node: ts.Node; literal: Literal }[] = [];
    for (const el of nodes) {
      const lit = cookNode(typescript, el, file, source);
      if (!lit || lit.cooked.includes("\n")) return false;
      items.push({ node: el, literal: lit });
    }
    const joined = items.map((item) => item.literal.cooked).join("\n");
    if (!SPARKDOWN_HINT.test(joined)) return false;
    const result = migrateBuiltinNames(joined, options);
    if (result.text !== joined) {
      const rewrittenLines = result.text.split("\n");
      if (rewrittenLines.length === items.length) {
        let credited = false;
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i]!;
          handledNodes.add(item.node);
          const nextLine = rewrittenLines[i]!;
          if (nextLine !== item.literal.cooked) {
            applyLiteralEdits(item.literal, item.literal.cooked, nextLine, credited ? 0 : result.migrated);
            credited = true;
          }
        }
        return true;
      }
    }
    for (const item of items) handledNodes.add(item.node);
    return true;
  };

  const visit = (node: ts.Node) => {
    if (typescript.isArrayLiteralExpression(node) && tryMigrateStringList(node.elements)) {
      return;
    }

    if (typescript.isCallExpression(node) && tryMigrateStringList(node.arguments)) {
      return;
    }

    if (!handledNodes.has(node)) {
      const literal = cookNode(typescript, node, file, source);
      if (literal && SPARKDOWN_HINT.test(literal.cooked)) {
        const result = migrateBuiltinNames(literal.cooked, options);
        if (result.text !== literal.cooked) {
          applyLiteralEdits(literal, literal.cooked, result.text, result.migrated);
        }
        return;
      }
    }

    typescript.forEachChild(node, visit);
  };

  visit(file);
  if (edits.length === 0) return { text: source, migrated: 0, skipped };
  return { text: applyEdits(source, edits), migrated, skipped };
}
