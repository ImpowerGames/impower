import type { AttributeSelection, AttributeVocabulary } from "../attributes";
import {
  bindLook,
  bindVariant,
  drawsEveryState,
  lookChoices,
  morphImages,
  morphRequirements,
  poseSelection,
  requirementsKey,
  selectionKey,
  type MorphRequirements,
} from "../compiler/morph/bindMorph";
import { morphChangePoses, parseMorphConditions } from "../compiler/morph/morphSchema";
import { resolveChain, resolveImageAttributes } from "../compiler/syntax/imageResolution";
import { CONTEXT_ENTRY_READER, getContextEntry } from "../compiler/syntax/contextEntries";
import { resolveImageReference } from "../compiler/syntax/imageResolution";
import { buildFilteredSrc, serializeImageFilterParam } from "../filters/filteredSvg";
import { hashText } from "./hash";
import { layeredMorphArtwork, layeredSizeCheck, layeredSizeWarnings, type LayeredSizeCheck, type LayeredSizeWarning } from "./layered";
import { own, table } from "./own";
import { buildMorphRecipe, morphOverlaps, morphRestPose, parseMorphRecipe, recipeAsMorph, serializeMorphRecipe } from "./recipe";
import { MORPH_BAKE_FORMAT, MORPH_PICK_NONE, type MorphChangePoses, type MorphConditions, type MorphProgramChannel, type MorphRecipe, type MorphRef } from "./types";

type Context = { [type: string]: { [name: string]: any } };

const dataHashes = new WeakMap<object, { data: string; hash: string }>();
const sourceToken = (image: any): string | undefined => {
  const data = image?.data;
  if (typeof data === "string" && data) {
    const memo = dataHashes.get(image);
    if (memo && memo.data === data) return `data:${memo.hash}`;
    const hash = hashText(data);
    dataHashes.set(image, { data, hash });
    return `data:${hash}`;
  }
  const src = image?.src;
  return typeof src === "string" && src ? `src:${src}` : undefined;
};

const layeredToken = (context: Context | undefined, image: any): string | undefined => {
  const artwork = layeredMorphArtwork(context, image);
  if (!artwork) return undefined;
  const sources = artwork.files.map((file) => sourceToken(file.struct) ?? `src:${file.src}`);
  return `layered:${hashText(JSON.stringify([artwork.text, sources]))}`;
};

const startsEveryGroup =(requirements: MorphRequirements): boolean =>
  [...requirements.groups.keys()].every((group) => requirements.start.has(group));

const canonicalSelection =(selection: Record<string, string>): string =>
  serializeImageFilterParam(selection) ??
  JSON.stringify(Object.fromEntries(Object.entries(selection).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));

interface MorphMember {
  recipe: MorphRecipe;
  text: string;
  groups: string[];
  change?: true;
}

export const morphSourceToken = (context: Context | undefined, image: any): string | undefined =>
  image?.$type === "layeredimage" ? layeredToken(context, image) : sourceToken(image);

function makeRef(
  token: string,
  members: readonly MorphMember[],
  imageName: string,
  image: any,
  selection: Record<string, string>,
): MorphRef {
  const canonical = canonicalSelection(selection);
  const texts = members.map((member) => member.text);
  const key = hashText(JSON.stringify([MORPH_BAKE_FORMAT, token, canonical, ...texts]));
  const ref: MorphRef = {
    morphs: members.map((member) => member.recipe.name),
    key,
    image: imageName,
    selection: canonical,
    groups: members.flatMap((member) => member.groups),
  };
  if (image?.$type === "layeredimage") {
    ref.layered = true;
  }
  const changes = members.filter((member) => member.change);
  if (changes.length > 0) {
    ref.recipes = Object.fromEntries(changes.map((member) => [member.recipe.name, member.text]));
    ref.source = token;
  }
  if (image?.$type === "image" && !image.data) {
    const filtered = buildFilteredSrc(image, selection);
    if (filtered?.includes("attributes=")) {
      ref.src = `${filtered}${texts.map((text) => `&morph=${encodeURIComponent(text)}`).join("")}&key=${key}`;
    }
  }
  return ref;
}

