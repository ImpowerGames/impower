import type { Tree } from "@lezer/common";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import type { ConfigField } from "../../lower/define/configDefineReading";
import { fileDeclarationsOf } from "../../lower/luau/fileDeclarations";
import { NilAdmission } from "../../lower/luau/nilAdmission";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { isStatement } from "../../syntax/cstTraversal";
import { isLuauFile } from "../../syntax/parser";
import { namesOnlyBuiltinTypes, SELF, signatureOf } from "../../typecheck/bridge/functionSignatures";
import { readDocumentUnits } from "../../typecheck/bridge/LuauDocumentChecker";
import { AstExprFunction } from "../../typecheck/luau/Ast";
import { type ArgumentCounts, ITEM, type WrittenSignatures } from "../tables/definitionProperties";
import type { StoringDocument } from "./definitionAnnotationTypes";
import { definitionReading, type WrittenFunction, type WrittenMember } from "./definitionReadings";

const MAKER = "init";

interface CountedMember extends WrittenMember {
  counts?: ArgumentCounts;
}

interface GivenMember extends CountedMember {
  uri: string;
}

interface DefinitionMembers {
  type: string;
  name: string;
  amends: boolean;
  replaces: boolean;
  members: readonly CountedMember[];
}

interface KindMembers {
  names: ReadonlySet<string>;
  replaced: ReadonlySet<string>;
  given: ReadonlyMap<string, readonly GivenMember[]>;
}

const fieldMembers = new WeakMap<readonly ConfigField[], readonly WrittenMember[]>();

function membersIn(fields: readonly ConfigField[]): readonly WrittenMember[] {
  let found = fieldMembers.get(fields);
  if (found) return found;
  const members: WrittenMember[] = [];
  const read = (level: readonly ConfigField[], path: readonly string[]) => {
    for (const field of level) {
      if (field.kind === "pending") continue;
      const at = [...path, field.kind === "field" ? field.key : ITEM];
      if (field.value.kind === "table") {
        const before = members.length;
        read(field.value.fields, at);
        if (members.length === before) members.push({ path: [...at, ITEM], signature: undefined });
      } else if (field.value.expr instanceof AstExprFunction) {
        const header = field.value.expr;
        members.push({ path: at, signature: signatureOf(header, false)?.text, written: { header, isGivenSelf: false, readsSelf: true } });
      } else members.push({ path: at, signature: undefined });
    }
  };
  read(fields, []);
  fieldMembers.set(fields, (found = members));
  return found;
}

function argumentCounts({ header, isGivenSelf, readsSelf }: WrittenFunction, nil: NilAdmission): ArgumentCounts {
  const needed = header.args.map(({ annotation }) => !nil.admitsNil(annotation));
  if (isGivenSelf) needed.unshift(readsSelf);
  return {
    least: header.vararg ? 0 : needed.lastIndexOf(true) + 1,
    most: header.vararg ? undefined : needed.length,
    takesSelf: isGivenSelf || header.args[0]?.name === SELF,
  };
}

const membersRead = new WeakMap<Tree, readonly DefinitionMembers[]>();

function definitionMembers({ tree, text, cache }: StoringDocument): readonly DefinitionMembers[] {
  let found = membersRead.get(tree);
  if (found) return found;
  const units = readDocumentUnits(tree, text, false, cache);
  const { defines } = getDocumentLintFacts(tree, text, cache.lineIndex(text).starts, units, cache);
  const declarations = fileDeclarationsOf(tree, () => text, cache);
  const counted = (member: WrittenMember): CountedMember => {
    if (!member.written) return member;
    const nil = new NilAdmission((kind, name) => declarations.find(kind, name), member.written.header.generics);
    return { ...member, counts: argumentCounts(member.written, nil) };
  };
  found = defines.flatMap((define) => {
    const { target, amends, replaces, isRefused, readsNumbers, fields, methods } = definitionReading(define, tree, text, cache);
    if (!target || isRefused) return [];
    const members = [...membersIn(fields), ...methods];
    const isResolved = isStatement(define) && !readsNumbers;
    return [{ ...target, amends, replaces, members: isResolved ? members.map(counted) : members.map(({ path }) => ({ path, signature: undefined })) }];
  });
  membersRead.set(tree, found);
  return found;
}

function functionsWithSelfIn(documents: readonly StoringDocument[]): ReadonlySet<string> {
  const counted = documents.flatMap((document) => definitionMembers(document).flatMap(({ members }) => members.filter(({ counts }) => counts)));
  const without = new Set(counted.flatMap(({ path, counts }) => (counts!.takesSelf ? [] : [path.at(-1)!])));
  return new Set(counted.map(({ path }) => path.at(-1)!).filter((name) => !without.has(name)));
}

