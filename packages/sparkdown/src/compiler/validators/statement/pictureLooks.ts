import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { resolveAttributes, type AttributeVocabulary } from "../../../attributes";
import { shownLook, shownLookStruct } from "../../../morph/channel";
import { resolvePictureLook } from "../../../morph/look";
import { MORPH_PICK_NONE, type MorphProgramChannel } from "../../../morph/types";
import type { Reference } from "../../documents/annotators/ReferenceAnnotator";
import { publishedDataField, wordedCode, wordedText, wordingOfReport } from "../../diagnostics/wordedDiagnostics";
import { DiagnosticSeverity, type PlainText, type Worded } from "../../types/diagnosticTypes";
import { defineHeader, headerKindNode } from "../../syntax/defineSyntax";
import { resolveImageAttributes } from "../../syntax/imageResolution";
import { getContextEntry } from "../../syntax/contextEntries";
import { getTypedImageEntry } from "../../syntax/imageResolution";
import type {
  AnnotationItem,
  DerivedTable,
  GroupValidator,
  NodeView,
  Outcome,
  ProjectCheck,
  ProjectOutcome,
  ProjectReadView,
  StatementValidator,
} from "../contracts";
import { MORPH_CHANNEL_PRESENT, sameJson } from "../inputTables";
import { contextRecord, morphChannelRecord } from "../projectRecords";

type Context = { [type: string]: { [name: string]: any } };

const PICTURE_TYPES: readonly string[] = ["image", "filteredimage", "layeredimage"];

const ZERO = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

const morphChannelOf = (read: ProjectReadView): MorphProgramChannel | undefined =>
  read.get(MORPH_CHANNEL_PRESENT, "") ? morphChannelRecord(read) : undefined;

