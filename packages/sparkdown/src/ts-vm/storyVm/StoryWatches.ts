import { newestLocal } from "../../program/localPlaces";
import type { InkObject } from "../Object";
import { VariablePointerValue } from "../Value";
import type { VariableBinding, VariablesState } from "../VariablesState";
import type { Watch, WatchedCapture } from "../../vm";
import type { ProgramStory } from "../ProgramStory";
import { isStoryFunction, isStoryTable } from "./storyValues";
import { processToken } from "../../program/processHost";

interface Followed {
  readonly watch: Watch;
  scope: Map<string, InkObject> | null;
  cell: VariablePointerValue | null;
  cellState: VariablesState | null;
  binding: VariableBinding | undefined;
  bindingName: string;
  last: InkObject | undefined;
  written: boolean;
}

const lineages = new WeakMap<VariablePointerValue, number>();

const lineageOf = (cell: VariablePointerValue): number => {
  let lineage = lineages.get(cell);
  if (lineage === undefined) {
    lineage = processToken();
    lineages.set(cell, lineage);
  }
  return lineage;
};

const keepsIdentity = (value: InkObject | undefined): boolean =>
  isStoryTable(value) || isStoryFunction(value);

export class StoryWatches {
  protected _followed: Followed[] = [];

  get size(): number {
    return this._followed.length;
  }

  set(watches: readonly Watch[], story: ProgramStory): void {
    this._followed = watches.map((watch) => ({
      watch,
      scope: null,
      cell: null,
      cellState: null,
      binding: undefined,
      bindingName: watch.name,
      last: undefined,
      written: false,
    }));
    this.locate(story);
  }

  readonly noteWrite = (binding: VariableBinding, name: string): void => {
    for (const followed of this._followed) {
      if (followed.binding === binding && followed.bindingName === name) {
        followed.written = true;
      }
    }
  };

  locate(story: ProgramStory): void {
    for (const followed of this._followed) {
      this.follow(story, followed);
    }
  }

  hits(story: ProgramStory): number[] {
    const hits: number[] = [];
    this._followed.forEach((followed, index) => {
      if (followed.written && followed.binding !== undefined) {
        const now = valueAt(story, followed.binding, followed.bindingName);
        if (!(keepsIdentity(now) && now === followed.last)) {
          hits.push(index);
        }
      }
      this.follow(story, followed);
    });
    return hits;
  }

  captured(cells: ReadonlyMap<VariablePointerValue, number>): WatchedCapture[] {
    const watched: WatchedCapture[] = [];
    this._followed.forEach((followed, watch) => {
      const savedAs = followed.cell ? cells.get(followed.cell) : undefined;
      if (savedAs !== undefined) {
        watched.push({ watch, savedAs, lineage: lineageOf(followed.cell!) });
      }
    });
    return watched;
  }

  followLoaded(
    watched: readonly WatchedCapture[],
    cells: ReadonlyMap<number, VariablePointerValue> | null,
    story: ProgramStory,
  ): void {
    const variables = story.state.variablesState;
    this._followed.forEach((followed, index) => {
      const entry = watched.find((capture) => capture.watch === index);
      const cell = entry ? cells?.get(entry.savedAs) : undefined;
      const sameLineage =
        entry !== undefined && followed.cell !== null && lineageOf(followed.cell) === entry.lineage;
      if (cell && sameLineage) {
        lineages.set(cell, entry.lineage);
        followed.cell = cell;
        followed.cellState = variables;
      } else {
        followed.cell = null;
        followed.cellState = null;
      }
    });
    this.locate(story);
  }

  protected follow(story: ProgramStory, followed: Followed): void {
    const variables = story.state.variablesState;
    const { scope: label, name } = followed.watch;
    followed.written = false;
    if (label === null) {
      followed.binding = null;
      followed.bindingName = name;
      followed.last = variables.GetGlobalVariableValue(name) ?? undefined;
      return;
    }
    const callStack = story.state.callStack;
    const frames = story.debugFrames(callStack.currentThread.threadIndex) ?? [];
    const named = frames.filter((frame) => frame.scope === label);
    const held = followed.scope;
    let scope: Map<string, InkObject> | null = null;
    if (held && newestLocal(held, name) !== undefined && named.some((frame) => frame.element.temporaryScopes.includes(held))) {
      scope = held;
    } else {
      const scopes = named.at(-1)?.element.temporaryScopes ?? [];
      for (let s = scopes.length - 1; s >= 0 && !scope; s -= 1) {
        if (newestLocal(scopes[s]!, name) !== undefined) {
          scope = scopes[s]!;
        }
      }
    }
    followed.scope = scope;
    const key = (scope && newestLocal(scope, name)) ?? name;
    if (scope) {
      const bound = scope.get(key);
      followed.cell = bound instanceof VariablePointerValue ? bound : null;
      followed.cellState = variables;
    } else if (!followed.cell || followed.cellState !== variables) {
      followed.cell = null;
      followed.binding = undefined;
      followed.bindingName = name;
      followed.last = undefined;
      return;
    }
    const { binding, name: bindingName } = scope
      ? variables.BindingOf(scope, key)
      : variables.BindingThrough(followed.cell!);
    followed.binding = binding;
    followed.bindingName = bindingName;
    followed.last = valueAt(story, binding, bindingName);
  }
}

const valueAt = (
  story: ProgramStory,
  binding: VariableBinding,
  name: string,
): InkObject | undefined => {
  if (binding === null) {
    return story.state.variablesState.GetGlobalVariableValue(name) ?? undefined;
  }
  if (binding instanceof VariablePointerValue) {
    return binding.closedValue ?? undefined;
  }
  return binding.get(name);
};
