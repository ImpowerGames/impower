import { resolveAttributes, type AttributeVocabulary } from "../../../attributes";
import { shownLook, shownLookStruct } from "../../../morph/channel";
import { resolvePictureLook } from "../../../morph/look";
import { MORPH_PICK_NONE, type MorphProgramChannel } from "../../../morph/types";
import type { Reference } from "../../classes/annotators/ReferenceAnnotator";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { defineHeader, headerTypeNode } from "../../utils/defineParts";
import { resolveImageAttributes } from "../../utils/filterImage";
import { getContextEntry } from "../../utils/getContextEntry";
import type {
  AnnotationItem,
  GroupValidator,
  NodeView,
  Outcome,
  ProjectCheck,
  ProjectOutcome,
  ProjectReadView,
  StatementValidator,
} from "../contracts";
import { MORPH_CHANNEL_PRESENT } from "../inputTables";
import { contextRecord, morphChannelRecord } from "../projectRecords";

type Context = { [type: string]: { [name: string]: any } };

const PICTURE_TYPES: readonly string[] = ["image", "filtered_image", "layered_image"];

const ZERO = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

export const morphChannelOf = (read: ProjectReadView): MorphProgramChannel | undefined =>
  read.get(MORPH_CHANNEL_PRESENT, "") ? morphChannelRecord(read) : undefined;

const pictureNamed = (read: ProjectReadView, name: string): any =>
  read.entry("filtered_image", name) ?? read.entry("layered_image", name) ?? read.entry("image", name);

const tokenOffset = (text: string, token: string): number => {
  const isTokenChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_.-]/.test(c);
  let found = -1;
  for (let at = text.indexOf(token); at >= 0; at = text.indexOf(token, at + 1)) {
    if (!isTokenChar(text[at - 1]) && !isTokenChar(text[at + token.length])) {
      found = at;
    }
  }
  return found;
};

const assetUnder = (image: any, path: string, vocabulary?: AttributeVocabulary): any => {
  if (!vocabulary) return undefined;
  const parents = new Map(vocabulary.layers.map((layer) => [layer.key, layer.parent]));
  for (const layer of vocabulary.layers) {
    if (!Object.hasOwn(image.assets ?? {}, layer.key)) continue;
    const seen = new Set<string>();
    for (let key: string | undefined = layer.key; key !== undefined && !seen.has(key); key = parents.get(key)) {
      if (key === path) return image.assets[layer.key];
      seen.add(key);
    }
  }
  return undefined;
};

const artworkUri = (context: Context, image: any, path?: string, vocabulary?: AttributeVocabulary): string | undefined => {
  if (image?.$type === "layered_image") {
    const reference: any =
      image.assets?.[path ?? "0"] ??
      (path === undefined ? undefined : assetUnder(image, path, vocabulary)) ??
      Object.values(image.assets ?? {})[0];
    const source = reference?.$name ? getContextEntry(context, "image", reference.$name) : undefined;
    if (source?.uri) return source.uri;
  }
  return image?.uri;
};

const severityOf = (severity: "warning" | "error") =>
  severity === "error" ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning;

const pictureOutcomes = (
  context: Context,
  morphs: MorphProgramChannel | undefined,
  struct: any,
  from: number,
  to: number,
  written: readonly string[],
  text: string,
): Outcome[] => {
  const outcomes: Outcome[] = [];
  const picture = resolvePictureLook(context, morphs, struct, { pick: MORPH_PICK_NONE });
  const look = picture.root && !picture.plays ? undefined : shownLook(context, morphs, struct, undefined, MORPH_PICK_NONE);
  const resolved = resolveImageAttributes(context, shownLookStruct(struct, look?.attributes ?? []));
  const layered = resolveImageAttributes(context, struct).image?.$type === "layered_image";
  const looks = layered
    ? [
        ...(picture.plays && look ? [look] : []),
        ...picture.layers.flatMap((layer) => {
          const layerLook = layer.struct ? shownLook(context, morphs, layer.struct, undefined, MORPH_PICK_NONE) : undefined;
          return layerLook ? [layerLook] : [];
        }),
      ]
    : look
      ? [look]
      : [];
  const warned = new Set<string>();
  for (const shown of written.length > 0 ? looks : []) {
    const chosen = resolveAttributes(shown.vocabulary, [...written]).selection;
    for (const { name, pose } of shown.morphs) {
      for (const [group, rest] of Object.entries(pose)) {
        const choice = Object.hasOwn(chosen, group) ? chosen[group]! : undefined;
        if (choice === undefined || shown.shown[group] !== rest || choice === rest) continue;
        const token = written.find((attribute) => resolveAttributes(shown.vocabulary, [attribute]).selection[group] === choice);
        const at = token === undefined ? -1 : tokenOffset(text, token);
        const start = at >= 0 ? from + at : from;
        const end = at >= 0 ? start + token!.length : to;
        const key = JSON.stringify([start, end, name, group, rest, choice]);
        if (warned.has(key)) continue;
        warned.add(key);
        outcomes.push({
          kind: "diagnostic",
          from: start,
          to: end,
          code: "",
          severity: DiagnosticSeverity.Warning,
          message: {
            kind: "markdown",
            value: `\`${name}\` plays on this look and rests its \`${group}\` on \`${rest}\`, so \`${group}.${choice}\` does not show. Add \`${group}.${choice}\` to \`${name}\`'s \`unless\` to keep \`${name}\` off looks that choose it, or route those looks to a morph that rests on it with that morph's \`when\`.`,
          },
        });
      }
    }
  }
  const emitted = new Set<string>();
  for (const diagnostic of resolved.diagnostics) {
    if (resolved.vocabulary?.diagnostics.includes(diagnostic)) continue;
    const key = JSON.stringify([diagnostic.code, diagnostic.path, diagnostic.message]);
    if (emitted.has(key)) continue;
    emitted.add(key);
    const artwork = artworkUri(context, resolved.image, diagnostic.path, resolved.vocabulary);
    outcomes.push({
      kind: "diagnostic",
      from,
      to,
      code: "",
      severity: severityOf(diagnostic.severity),
      message: { kind: "markdown", value: diagnostic.message },
      ...(artwork
        ? {
            relatedInformation: [
              {
                location: { uri: artwork, range: ZERO },
                message: diagnostic.path ? "Artwork layer hierarchy: " + diagnostic.path : "Source artwork for this selection",
              },
            ],
          }
        : {}),
    });
  }
  return outcomes;
};