export interface MorphChoice<T> {
  chosen: T[];
  ambiguous: string[][];
}

export function chooseSpeechMorphs<T extends { name: string; groups: readonly string[] }>(
  members: readonly T[],
  speech: MorphProgramChannel["speech"],
  pick: string | undefined,
): MorphChoice<T> {
  const isSpeech = (member: T) => own(speech, member.name) !== undefined;
  const chosen = members.filter((member) => !isSpeech(member));
  const ambiguous: string[][] = [];
  if (pick === MORPH_PICK_NONE) return { chosen, ambiguous };
  const pending = members.filter(isSpeech);
  while (pending.length > 0) {
    const cluster = [pending.shift()!];
    for (let i = 0; i < cluster.length; i += 1) {
      for (let j = pending.length - 1; j >= 0; j -= 1) {
        if (pending[j]!.groups.some((group) => cluster[i]!.groups.includes(group))) cluster.push(...pending.splice(j, 1));
      }
    }
    const defaults = cluster.filter((member) => own(speech, member.name)?.default);
    const one =
      cluster.length === 1
        ? cluster[0]
        : (cluster.find((member) => member.name === pick) ?? (defaults.length === 1 ? defaults[0] : undefined));
    if (one) chosen.push(one);
    else ambiguous.push(cluster.map((member) => member.name).sort());
  }
  return { chosen: ambiguous.length > 0 ? [] : chosen, ambiguous };
}

const choiceMembers = (members: readonly MorphMember[]) => members.map((member) => ({ ...member, name: member.recipe.name }));

function makeRefs(
  token: string | undefined,
  members: readonly MorphMember[],
  imageName: string,
  image: any,
  selection: Record<string, string>,
): MorphRef[] {
  if (!token || members.length === 0) return [];
  const sorted = [...members].sort((a, b) => (a.recipe.name < b.recipe.name ? -1 : a.recipe.name > b.recipe.name ? 1 : 0));
  const sets = morphOverlaps(sorted.map((member) => member.recipe)).length ? sorted.map((member) => [member]) : [sorted];
  return sets.map((set) => makeRef(token, set, imageName, image, selection));
}

interface BoundMember {
  member: MorphMember;
  requirements: MorphRequirements;
  key: string;
}

interface BoundLook {
  selection: AttributeSelection;
  playing: ReadonlySet<BoundMember>;
  refs?: VariantRefs;
}

interface BoundPicture {
  name: string;
  type: "image" | "layeredimage";
  struct: any;
  vocabulary: AttributeVocabulary;
  fitting: BoundMember[];
  token: string | undefined;
  sizes: LayeredSizeCheck | undefined;
  looks: Map<string, BoundLook>;
}

interface ShownVariant {
  name: string;
  key: string;
  look: BoundLook;
}

interface MaterializedMorphs {
  channel: MorphProgramChannel;
  warnings: LayeredSizeWarning[];
  imageSizeRequests: string[];
}

interface ImpliedRow {
  name: string;
  struct: any;
  image: any;
  key: string;
  reads: readonly (readonly [type: string, name: string, value: unknown])[];
}

interface ImpliedRows {
  filtered: unknown;
  tables: ReadonlyMap<string, unknown>;
  rows: readonly ImpliedRow[];
  byName: ReadonlyMap<string, ImpliedRow>;
}

export interface MorphChannelBase {
  head: Omit<MorphProgramChannel, "variants" | "picks">;
  members: BoundMember[];
  pictures: BoundPicture[];
  results: { shown: ShownVariant[][]; result: MaterializedMorphs }[];
  implied?: ImpliedRows[];
}

export const keepCompiledAndLatest = <T>(kept: readonly T[], used: T, previewing: boolean): T[] => {
  const compiled = kept[0];
  if (compiled === used) return [...kept];
  return previewing && compiled !== undefined ? [compiled, used] : [used, ...kept.filter((entry) => entry !== used)].slice(0, 2);
};

