import { setStructField } from "../../program/StructDefinition";
import { styleSpelling } from "../syntax/inheritDefaults";
import { namesDefinition } from "../types/mergedBlock";
import { blockIn, type Struct } from "./styleFields";

export interface EndedBlocks {
  readonly [key: string]: true | EndedBlocks;
}

export const NONE_ENDED: EndedBlocks = {};

export const endsAny = (ended: EndedBlocks): boolean => Object.keys(ended).length > 0;

const mergingBlock = (fields: Struct, key: string): Struct | undefined => {
  const block = blockIn(fields, key);
  return block && !namesDefinition(block) ? block : undefined;
};

function keysSpelled(fields: Struct, key: string): string[] {
  const spelling = styleSpelling(key);
  return Object.keys(fields).filter((other) => other === key || (spelling !== null && styleSpelling(other) === spelling));
}

const keySpelled = (fields: Struct, key: string): string | undefined => (Object.hasOwn(fields, key) ? key : keysSpelled(fields, key)[0]);

export function endedBlocks(style: Struct, parent: Struct, parentEnded: EndedBlocks = NONE_ENDED): EndedBlocks {
  const ended: Record<string, true | EndedBlocks> = {};
  for (const key of Object.keys(style)) {
    const block = mergingBlock(style, key);
    const above = block && keySpelled(parent, key);
    if (!block || above === undefined || parent[above] == null) continue;
    const parentBlock = mergingBlock(parent, above);
    const endedAbove = Object.hasOwn(parentEnded, above) ? parentEnded[above]! : NONE_ENDED;
    const found = !parentBlock || endedAbove === true ? true : endedBlocks(block, parentBlock, endedAbove);
    if (found === true || endsAny(found)) setStructField(ended, key, found);
  }
  return ended;
}

export function withoutEnded(fields: Struct, ended: EndedBlocks): Struct {
  if (!endsAny(ended)) return fields;
  const kept = { ...fields };
  for (const [key, inner] of Object.entries(ended)) {
    for (const spelled of keysSpelled(fields, key)) {
      const block = blockIn(fields, spelled);
      if (inner === true) delete kept[spelled];
      else if (block) setStructField(kept, spelled, withoutEnded(block, inner));
    }
  }
  return kept;
}

function shownIn(block: Struct, parentBlock: Struct): Struct {
  const shown: Struct = {};
  for (const key of Object.keys(block)) {
    const above = keySpelled(parentBlock, key);
    if (above === undefined) continue;
    const [inner, parentInner] = [blockIn(block, key), blockIn(parentBlock, above)];
    setStructField(shown, key, inner && parentInner ? shownIn(inner, parentInner) : block[key]);
  }
  return shown;
}

export function inheritedPastEnded(inherited: Struct, parent: Struct, ended: EndedBlocks): Struct {
  if (!endsAny(ended)) return inherited;
  const kept = { ...inherited };
  for (const [key, inner] of Object.entries(ended)) {
    const above = keySpelled(parent, key);
    const parentBlock = above === undefined ? undefined : mergingBlock(parent, above);
    for (const spelled of keysSpelled(inherited, key)) {
      const block = mergingBlock(inherited, spelled);
      if (!block) continue;
      if (!parentBlock) delete kept[spelled];
      else setStructField(kept, spelled, inner === true ? shownIn(block, parentBlock) : inheritedPastEnded(block, parentBlock, inner));
    }
  }
  return kept;
}
