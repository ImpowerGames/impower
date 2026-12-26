import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import type { WrittenMorph } from "./morphInheritance";
import { inheritUnread, type UnreadPath } from "./unreadFields";

type Struct = Record<string, unknown>;

type Inherit = (base: any, override: any) => any;

export interface DefinedMorph {
  own: Struct;
  parent: string;
  keyframesFrom: WrittenMorph;
  unread: readonly UnreadPath[];
}

export interface DefinedMorphs {
  byName: ReadonlyMap<string, DefinedMorph>;
  amended: ReadonlyMap<WrittenMorph, DefinedMorph>;
  defaults?: Struct;
  defaultsUnread: readonly UnreadPath[];
}

const amendedMorph = (target: DefinedMorph, morph: WrittenMorph, inherit: Inherit): DefinedMorph => {
  const own = morph.own.struct;
  if (morph.amends === "replace") return { ...target, own, keyframesFrom: morph, unread: morph.unread };
  return {
    parent: target.parent,
    own: inherit(target.own, own),
    keyframesFrom: Object.hasOwn(own, "keyframes") ? morph : target.keyframesFrom,
    unread: inheritUnread(target.unread, own, morph.unread),
  };
};

export function definedMorphs(morphs: readonly WrittenMorph[], inherit: Inherit): DefinedMorphs {
  const byName = new Map<string, DefinedMorph>();
  const amended = new Map<WrittenMorph, DefinedMorph>();
  for (const morph of morphs) {
    if (!morph.name || morph.amends) continue;
    byName.set(morph.name, {
      own: morph.own.struct,
      parent: morph.parent || (byName.get(morph.name)?.parent ?? ""),
      keyframesFrom: morph,
      unread: morph.unread,
    });
  }
  let defaults: Struct | undefined;
  let defaultsUnread: readonly UnreadPath[] = [];
  for (const morph of morphs) {
    if (morph.name === KIND_DEFAULTS) {
      defaults = defaults ? inherit(defaults, morph.own.struct) : morph.own.struct;
      defaultsUnread = inheritUnread(defaultsUnread, morph.own.struct, morph.unread);
    }
    const target = morph.amends && byName.get(morph.name);
    if (!target) continue;
    amended.set(morph, target);
    byName.set(morph.name, amendedMorph(target, morph, inherit));
  }
  return { byName, amended, defaultsUnread, ...(defaults ? { defaults } : {}) };
}