export interface MorphChannelResult extends MaterializedMorphs {
  evaluatedLooks: number;
  reusedLooks: number;
  evaluatedRows: number;
  reusedRows: number;
}

export function prepareMorphChannelBase(
  morphs: ReadonlyMap<string, Record<string, unknown>>,
  context: Context,
): MorphChannelBase {
  const head: MorphChannelBase["head"] = { recipes: table() };
  const members: BoundMember[] = [];
  for (const [name, effective] of morphs) {
    const recipe = buildMorphRecipe(name, effective);
    const text = serializeMorphRecipe(recipe);
    head.recipes[name] = text;
    const conditions = conditionsOf(effective);
    if (conditions) (head.conditions ??= table())[name] = conditions;
    const timing = effective["timing"];
    const trigger = timing && typeof timing === "object" ? (timing as Record<string, unknown>)["trigger"] : undefined;
    if (trigger === "speech") {
      (head.speech ??= table())[name] = effective["default"] === true ? { default: true } : {};
    }
    if (trigger === "change") {
      (head.change ??= table())[name] = morphChangePoses(effective);
      continue;
    }
    const requirements = morphRequirements(effective);
    if (!startsEveryGroup(requirements)) continue;
    members.push({
      member: { recipe, text, groups: [...requirements.groups.keys()] },
      requirements,
      key: requirementsKey(requirements),
    });
  }
  const pictures = morphImages(context).flatMap(({ name, type, struct, vocabulary }): BoundPicture[] => {
    const fitting = members.filter(({ requirements }) => drawsEveryState(vocabulary, requirements));
    if (fitting.length === 0) return [];
    const token = morphSourceToken(context, struct);
    const sizes = type === "layeredimage" ? layeredSizeCheck(context, struct) : undefined;
    return [{ name, type, struct, vocabulary, fitting, token, sizes, looks: new Map() }];
  });
  return { head, members, pictures, results: [] };
}

export function rebaseMorphChannel(base: MorphChannelBase, context: Context): void {
  for (const picture of base.pictures) picture.struct = own(context[picture.type], picture.name);
}

const OWN_LOOK = "";
const IDLE_LOOKS_KEPT = 1024;

const boundLook = (picture: BoundPicture, selection: AttributeSelection): BoundLook => {
  const look = { selection, key: selectionKey(selection) };
  const playing = picture.fitting.filter(
    ({ requirements, key }) => bindLook(picture.vocabulary, look, requirements, key).status === "active",
  );
  return { selection, playing: new Set(playing) };
};

const shownAlike = (a: readonly ShownVariant[][], b: readonly ShownVariant[][]): boolean =>
  a.every((shown, at) => {
    const other = b[at]!;
    return shown.length === other.length && shown.every(({ name, look }, i) => other[i]!.name === name && other[i]!.look === look);
  });

const tableOf = (context: Context, type: string): unknown => (Object.hasOwn(context, type) ? context[type] : undefined);

const impliedRows = (
  base: MorphChannelBase,
  context: Context,
  previewing: boolean,
): { rows: readonly ImpliedRow[]; evaluated: number; reused: number } => {
  const kept = base.implied ?? [];
  const filtered = context["filteredimage"];
  let used = kept.find(
    (rows) => rows.filtered === filtered && [...rows.tables].every(([type, table]) => tableOf(context, type) === table),
  );
  let evaluated = 0;
  if (!used) {
    const holds = (row: ImpliedRow | undefined, struct: unknown): row is ImpliedRow =>
      row !== undefined && row.struct === struct && row.reads.every(([type, entry, value]) => getContextEntry(context, type, entry) === value);
    const rows: ImpliedRow[] = [];
    const byName = new Map<string, ImpliedRow>();
    const tables = new Map<string, unknown>();
    for (const [name, struct] of Object.entries(filtered ?? {})) {
      if (name.startsWith("$")) continue;
      let row: ImpliedRow | undefined;
      for (const generation of kept) {
        const candidate = generation.byName.get(name);
        if (holds(candidate, struct)) {
          row = candidate;
          break;
        }
      }
      if (!row) {
        evaluated += 1;
        const reads: [string, string, unknown][] = [];
        const reader = (type: string, entry: string): unknown => {
          const value = getContextEntry(context, type, entry);
          reads.push([type, entry, value]);
          return value;
        };
        const { image, attributes } = resolveChain({ [CONTEXT_ENTRY_READER]: reader } as unknown as Context, struct);
        row = { name, struct, image, key: JSON.stringify(attributes), reads };
      }
      for (const [type] of row.reads) if (!tables.has(type)) tables.set(type, tableOf(context, type));
      rows.push(row);
      byName.set(name, row);
    }
    used = { filtered, tables, rows, byName };
  }
  base.implied = keepCompiledAndLatest(kept, used, previewing);
  return { rows: used.rows, evaluated, reused: used.rows.length - evaluated };
};

