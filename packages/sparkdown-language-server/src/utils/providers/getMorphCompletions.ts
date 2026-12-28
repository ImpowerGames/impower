import { own } from "@impower/sparkdown/src/morph/own";
import { compiledAncestorThrough, contextMorphLookups } from "@impower/sparkdown/src/compiler/morph";
import {
  groupHasState,
  morphImageLabels,
  morphImages,
  morphRequirements,
} from "@impower/sparkdown/src/compiler/morph";
import {
  MORPH_BLENDS,
  MORPH_CLIP_FIELDS,
  MORPH_CONDITION_FIELDS,
  MORPH_CONTAINER_FIELDS,
  MORPH_DEPTH_REST,
  MORPH_DIRECTIONS,
  MORPH_EASING_KEYWORDS,
  MORPH_FALLBACKS,
  MORPH_FIELD_DOCS,
  MORPH_LAYER_FIELDS,
  MORPH_METHODS,
  MORPH_PAINT_FIELDS,
  MORPH_POLICY_FIELDS,
  MORPH_REPLAY_FIELDS,
  MORPH_ROOT_FIELDS,
  MORPH_SYNCS,
  MORPH_TIMING_FIELDS,
  MORPH_TRIGGERS,
  MORPH_DEFAULT_VALUES,
  isChangeMorph,
} from "@impower/sparkdown/src/compiler/morph";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { entryInsideQuote } from "@impower/sparkdown/src/compiler/syntax";
import {
  CompletionItemKind,
  InsertTextFormat,
  MarkupKind,
  type CompletionItem,
  type Position,
} from "vscode-languageserver";

const CONTAINER_KEYS = new Set(["layers", "keyframes", "timing", "replay", "clips", "paints", "between", "targets", "rest"]);
const CONDITION_KEYS = new Set<string>(MORPH_CONDITION_FIELDS);
const KEYFRAME_POSITIONS = ["from", "to"];

const VALUE_CHOICES: Record<string, readonly string[]> = {
  blend: MORPH_BLENDS,
  method: MORPH_METHODS,
  fallback: MORPH_FALLBACKS,
  direction: MORPH_DIRECTIONS,
  easing: MORPH_EASING_KEYWORDS,
  iterations: ["infinite"],
  trigger: MORPH_TRIGGERS,
  sync: MORPH_SYNCS,
  default: MORPH_DEFAULT_VALUES,
};

const EASING_FUNCTIONS = [
  { label: "steps()", insert: "steps(${1:3})" },
  { label: "cubic-bezier()", insert: "cubic-bezier(${1:0.25}, ${2:0.1}, ${3:0.25}, ${4:1})" },
  { label: "linear()", insert: "linear(${1:0}, ${2:1})" },
];

export interface MorphBraceContext {
  path: string[] | null;
  entry: string | null;
  states: { container: string; state: string }[];
  keyframes: boolean;
  trigger?: string;
  parent?: string | null;
  parentTrigger?: string | null;
}