const isPictureSelector = (selector: { name?: string; types?: string[] }) =>
  !!selector.name && !!selector.types?.some((type) => PICTURE_TYPES.includes(type));

export const PICTURE_REFERENCES: StatementValidator<AnnotationItem<Reference>> = {
  name: "picture-references",
  items: { annotations: "references" },
  check(item, read) {
    const reference = item.value;
    const selectors = reference.selectors ?? [];
    if (!selectors.some(isPictureSelector)) return [];
    if (reference.look !== undefined && pictureNamed(read, reference.look)) return [];
    for (const selector of selectors) {
      if (!isPictureSelector(selector)) continue;
      const struct = pictureNamed(read, selector.name!);
      if (!struct) continue;
      const written = item.written
        .split(":")
        .slice(1)
        .map((part) => part.trim())
        .filter(Boolean);
      return pictureOutcomes(contextRecord(read), morphChannelOf(read), struct, item.from, item.to, written, item.written);
    }
    return [];
  },
};

export interface PictureCycleFact {
  name: string;
  cycle: readonly string[];
  from: number;
  to: number;
}

const descendantNamed = (node: NodeView, name: string): NodeView | null => {
  for (const child of node.children()) {
    if (child.name === name) return child;
    const found = descendantNamed(child, name);
    if (found) return found;
  }
  return null;
};

export const PICTURE_DEFINES: StatementValidator<NodeView, PictureCycleFact> = {
  name: "picture-defines",
  items: { nodes: ["LuauDefine"] },
  check(define, read, emit) {
    const header = defineHeader(define) as NodeView | null;
    const node = header && descendantNamed(header, "LuauDefineName");
    if (!header || !node) return [];
    const typeNode = headerTypeNode(header) as NodeView | null;
    const type = typeNode ? typeNode.text().trim() : "";
    if (!PICTURE_TYPES.includes(type)) return [];
    const name = node.text();
    const struct = read.entry(type, name);
    if (!struct) return [];
    const context = contextRecord(read);
    if (type === "filtered_image") {
      const cycle = resolveImageAttributes(context, struct, { visibility: false }).cycle;
      if (cycle?.length && cycle.includes(struct)) {
        const names = cycle.map((member) => String(member.$name));
        emit(`cycle\u0000${[...names].sort().join("\u0000")}`, { name, cycle: names, from: node.from, to: node.to });
      }
    }
    const attributes = Array.isArray(struct.attributes)
      ? struct.attributes.filter((attribute: unknown): attribute is string => typeof attribute === "string")
      : [];
    return pictureOutcomes(context, morphChannelOf(read), struct, node.from, node.to, attributes, name);
  },
};

export const PICTURE_CYCLES: GroupValidator<PictureCycleFact> = {
  name: "picture-cycles",
  facts: PICTURE_DEFINES,
  check(_key, facts) {
    const last = facts.length - 1;
    const closing = facts[last]!;
    const loop = [...closing.cycle, closing.cycle[0]!];
    return [
      {
        kind: "diagnostic",
        fact: last,
        from: closing.from,
        to: closing.to,
        code: "",
        severity: DiagnosticSeverity.Error,
        message: {
          kind: "markdown",
          value:
            "Circular filtered_image chain: " +
            loop.map((member) => "`" + member + "`").join(" → ") +
            ". A chain must end at an image or a layered_image.",
        },
      },
    ];
  },
};

export const PICTURE_VOCABULARY: ProjectCheck<string> = {
  name: "picture-vocabulary",
  keys: (read) => [...new Set([...read.names("image"), ...read.names("layered_image")])],
  check(name, read) {
    const picture = read.entry("layered_image", name) ?? read.entry("image", name);
    if (!picture) return [];
    const context = contextRecord(read);
    const resolved = resolveImageAttributes(context, picture);
    const outcomes: ProjectOutcome[] = [];
    for (const diagnostic of resolved.vocabulary?.diagnostics ?? []) {
      const uri = artworkUri(context, resolved.image, diagnostic.path, resolved.vocabulary);
      if (!uri) continue;
      outcomes.push({
        kind: "diagnostic",
        place: { uri },
        from: 0,
        to: 0,
        code: "",
        severity: severityOf(diagnostic.severity),
        message: {
          kind: "markdown",
          value:
            diagnostic.message +
            (diagnostic.path && resolved.image?.$type !== "layered_image" ? " (Layer hierarchy: " + diagnostic.path + ".)" : ""),
        },
      });
    }
    return outcomes;
  },
};