export function materializeMorphChannel(base: MorphChannelBase, context: Context, previewing = false): MorphChannelResult {
  const implied = new Map<unknown, { name: string; struct: any; key: string }[]>(base.pictures.map((picture) => [picture.struct, []]));
  const { rows, evaluated: evaluatedRows, reused: reusedRows } = impliedRows(base, context, previewing);
  for (const { name, struct, image, key } of rows) {
    if (image) implied.get(image)?.push({ name, struct, key });
  }
  let evaluatedLooks = 0;
  let reusedLooks = 0;
  const shown = base.pictures.map((picture, at) => {
    const lookAt = (key: string, selectionOf: () => AttributeSelection): BoundLook => {
      const known = picture.looks.get(key);
      if (known) {
        reusedLooks += 1;
        return known;
      }
      evaluatedLooks += 1;
      const look = boundLook(picture, selectionOf());
      picture.looks.set(key, look);
      return look;
    };
    const variants: ShownVariant[] = [{ name: picture.name, key: OWN_LOOK, look: lookAt(OWN_LOOK, () => ({})) }];
    for (const { name, struct, key } of implied.get(picture.struct)!) {
      if (name === picture.name) continue;
      const look = lookAt(key, () => resolveImageAttributes(context, struct, { visibility: false }).selection);
      variants.push({ name, key, look });
    }
    if (picture.looks.size > variants.length + IDLE_LOOKS_KEPT) {
      const kept = [...base.results.flatMap((result) => result.shown[at]!), ...variants];
      picture.looks = new Map(kept.map(({ key, look }) => [key, look]));
    }
    return variants;
  });
  const used = base.results.find((kept) => shownAlike(shown, kept.shown)) ?? { shown, result: channelOf(base, shown) };
  base.results = keepCompiledAndLatest(base.results, used, previewing);
  return { ...used.result, evaluatedLooks, reusedLooks, evaluatedRows, reusedRows };
}

function channelOf(base: MorphChannelBase, shown: readonly ShownVariant[][]): MaterializedMorphs {
  const channel: MorphProgramChannel = { ...base.head, variants: table() };
  const playing = new Map<string, { picture: BoundPicture; look: BoundLook; members: MorphMember[]; shared: boolean }>();
  for (const bound of base.members) {
    base.pictures.forEach((picture, at) => {
      if (!picture.fitting.includes(bound)) return;
      for (const { name, look } of shown[at]!) {
        if (!look.playing.has(bound)) continue;
        const entry = playing.get(name) ?? { picture, look, members: [], shared: false };
        entry.shared ||= entry.look !== look;
        entry.members.push(bound.member);
        playing.set(name, entry);
      }
    });
  }
  const memo = variantRefsMemo(JSON.stringify([channel.recipes, channel.speech ?? null]));
  const warnings: LayeredSizeWarning[] = [];
  const requested = new Set<string>();
  for (const picture of new Set([...playing.values()].map((entry) => entry.picture))) {
    if (!picture.sizes) continue;
    warnings.push(...layeredSizeWarnings(picture.name, picture.struct?.uri, picture.sizes.mismatches));
    for (const uri of picture.sizes.unsized) requested.add(uri);
  }
  for (const [variant, { picture, look, members, shared }] of playing) {
    const refs = shared
      ? variantRefsOf(memo, channel.speech, picture, look.selection, members)
      : (look.refs ??= variantRefsOf(memo, channel.speech, picture, look.selection, members));
    if (refs.refs.length) channel.variants[variant] = refs.refs;
    if (refs.picks) (channel.picks ??= table())[variant] = refs.picks;
  }
  return { channel, warnings, imageSizeRequests: [...requested] };
}