export function getMorphCompletions(
  getLineText: (line: number) => string,
  block: { startLine: number; endLine: number; name: string },
  program: SparkProgram | undefined,
  position: Position,
  braces?: MorphBraceContext,
): CompletionItem[] | null {
  if (position.line <= block.startLine || position.line >= block.endLine) {
    return null;
  }
  const lineBefore = getLineText(position.line).slice(0, position.character);
  const before = braces?.path != null ? (braces.entry ?? '"') : lineBefore;
  if (entryInsideQuote(before)) return [];
  const path = braces?.path ?? [];
  const containerSuffix = " { $0 }";

  const context = program?.context ?? {};
  const images = morphImages(context);
  const driven = new Set<string>();
  const named = new Map<string, string[]>();
  const addNamed = (group: string, written: unknown) => {
    if (typeof written !== "string" || !written) return;
    const state = written.startsWith(`${group}.`) ? written.slice(group.length + 1) : written;
    if (state.includes(".")) return;
    const list = named.get(group) ?? [];
    if (!list.includes(state)) list.push(state);
    named.set(group, list);
  };
  for (const { container, state } of braces?.states ?? []) {
    if (container === "-") continue;
    driven.add(container);
    addNamed(container, state);
  }
  let posesFound = !!braces?.keyframes;
  const inKeyframe = path[0] === "keyframes" && path.length >= 3;
  const inRest = path[0] === "rest" && path.length === 2;
  const container = inKeyframe || inRest ? path[path.length - 1]! : undefined;
  if (container) driven.add(container);
  const lookups = contextMorphLookups(context);
  const morphs = (context["morph"] ?? {}) as Record<string, any>;
  let keyframeStruct: Record<string, unknown> | undefined = braces?.keyframes ? compiledAncestorThrough(lookups, block.name)?.struct : undefined;
  const seen = new Set<string>();
  let ancestor: string | undefined = braces?.parent ?? morphs[block.name]?.$extends;
  while (typeof ancestor === "string" && !seen.has(ancestor)) {
    seen.add(ancestor);
    const found = compiledAncestorThrough(lookups, ancestor);
    if (!found) break;
    const struct = found.struct as Record<string, any>;
    for (const group of morphRequirements(struct).groups.keys()) {
      driven.add(group);
    }
    const keyframes = Array.isArray(struct["keyframes"]) ? struct["keyframes"] : [];
    if (!posesFound && keyframes.length > 0) {
      posesFound = true;
      keyframeStruct = struct;
      for (const keyframe of keyframes) {
        for (const [group, pose] of Object.entries(keyframe ?? {})) {
          addNamed(group, (pose as Record<string, unknown> | null)?.["state"]);
        }
      }
    }
    ancestor = found.parent ?? struct["$extends"];
  }
  const changeMorph = () => {
    if (braces?.trigger !== undefined) return braces.trigger === "change";
    if (braces?.parent !== undefined) {
      if (braces.parent === null) return false;
      if (braces.parentTrigger !== undefined) return braces.parentTrigger === "change";
      return isChangeMorph(compiledAncestorThrough(lookups, braces.parent)?.struct);
    }
    return isChangeMorph(compiledAncestorThrough(lookups, block.name)?.struct);
  };
  const changeKeyframes = path[0] === "keyframes" && changeMorph();
  const candidates = changeKeyframes
    ? images
    : images.filter((image) => [...driven].some((group) => own(image.vocabulary.groups, group)));
  const labelImages = candidates.length > 0 ? candidates : images;

  const conditionStates = () => {
    const states = new Map<string, string[]>();
    for (const image of candidates.length > 0 ? candidates : images) {
      for (const [group, { options }] of Object.entries(image.vocabulary.groups)) {
        states.set(group, [...new Set([...(states.get(group) ?? []), ...options])]);
      }
    }
    return states;
  };
  const conditionChoices = (key: string, typed: string, replaced: number) => {
    const states = conditionStates();
    const dot = typed.indexOf(".");
    const choices =
      dot >= 0
        ? (states.get(typed.slice(0, dot)) ?? []).map((state) => ({ label: state, length: replaced - dot - 1 }))
        : [...states].flatMap(([group, list]) => list.map((state) => ({ label: `${group}.${state}`, length: replaced })));
    for (const { label, length } of choices) {
      add({
        label,
        kind: CompletionItemKind.EnumMember,
        detail: key,
        documentation: docs(key),
        textEdit: { range: replaceRange(length), newText: label },
      });
    }
    return items;
  };
  const labelsOf = (from: typeof images) => new Set(from.flatMap((image) => [...morphImageLabels(image.vocabulary)]));
  const items: CompletionItem[] = [];
  const add = (item: CompletionItem) => {
    if (!items.some((existing) => existing.label === item.label)) items.push(item);
  };
  const inPaint = path[0] === "paints";
  const docs = (name: string) => {
    const scoped = path[0] === "paints" || path[0] === "clips" || path[0] === "replay" ? own(MORPH_FIELD_DOCS, `${path[0]}.${name}`) : undefined;
    const doc = scoped ?? own(MORPH_FIELD_DOCS, name);
    return doc ? { kind: MarkupKind.Markdown, value: doc } : undefined;
  };
  const replaceRange = (length: number) => ({
    start: { line: position.line, character: position.character - length },
    end: position,
  });

  const scalar = /^\s*([\w-]+)\s*=\s*(\S*)$/.exec(before);
  if (scalar && before.endsWith("=")) {
    const spaced = getMorphCompletions(
      (line) => (line === position.line ? `${before} ` : getLineText(line)),
      block,
      program,
      { line: position.line, character: position.character + 1 },
      braces && braces.entry != null
        ? { ...braces, entry: `${braces.entry} ` }
        : braces,
    );
    return (spaced ?? []).map((item) =>
      item.textEdit && "range" in item.textEdit
        ? {
            ...item,
            textEdit: {
              range: { start: position, end: position },
              newText: ` ${item.textEdit.newText}`,
            },
          }
        : item,
    );
  }
  if (scalar) {
    const [, key, typed] = scalar as unknown as [string, string, string];
    if (!/^[\w.-]*$/.test(typed)) return [];
    if (key === "state" && container) {
      const dot = typed.lastIndexOf(".");
      const group = dot >= 0 ? typed.slice(0, dot) : container;
      const partial = dot >= 0 ? typed.slice(dot + 1) : typed;
      const having = candidates.filter((image) => own(image.vocabulary.groups, group));
      const states = new Set(having.flatMap((image) => image.vocabulary.groups[group]!.options));
      const pool = changeKeyframes ? having : candidates;
      for (const state of states) {
        const covering = having.filter((image) =>
          groupHasState(image.vocabulary, group, state),
        );
        const everywhere = covering.length === pool.length;
        const scope = changeKeyframes ? `images with ${group}` : "images";
        const detail = everywhere
          ? `${group} state in every ${changeKeyframes ? `image with ${group}` : "candidate image"}`
          : `${group} state in ${covering.length} of ${pool.length} candidate ${scope}: ${covering.map((c) => c.name).join(", ")}`;
        add({
          label: state,
          kind: CompletionItemKind.EnumMember,
          detail,
          labelDetails: {
            description: everywhere
              ? `all ${scope}`
              : `${covering.length} of ${pool.length} ${scope}`,
          },
          textEdit: { range: replaceRange(partial.length), newText: state },
        });
      }
      return items;
    }
    if (path.length === 0 && CONDITION_KEYS.has(key)) return conditionChoices(key, typed, typed.length);
    if (inPaint && (key === "state" || key === "when")) {
      const dot = typed.indexOf(".");
      const states = new Map<string, string[]>();
      if (key === "state") {
        const start = keyframeStruct ? morphRequirements(keyframeStruct).start : new Map<string, string>();
        for (const [group, list] of named) states.set(group, list.filter((state) => state !== start.get(group)));
      } else {
        for (const image of candidates) {
          for (const [group, { options }] of Object.entries(image.vocabulary.groups)) {
            if (driven.has(group)) continue;
            states.set(group, [...new Set([...(states.get(group) ?? []), ...options])]);
          }
        }
      }
      const choices =
        dot >= 0
          ? (states.get(typed.slice(0, dot)) ?? []).map((state) => ({ label: state, length: typed.length - dot - 1 }))
          : [...states].flatMap(([group, list]) => list.map((s) => ({ label: `${group}.${s}`, length: typed.length })));
      for (const { label, length } of choices) {
        add({
          label,
          kind: CompletionItemKind.EnumMember,
          detail: key,
          documentation: docs(key),
          textEdit: { range: replaceRange(length), newText: label },
        });
      }
      return items;
    }
    const policyPlace = path.length === 0 || (path[0] === "layers" && path.length === 2);
    if (key === "partner" && path[0] === "layers" && path.length === 2) {
      for (const label of labelsOf(labelImages)) {
        add({
          label,
          kind: CompletionItemKind.EnumMember,
          detail: "layer label",
          documentation: docs("partner"),
          textEdit: { range: replaceRange(typed.length), newText: label },
        });
      }
      return items;
    }
    if (key === "depth" && policyPlace) {
      const dot = typed.indexOf(".");
      const choices =
        dot >= 0
          ? (named.get(typed.slice(0, dot)) ?? []).map((state) => ({ label: state, length: typed.length - dot - 1 }))
          : [MORPH_DEPTH_REST, ...[...named].flatMap(([group, states]) => states.map((s) => `${group}.${s}`))].map(
              (label) => ({ label, length: typed.length }),
            );
      for (const { label, length } of choices) {
        add({
          label,
          kind: CompletionItemKind.EnumMember,
          detail: "depth",
          documentation: docs("depth"),
          textEdit: { range: replaceRange(length), newText: label },
        });
      }
      return items;
    }
    const choices = own(VALUE_CHOICES, key);
    if (choices) {
      for (const choice of choices) {
        add({
          label: choice,
          kind: CompletionItemKind.EnumMember,
          detail: key,
          documentation: docs(key),
          textEdit: { range: replaceRange(typed.length), newText: choice },
        });
      }
      if (key === "easing") {
        for (const fn of EASING_FUNCTIONS) {
          add({
            label: fn.label,
            kind: CompletionItemKind.Function,
            detail: "easing",
            insertTextFormat: InsertTextFormat.Snippet,
            textEdit: { range: replaceRange(typed.length), newText: fn.insert },
          });
        }
      }
      return items;
    }
    return [];
  }

  const keyMatch = /^\s*([\w.%-]*)$/.exec(before);
  if (!keyMatch) return [];
  const typed = keyMatch[1]!;
  const labels = labelsOf(labelImages);
  const snippet = (suffix: string) =>
    suffix.includes("$0") ? { insertTextFormat: InsertTextFormat.Snippet } : {};
  const addField = (name: string) => {
    const container = CONTAINER_KEYS.has(name);
    add({
      label: name,
      kind: CompletionItemKind.Property,
      documentation: docs(name),
      textEdit: {
        range: replaceRange(typed.length),
        newText: container ? `${name}${containerSuffix}` : `${name} = `,
      },
      ...(container ? snippet(containerSuffix) : {}),
      command: container
        ? undefined
        : { title: "Suggest", command: "editor.action.triggerSuggest" },
    });
  };
  const addLabel = (label: string, suffix: string, detail: string) =>
    add({
      label,
      kind: CompletionItemKind.EnumMember,
      detail,
      textEdit: { range: replaceRange(typed.length), newText: `${label}${suffix}` },
      ...snippet(suffix),
    });

  const [first, second, third, fourth] = path;
  if (path.length === 0) {
    MORPH_ROOT_FIELDS.forEach(addField);
  } else if (first !== undefined && CONDITION_KEYS.has(first) && (path.length === 1 || (path.length === 2 && second === "-"))) {
    return conditionChoices(first, typed, typed.length);
  } else if (first === "rest" && path.length === 1) {
    for (const group of named.keys()) addLabel(group, containerSuffix, "attribute group");
  } else if (first === "rest" && path.length === 2) {
    addField("state");
  } else if (first === "timing" && path.length === 1) {
    MORPH_TIMING_FIELDS.forEach(addField);
  } else if (first === "replay" && (path.length === 1 || (path.length === 2 && second === "-"))) {
    MORPH_REPLAY_FIELDS.forEach(addField);
  } else if (first === "layers" && path.length === 1) {
    for (const label of labels) addLabel(label, containerSuffix, "layer label");
  } else if (first === "layers" && path.length === 2) {
    MORPH_POLICY_FIELDS.forEach(addField);
    MORPH_LAYER_FIELDS.forEach(addField);
  } else if (first === "layers" && third === "partner" && (path.length === 3 || (path.length === 4 && fourth === "-"))) {
    for (const label of labels) addLabel(label, "", "layer label");
  } else if (first === "keyframes" && path.length === 1) {
    for (const position of KEYFRAME_POSITIONS) {
      add({
        label: position,
        kind: CompletionItemKind.Keyword,
        detail: "keyframe position",
        textEdit: {
          range: replaceRange(typed.length),
          newText: `${position}${containerSuffix}`,
        },
        ...snippet(containerSuffix),
      });
    }
  } else if (
    first === "keyframes" &&
    path.length === 2
  ) {
    if (second === "-" && !changeKeyframes) addField("offset");
    const groups = new Set(
      (candidates.length > 0 ? candidates : images).flatMap((image) =>
        Object.keys(image.vocabulary.groups),
      ),
    );
    for (const group of groups) if (group !== "offset") addLabel(group, containerSuffix, "attribute group");
    if (!changeKeyframes) for (const label of labels) if (label !== "offset") addLabel(label, containerSuffix, "layer label");
  } else if (first === "keyframes" && path.length === 3) {
    if (changeKeyframes) addField("state");
    else MORPH_CONTAINER_FIELDS.forEach(addField);
  } else if (first === "clips" && (path.length === 1 || (path.length === 2 && second === "-"))) {
    MORPH_CLIP_FIELDS.forEach(addField);
  } else if (
    first === "clips" &&
    second === "-" &&
    (third === "between" || third === "targets") &&
    (path.length === 3 || fourth === "-")
  ) {
    for (const label of labels) addLabel(label, "", "layer label");
  } else if (first === "paints" && (path.length === 1 || (path.length === 2 && second === "-"))) {
    MORPH_PAINT_FIELDS.forEach(addField);
  } else if (first === "paints" && second === "-" && third === "targets" && (path.length === 3 || fourth === "-")) {
    for (const label of labels) addLabel(label, "", "layer label");
  } else {
    return [];
  }
  return items;
}