const pictureTypeOf = (read: ProjectReadView, name: string): string | undefined => {
  const type = ["filteredimage", "layeredimage", "image"].find((candidate) => read.entry(candidate, name) != null);
  return type && read.entry(type, name) ? type : undefined;
};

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
  if (image?.$type === "layeredimage") {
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

type PictureFinding = {
  pose?: readonly [morph: string, group: string, rest: string, choice: string];
  token?: string;
  related?: { uri: string; message?: PlainText };
} & Worded<{ severity: DiagnosticSeverity; message: PlainText }>;

interface ShownMorphs {
  root: readonly [type: string, name: string];
  shown: Readonly<Record<string, string>>;
  morphs: readonly { name: string; pose: Readonly<Record<string, string>> }[];
}

interface PictureLook {
  looks: readonly ShownMorphs[];
  findings: readonly PictureFinding[];
}

export type PictureKey = readonly [type: string, name: string];

export type PictureLookKey = readonly [type: string, name: string, written: readonly string[]];

const NO_LOOK: PictureLook = Object.freeze({ looks: Object.freeze([]), findings: Object.freeze([]) });

const pictureLook = (context: Context, morphs: MorphProgramChannel | undefined, struct: any): PictureLook => {
  const picture = resolvePictureLook(context, morphs, struct, { pick: MORPH_PICK_NONE });
  const look = picture.root && !picture.plays ? undefined : shownLook(context, morphs, struct, undefined, MORPH_PICK_NONE);
  const resolved = resolveImageAttributes(context, shownLookStruct(struct, look?.attributes ?? []));
  const layered = resolveImageAttributes(context, struct).image?.$type === "layeredimage";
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
  const findings: PictureFinding[] = [];
  const emitted = new Set<string>();
  for (const diagnostic of resolved.diagnostics) {
    if (resolved.vocabulary?.diagnostics.includes(diagnostic)) continue;
    const key = JSON.stringify([wordedCode(diagnostic), diagnostic.path, wordedText(diagnostic)]);
    if (emitted.has(key)) continue;
    emitted.add(key);
    const artwork = artworkUri(context, resolved.image, diagnostic.path, resolved.vocabulary);
    findings.push({
      ...(diagnostic.report ? { report: diagnostic.report } : { severity: severityOf(diagnostic.severity), message: diagnostic.message }),
      ...(artwork
        ? { related: { uri: artwork, message: diagnostic.path ? "Artwork layer hierarchy: " + diagnostic.path : "Source artwork for this selection" } }
        : {}),
    });
  }
  return {
    looks: looks.flatMap((shown) =>
      typeof shown.image?.$type === "string" && typeof shown.image?.$name === "string"
        ? [
            {
              root: [shown.image.$type, shown.image.$name] as const,
              shown: { ...shown.shown },
              morphs: shown.morphs.map(({ name, pose }) => ({ name, pose: { ...pose } })),
            },
          ]
        : [],
    ),
    findings,
  };
};

export const PICTURE_LOOK: DerivedTable<PictureKey, PictureLook> = {
  name: "pictureLook",
  compute: ([type, name], read) => {
    const struct = read.entry(type, name);
    return struct ? pictureLook(contextRecord(read), morphChannelOf(read), struct) : NO_LOOK;
  },
  equal: sameJson,
};

export const PICTURE_LOOK_FINDINGS: DerivedTable<PictureLookKey, readonly PictureFinding[]> = {
  name: "pictureLookFindings",
  compute: ([type, name, written], read) => {
    const { looks, findings } = read.get(PICTURE_LOOK, [type, name]);
    if (written.length === 0 || looks.length === 0) return findings;
    const context = contextRecord(read);
    const posed: PictureFinding[] = [];
    for (const shown of looks) {
      const image = getTypedImageEntry(context, shown.root[0], shown.root[1]);
      const vocabulary = image ? resolveImageAttributes(context, image, { visibility: false }).vocabulary : undefined;
      if (!vocabulary) continue;
      const chosen = resolveAttributes(vocabulary, [...written]).selection;
      for (const { name: morph, pose } of shown.morphs) {
        for (const [group, rest] of Object.entries(pose)) {
          const choice = Object.hasOwn(chosen, group) ? chosen[group]! : undefined;
          if (choice === undefined || shown.shown[group] !== rest || choice === rest) continue;
          const token = written.find((attribute) => resolveAttributes(vocabulary, [attribute]).selection[group] === choice);
          posed.push({
            pose: [morph, group, rest, choice],
            ...(token === undefined ? {} : { token }),
            severity: DiagnosticSeverity.Warning,
            message: `\`${morph}\` plays on this look and rests its \`${group}\` on \`${rest}\`, so \`${group}.${choice}\` does not show. Add \`${group}.${choice}\` to \`${morph}\`'s \`unless\` to keep \`${morph}\` off looks that choose it, or route those looks to a morph that rests on it with that morph's \`when\`.`,
          });
        }
      }
    }
    return posed.length === 0 ? findings : [...posed, ...findings];
  },
  equal: sameJson,
};

const pictureOutcomes = (read: ProjectReadView, key: PictureLookKey, from: number, to: number, text: string): Outcome[] => {
  const outcomes: Outcome[] = [];
  const warned = new Set<string>();
  for (const finding of read.get(PICTURE_LOOK_FINDINGS, key)) {
    const { pose, token, related } = finding;
    let start = from;
    let end = to;
    if (pose) {
      const at = token === undefined ? -1 : tokenOffset(text, token);
      if (at >= 0) {
        start = from + at;
        end = start + token!.length;
      }
      const seen = JSON.stringify([start, end, ...pose]);
      if (warned.has(seen)) continue;
      warned.add(seen);
    }
    outcomes.push({
      kind: "diagnostic",
      from: start,
      to: end,
      ...(finding.report ? { report: finding.report } : { code: "", severity: finding.severity, message: { kind: "markdown", value: finding.message } }),
      ...(related ? { relatedInformation: [{ location: { uri: related.uri, range: ZERO }, message: related.message }] } : {}),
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
    if (reference.look !== undefined && pictureTypeOf(read, reference.look)) return [];
    for (const selector of selectors) {
      if (!isPictureSelector(selector)) continue;
      const type = pictureTypeOf(read, selector.name!);
      if (!type) continue;
      const written = item.written
        .split(":")
        .slice(1)
        .map((part) => part.trim())
        .filter(Boolean);
      return pictureOutcomes(read, [type, selector.name!, written], item.from, item.to, item.written);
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

export const PICTURE_DEFINES: StatementValidator<NodeView, PictureCycleFact> = {
  name: "picture-defines",
  items: { nodes: ["LuauDefine"] },
  check(define, read, emit) {
    const header = defineHeader(define) as NodeView | null;
    const node = header && getDescendent("LuauDefineName", header);
    if (!header || !node) return [];
    const typeNode = headerKindNode(header) as NodeView | null;
    const type = typeNode ? typeNode.text().trim() : "";
    if (!PICTURE_TYPES.includes(type)) return [];
    const name = node.text();
    const struct = read.entry(type, name);
    if (!struct) return [];
    const context = contextRecord(read);
    if (type === "filteredimage") {
      const cycle = resolveImageAttributes(context, struct, { visibility: false }).cycle;
      if (cycle?.length && cycle.includes(struct)) {
        const names = cycle.map((member) => String(member.$name));
        emit(`cycle\u0000${[...names].sort().join("\u0000")}`, { name, cycle: names, from: node.from, to: node.to });
      }
    }
    const attributes = Array.isArray(struct.attributes)
      ? struct.attributes.filter((attribute: unknown): attribute is string => typeof attribute === "string")
      : [];
    return pictureOutcomes(read, [type, name, attributes], node.from, node.to, name);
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
            "Circular filteredimage chain: " +
            loop.map((member) => "`" + member + "`").join(" → ") +
            ". A chain must end at an image or a layeredimage.",
        },
      },
    ];
  },
};

export const PICTURE_VOCABULARY: ProjectCheck<string> = {
  name: "picture-vocabulary",
  keys: (read) => [...new Set([...read.names("image"), ...read.names("layeredimage")])],
  check(name, read) {
    const picture = read.entry("layeredimage", name) ?? read.entry("image", name);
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
        ...(diagnostic.report ? { ...wordingOfReport(diagnostic.report), ...publishedDataField(undefined, diagnostic.report) } : { code: "", severity: severityOf(diagnostic.severity) }),
        message: {
          kind: "markdown",
          value:
            wordedText(diagnostic) +
            (diagnostic.path && resolved.image?.$type !== "layeredimage" ? " (Layer hierarchy: " + diagnostic.path + ".)" : ""),
        },
      });
    }
    return outcomes;
  },
};