function variantRefsOf(
  memo: Map<string, VariantRefs>,
  speechMorphs: MorphProgramChannel["speech"],
  { name, struct, token }: BoundPicture,
  selection: AttributeSelection,
  members: readonly MorphMember[],
): VariantRefs {
  const key = token === undefined ? undefined : variantKey(token, name, struct, selection, members);
  const known = key === undefined ? undefined : memo.get(key);
  if (known) return known;
  const refsFor = (pick: string | undefined) =>
    makeRefs(token, chooseSpeechMorphs(choiceMembers(members), speechMorphs, pick).chosen, name, struct, selection);
  const found: VariantRefs = { refs: refsFor(undefined) };
  const speech = members.map((member) => member.recipe.name).filter((morph) => own(speechMorphs, morph) !== undefined);
  if (speech.length > 0) {
    found.picks = table();
    for (const pick of [MORPH_PICK_NONE, ...speech]) found.picks[pick] = refsFor(pick);
  }
  if (key !== undefined) {
    if (memo.size >= VARIANT_MEMO_LIMIT) memo.clear();
    memo.set(key, found);
  }
  return found;
}

interface VariantRefs {
  refs: MorphRef[];
  picks?: Record<string, MorphRef[]>;
}

const VARIANT_MEMO_LIMIT = 4096;

let variantRefs: { signature: string; memo: Map<string, VariantRefs> } | undefined;

const variantRefsMemo = (signature: string): Map<string, VariantRefs> => {
  if (variantRefs?.signature !== signature) variantRefs = { signature, memo: new Map() };
  return variantRefs.memo;
};

const spelled = (...parts: string[]): string => parts.map((part) => `${part.length}:${part}`).join("");

const variantKey = (token: string, image: string, struct: any, selection: Record<string, string>, members: readonly MorphMember[]) =>
  spelled(
    token,
    image,
    String(struct?.$type),
    struct?.$type === "image" && !struct.data ? spelled(String(struct.src), String(struct.ext)) : "",
    canonicalSelection(selection),
    ...members.map((member) => spelled(member.recipe.name, ...member.groups)),
  );

export function channelRefs(channel: MorphProgramChannel | undefined): { variant: string; ref: MorphRef }[] {
  const seen = new Set<string>();
  const refs: { variant: string; ref: MorphRef }[] = [];
  const add = (variant: string, list: readonly MorphRef[]) => {
    for (const ref of list) {
      const id = JSON.stringify([variant, ref.key]);
      if (seen.has(id)) continue;
      seen.add(id);
      refs.push({ variant, ref });
    }
  };
  for (const [variant, list] of Object.entries(channel?.variants ?? {})) add(variant, list);
  for (const [variant, picks] of Object.entries(channel?.picks ?? {})) {
    for (const [pick, list] of Object.entries(picks)) if (pick !== MORPH_PICK_NONE) add(variant, list);
  }
  return refs;
}

const rootImage = (context: Context, ref: any, depth = 0): any => {
  const entry = ref?.$type === "filteredimage" && ref.image ? ref : resolveImageReference(context, ref);
  return entry?.$type === "filteredimage" && entry.image && depth < 16 ? rootImage(context, entry.image, depth + 1) : entry;
};

const listedFor = (context: Context, struct: any, name: string): boolean => {
  const named = rootImage(context, { $name: name });
  const resolved = rootImage(context, struct);
  return !named || !resolved || named === resolved;
};