const placeOf = (name: string, amended: boolean): string => `${amended ? "override" : "define"} ${name}`;

function membersOf(type: string, documents: readonly StoringDocument[]): KindMembers | undefined {
  const names = new Set<string>();
  const replaced = new Set<string>();
  const given = new Map<string, GivenMember[]>();
  let holdsFunction = false;
  for (const document of documents) {
    for (const definition of definitionMembers(document)) {
      if (definition.type !== type) continue;
      names.add(definition.name);
      holdsFunction ||= definition.members.some(({ counts }) => counts !== undefined);
      const place = placeOf(definition.name, definition.amends);
      if (definition.replaces) replaced.add(definition.name);
      const before = definition.replaces ? [] : (given.get(place) ?? []);
      given.set(place, [...before, ...definition.members.map((member) => ({ ...member, uri: document.uri }))]);
    }
  }
  return holdsFunction ? { names, replaced, given } : undefined;
}

const startsWith = (path: readonly string[], start: readonly string[]): boolean => start.length <= path.length && start.every((key, at) => path[at] === key);

const layersOf = ({ replaced, given }: KindMembers, chain: Iterable<string>, path: readonly string[]): GivenMember[][] =>
  [...chain].flatMap((name) =>
    (replaced.has(name) ? [true] : [false, true]).map((amended) => (given.get(placeOf(name, amended)) ?? []).filter((member) => startsWith(path, member.path) || startsWith(member.path, path))),
  );

function agreedType(members: readonly GivenMember[], path: readonly string[]): string | undefined {
  const [first] = members;
  const signature = first?.signature;
  if (!first || signature === undefined) return undefined;
  const isShared = namesOnlyBuiltinTypes(signature);
  const agrees = (member: GivenMember) => member.path.length === path.length && member.signature === signature && (isShared || member.uri === first.uri);
  return members.every(agrees) ? `f${first.uri}\u0002${signature}` : undefined;
}

function agreedCounts(members: readonly GivenMember[], path: readonly string[]): ArgumentCounts | undefined {
  const counts = members[0]?.counts;
  const agrees = (member: GivenMember) =>
    member.path.length === path.length && member.counts?.least === counts?.least && member.counts?.most === counts?.most && member.counts?.takesSelf === counts?.takesSelf;
  return counts && members.every(agrees) ? counts : undefined;
}

export function writtenSignatures(
  documents: readonly StoringDocument[],
  isAssigned: (type: string, keys: readonly string[]) => boolean,
  setsInit: (type: string) => boolean,
): WrittenSignatures {
  const defining = documents.filter(({ uri }) => !isLuauFile(uri));
  const kinds = new Map<string, KindMembers | undefined>();
  const kindOf = (type: string): KindMembers | undefined => {
    if (!kinds.has(type)) kinds.set(type, membersOf(type, defining));
    return kinds.get(type);
  };
  type Agreed<T> = (members: readonly GivenMember[], path: readonly string[]) => T | undefined;
  const functionAt = <T>(agreed: Agreed<T>, type: string, name: string, chain: readonly string[], path: readonly string[]): T | undefined => {
    const kind = kindOf(type);
    if (!kind) return undefined;
    const names = name === KIND_DEFAULTS ? [...kind.names] : chain;
    const found = agreed(layersOf(kind, names, path).flat(), path);
    return found !== undefined && !isAssigned(type, [...names, ...path]) ? found : undefined;
  };
  const makerOf = <T>(agreed: Agreed<T>, type: string, chain: readonly string[]): T | undefined => {
    const kind = kindOf(type);
    const nearest = kind && layersOf(kind, chain, [MAKER]).findLast((members) => members.length > 0);
    const found = nearest && agreed(nearest, [MAKER]);
    return found !== undefined && !setsInit(type) && !isAssigned(type, [...chain, MAKER]) ? found : undefined;
  };
  let selfTaking: ReadonlySet<string> | undefined;
  return {
    functionAt: (type, name, chain, path) => functionAt(agreedType, type, name, chain, path),
    makerOf: (type, chain) => makerOf(agreedType, type, chain),
    countsAt: (type, name, chain, path) => functionAt(agreedCounts, type, name, chain, path),
    makerCounts: (type, chain) => makerOf(agreedCounts, type, chain),
    functionsWithSelf: () => (selfTaking ??= functionsWithSelfIn(defining)),
    givesFunctions: () => defining.some((document) => definitionMembers(document).some(({ members }) => members.some(({ counts }) => counts))),
  };
}
