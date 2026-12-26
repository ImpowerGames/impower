import { setOwnEntry } from "./ownEntry";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import {
  savedLocals,
  type SavedFrame as ListedFrame,
  type SavedScope,
  type SaveValues as ListedValues,
} from "@impower/sparkdown/src/program/saveValueSet";
import {
  formatLiteral,
  type StartingValueSet,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import type { SavedFrame, SaveValues } from "@impower/sparkdown/src/vm";

const listedFrame = (root: ProgramRoot, frame: SavedFrame): ListedFrame => {
  const listed: ListedFrame = {
    scopes: frame.scopes.map((scope) => {
      const saved: SavedScope = {};
      for (const local of scope) {
        setOwnEntry(saved, local.name, local.value === undefined ? null : formatLiteral(local.value));
      }
      return saved;
    }),
    scopeFlows: [...frame.scopeFlows],
  };
  if (frame.links.length > 0) {
    listed.links = Object.fromEntries(
      frame.links.map((link) => [link.name, [link.frame, link.scope] as [number, number]]),
    );
  }
  if (frame.address === null) {
    const sequence = frame.flow ? root.flowNamed(frame.flow) : undefined;
    const scene = sequence ? root.sceneOf(sequence) : undefined;
    return {
      ...(frame.flow ? { flow: frame.flow } : {}),
      ...(scene ? { scene } : {}),
      ...listed,
    };
  }
  const location = root.locationOf(frame.address);
  if (location) {
    listed.uri = location.uri;
    listed.line = location.startLine;
  }
  if (frame.flow) {
    listed.flow = frame.flow;
  }
  listed.scene = root.sceneAt(frame.address);
  return listed;
};

export const listedSaveValues = (
  root: ProgramRoot,
  read: SaveValues,
  keyOf: (key: string) => string = (key) => key,
): ListedValues => {
  const values: StartingValueSet = {};
  for (const { key, value } of read.values) {
    values[keyOf(key)] = formatLiteral(value);
  }
  const frames = read.frames.map((frame) => listedFrame(root, frame));
  return { values: { ...values, ...savedLocals(frames) }, frames };
};