export function speechMorphsForStruct(
  context: Context | undefined,
  channel: MorphProgramChannel | undefined,
  struct: any,
): string[] {
  const name = struct?.["$name"];
  if (!context || !channel?.speech || typeof name !== "string") return [];
  const listed = listedFor(context, struct, name);
  const picks = listed ? own(channel.picks, name) : undefined;
  if (picks) return Object.keys(picks).filter((pick) => pick !== MORPH_PICK_NONE);
  if (listed && own(channel.variants, name)) return [];
  return playingMembers(context, channel, struct)
    .members.map((member) => member.recipe.name)
    .filter((morph) => own(channel.speech, morph) !== undefined);
}

export function ambiguousSpeechMorphs(
  context: Context | undefined,
  channel: MorphProgramChannel | undefined,
  struct: any,
): string[][] {
  if (!channel) return [];
  const members = speechMorphsForStruct(context, channel, struct).flatMap((morph) => {
    const entry = recipeEntry(own(channel.recipes, morph) ?? "", own(channel.conditions ?? {}, morph));
    return entry ? [{ name: morph, groups: entry.groups }] : [];
  });
  return chooseSpeechMorphs(members, channel.speech, undefined).ambiguous;
}

export interface ShownBefore {
  struct: any;
  pick?: string;
}

export function morphRefsForStruct(
  context: Context | undefined,
  channel: MorphProgramChannel | undefined,
  struct: any,
  pick?: string,
  from?: ShownBefore,
  onShared?: (shared: ChangeShare[]) => void,
): MorphRef[] {
  const refs = lookRefsForStruct(context, channel, struct, pick);
  if (from === undefined || !context || !channel?.change || refs.length > 1) return refs;
  const resolved = resolveImageAttributes(context, struct, { visibility: false });
  const image = resolved.image;
  if (!image || (image.$type !== "image" && image.$type !== "layeredimage") || !resolved.vocabulary || typeof image.$name !== "string") {
    return refs;
  }
  const members = refs[0] ? refMembers(channel, refs[0]) : [];
  const driven = new Set(members.flatMap((member) => member.groups));
  const changes = changeMembers(context, channel, struct.$name, resolved, from, driven);
  if (changes.shared.length) onShared?.(changes.shared);
  return changes.members.length ? makeRefs(morphSourceToken(context, image), [...members, ...changes.members], image.$name, image, resolved.selection) : refs;
}

function refMembers(channel: MorphProgramChannel, ref: MorphRef): MorphMember[] {
  return ref.morphs.flatMap((name) => {
    const inline = own(ref.recipes, name);
    const text = inline ?? own(channel.recipes, name) ?? "";
    const entry = recipeEntry(text, own(channel.conditions, name));
    return entry ? [{ recipe: entry.recipe, text, groups: entry.groups, ...(inline === undefined ? {} : { change: true as const }) }] : [];
  });
}

function changeMembers(
  context: Context,
  channel: MorphProgramChannel,
  name: string,
  resolved: ReturnType<typeof resolveImageAttributes>,
  from: ShownBefore,
  driven: ReadonlySet<string>,
): { members: MorphMember[]; shared: ChangeShare[] } {
  const none = { members: [], shared: [] };
  const before = resolveImageAttributes(context, from.struct, { visibility: false });
  const vocabulary = resolved.vocabulary!;
  if (before.image !== resolved.image) return none;
  const was = shownLook(context, channel, from.struct, morphRestPose, from.pick)?.shown ?? before.selection;
  const moves: ChangeMove[] = [];
  for (const group of Object.keys(vocabulary.groups).sort()) {
    if (driven.has(group)) continue;
    const old = lookChoices(vocabulary, was, group);
    const now = lookChoices(vocabulary, resolved.selection, group);
    if (old.length === 1 && now.length === 1 && old[0] !== now[0]) moves.push({ group, from: old[0]!, to: now[0]! });
  }
  if (moves.length === 0) return none;
  const changeMember = (morph: string, moved: readonly ChangeMove[]): MorphMember | undefined => {
    const recipe = parsedRecipe(own(channel.recipes, morph) ?? "");
    if (!recipe) return undefined;
    const pose = (end: "from" | "to") => {
      const states: Record<string, string> = table();
      for (const move of moved) states[move.group] = move[end];
      return states;
    };
    const { rest: _rest, paints: _paints, motion: _motion, ...kept } = recipe;
    const text = serializeMorphRecipe({ ...kept, keyframes: [{ offset: 0, states: pose("from") }, { offset: 1, states: pose("to") }] });
    const entry = recipeEntry(text, own(channel.conditions ?? {}, morph));
    if (!entry || bindVariant(vocabulary, name, resolved.selection, entry.requirements).status !== "active") return undefined;
    return { recipe: entry.recipe, text, groups: entry.groups, change: true as const };
  };
  const playsMove = (morph: string, move: ChangeMove) => {
    const keyframes = [
      { offset: 0, [move.group]: { state: move.from } },
      { offset: 1, [move.group]: { state: move.to } },
    ];
    const requirements = morphRequirements({ keyframes, ...own(channel.conditions ?? {}, morph) });
    return bindVariant(vocabulary, name, resolved.selection, requirements).status === "active";
  };
  const morphs = Object.keys(channel.change ?? {}).sort();
  const taken = new Map<string, ChangeMove[]>();
  const shared = new Map<string, ChangeShare>();
  for (const move of moves) {
    const ranked = morphs
      .map((morph) => ({ morph, rank: changeRank(own(channel.change, morph) ?? {}, move) }))
      .filter(({ morph, rank }) => rank >= 0 && playsMove(morph, move));
    const best = Math.max(-1, ...ranked.map(({ rank }) => rank));
    const winners = ranked.filter(({ rank }) => rank === best).map(({ morph }) => morph);
    if (winners.length === 1) {
      taken.set(winners[0]!, [...(taken.get(winners[0]!) ?? []), move]);
    } else if (winners.length > 1) {
      const key = winners.join("\n");
      const share = shared.get(key) ?? { morphs: winners, groups: [] };
      share.groups.push(move.group);
      shared.set(key, share);
    }
  }
  return {
    members: [...taken].flatMap(([morph, moved]) => changeMember(morph, moved) ?? []),
    shared: [...shared.values()],
  };
}

export interface ChangeShare {
  morphs: string[];
  groups: string[];
}

interface ChangeMove {
  group: string;
  from: string;
  to: string;
}

function changeRank(poses: MorphChangePoses, move: ChangeMove): number {
  if (!poses.from && !poses.to) return 0;
  const from = own(poses.from, move.group);
  const to = own(poses.to, move.group);
  if (from === undefined && to === undefined) return -1;
  if ((from !== undefined && from !== move.from) || (to !== undefined && to !== move.to)) return -1;
  return (from === undefined ? 0 : 1) + (to === undefined ? 0 : 1);
}

function lookRefsForStruct(
  context: Context | undefined,
  channel: MorphProgramChannel | undefined,
  struct: any,
  pick?: string,
): MorphRef[] {
  const name = struct?.["$name"];
  if (!context || !channel || typeof name !== "string") return [];
  const mine = listedFor(context, struct, name);
  const picks = mine ? own(channel.picks, name) : undefined;
  const picked = pick === undefined ? undefined : own(picks, pick);
  if (picked) return picked;
  const listed = mine ? own(channel.variants, name) : undefined;
  if (listed || picks) return listed ?? [];
  const { image, selection, members } = playingMembers(context, channel, struct);
  if (!image || members.length === 0) return [];
  return makeRefs(morphSourceToken(context, image), chooseSpeechMorphs(choiceMembers(members), channel.speech, pick).chosen, image.$name, image, selection);
}

function playingMembers(
  context: Context,
  channel: MorphProgramChannel,
  struct: any,
): { image?: any; selection: Record<string, string>; members: MorphMember[] } {
  const name = struct["$name"] as string;
  const resolved = resolveImageAttributes(context, struct, { visibility: false });
  const image = resolved.image;
  const vocabulary = resolved.vocabulary;
  if (!image || (image.$type !== "image" && image.$type !== "layeredimage") || !vocabulary || typeof image.$name !== "string") {
    return { selection: resolved.selection, members: [] };
  }
  const members: MorphMember[] = [];
  for (const [morph, text] of Object.entries(channel.recipes)) {
    if (own(channel.change, morph)) continue;
    const entry = recipeEntry(text, own(channel.conditions ?? {}, morph));
    if (!entry) continue;
    const { recipe, requirements, groups } = entry;
    if (!startsEveryGroup(requirements) || !drawsEveryState(vocabulary, requirements)) continue;
    if (bindVariant(vocabulary, name, resolved.selection, requirements).status !== "active") continue;
    members.push({ recipe, text, groups });
  }
  return { image, selection: resolved.selection, members };
}

function conditionsOf(morph: Record<string, unknown>): MorphConditions | undefined {
  const conditions: MorphConditions = {};
  for (const field of ["when", "unless"] as const) {
    const parsed = parseMorphConditions(morph[field]);
    if (parsed) conditions[field] = parsed.map(({ group, state }) => `${group}.${state}`);
  }
  return conditions.when || conditions.unless ? conditions : undefined;
}

interface RecipeEntry {
  recipe: MorphRecipe;
  requirements: MorphRequirements;
  groups: string[];
}

const recipeEntries = new Map<string, RecipeEntry | undefined>();

function recipeEntry(text: string, conditions: MorphConditions | undefined): RecipeEntry | undefined {
  const key = conditions ? `${text}\n${JSON.stringify(conditions)}` : text;
  if (recipeEntries.has(key)) return recipeEntries.get(key);
  if (recipeEntries.size >= 256) recipeEntries.clear();
  const recipe = parseMorphRecipe(text);
  const requirements = recipe ? morphRequirements({ ...recipeAsMorph(recipe), ...conditions }) : undefined;
  const entry = recipe && requirements ? { recipe, requirements, groups: [...requirements.groups.keys()] } : undefined;
  recipeEntries.set(key, entry);
  return entry;
}

const parsedRecipe = (text: string): MorphRecipe | undefined => recipeEntry(text, undefined)?.recipe;

export interface ShownLook {
  image: any;
  vocabulary: AttributeVocabulary;
  selection: AttributeSelection;
  shown: AttributeSelection;
  attributes: string[];
  morphs: { name: string; pose: Record<string, string> }[];
}

export function shownLook(
  context: Context | undefined,
  channel: MorphProgramChannel | undefined,
  struct: any,
  poseOf: (recipe: MorphRecipe) => Record<string, string> = morphRestPose,
  pick?: string,
  from?: ShownBefore,
): ShownLook | undefined {
  const refs = morphRefsForStruct(context, channel, struct, pick, from);
  if (refs.length !== 1 || !context || !channel) return undefined;
  const resolved = resolveImageAttributes(context, struct, { visibility: false });
  if (!resolved.vocabulary) return undefined;
  const morphs: ShownLook["morphs"] = [];
  const pose: Record<string, string> = table();
  for (const name of refs[0]!.morphs) {
    const recipe = parsedRecipe(own(refs[0]!.recipes, name) ?? own(channel.recipes, name) ?? "");
    if (!recipe) continue;
    const posed = poseOf(recipe);
    morphs.push({ name, pose: posed });
    Object.assign(pose, posed);
  }
  const shown = poseSelection(resolved.vocabulary, resolved.selection, pose);
  const attributes = Object.entries(shown)
    .filter(([group, state]) => own(resolved.selection, group) !== state)
    .map(([group, state]) => `${group}.${state}`);
  return { image: resolved.image, vocabulary: resolved.vocabulary, selection: resolved.selection, shown, attributes, morphs };
}

export function shownLookStruct(struct: any, attributes: readonly string[]): any {
  if (!attributes.length || !struct || typeof struct !== "object") return struct;
  return { $type: "filteredimage", $name: struct.$name, image: { $type: struct.$type, $name: struct.$name }, attributes: [...attributes] };
}
