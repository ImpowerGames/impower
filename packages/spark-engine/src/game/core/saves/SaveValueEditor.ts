import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { SymbolKind } from "@impower/sparkdown/src/program/ProgramSymbols";
import { playedRowsOf, type PlayedValues, type PlayedValueSet } from "@impower/sparkdown/src/program/playedValues";
import { parametersOf } from "@impower/sparkdown/src/program/rootStartingValues";
import { silentHost } from "@impower/sparkdown/src/program/silentHost";
import {
  localKey,
  readLocalKey,
  saveStartingValues,
  sharedLocalFrames,
  withSavedLocal,
  withSavedValue,
  type SaveValues,
} from "@impower/sparkdown/src/program/saveValueSet";
import {
  isFormKey,
  isPlaceKey,
  isWholeCount,
  listingItems,
  ownEntry,
  parseLiteral,
  setOwnEntry,
  startSettingKey,
  startSettingOf,
  type StartSetting,
  type StartingValueItem,
  type StartingValueListing,
  type StartingValueSet,
  type StartingValues,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import type { Host, SaveValue, Vm } from "@impower/sparkdown/src/vm";
import type { ProgramView } from "../program/ProgramView";
import type { SaveListed, SaveSource } from "../types/GameSave";
import type { SaveData } from "../types/SaveData";
import type { SceneArrival } from "../types/SceneArrival";
import { listedSaveValues } from "../utils/listedSaveValues";
import {
  fieldsOfDefine,
  instanceStores,
  startingValueListing,
  storeItemsOf,
  type StartingValueSource,
} from "../utils/startingValueListing";
import { saveRefusal } from "./saveRefusal";

type ScriptLineText = (uri: string, line: number) => string | undefined;

const savedChanges = (edits: readonly [string, string][]): SaveValue[] => {
  const changes: SaveValue[] = [];
  for (const [key, text] of edits) {
    const parsed = parseLiteral(text);
    if (parsed.ok) {
      changes.push({ key, value: parsed.value });
    }
  }
  return changes;
};

export class SaveValueEditor {
  protected readonly _view: ProgramView;

  protected readonly _vm: Vm;

  protected readonly _host: Host;

  protected readonly _saveHistory: number;

  protected _startingValues: StartingValues = {};
  get startingValues(): StartingValues {
    return this._startingValues;
  }

  protected _playedValues: PlayedValues = {};

  protected _scriptLineText?: ScriptLineText;
  set scriptLineText(lineText: ScriptLineText) {
    this._scriptLineText = lineText;
  }

  protected _startPlans = new Map<string, { plan: StartSetting; json: string }>();

  protected _startPlansRoot?: ProgramRoot;

  protected _listedStores: { root: ProgramRoot; items: StartingValueItem[] } | null = null;

  protected _listings = new Map<string, StartingValueListing>();

  protected _listingsRoot?: ProgramRoot;

  constructor(view: ProgramView, vm: Vm, host: Host, saveHistory: number) {
    this._view = view;
    this._vm = vm;
    this._host = host;
    this._saveHistory = saveHistory;
  }

  setStartingValues(values: StartingValues): boolean {
    if (JSON.stringify(values) === JSON.stringify(this._startingValues)) {
      return false;
    }
    this._startingValues = values;
    this._startPlans.clear();
    return true;
  }

  setPlayedValues(played: PlayedValues): boolean {
    if (JSON.stringify(played) === JSON.stringify(this._playedValues)) {
      return false;
    }
    this._playedValues = played;
    this._startPlans.clear();
    return true;
  }

  carryListedStores(before: SparkProgram | undefined): void {
    const listed = this._listedStores;
    if (
      listed &&
      listed.root === before?.chunks &&
      JSON.stringify(before.storeTypes ?? null) ===
        JSON.stringify(this._view.program.storeTypes ?? null)
    ) {
      this._listedStores = { ...listed, root: this._view.root };
    }
  }

  startPlan(from: string): StartSetting {
    return this.keptStartPlan(from).plan;
  }

  startPlanKey(from: string): string {
    return this.keptStartPlan(from).json;
  }

  protected keptStartPlan(from: string): { plan: StartSetting; json: string } {
    const root = this._view.root;
    if (this._startPlansRoot !== root) {
      this._startPlans.clear();
      this._startPlansRoot = root;
    }
    let kept = this._startPlans.get(from);
    if (!kept) {
      const setting = startSettingOf(
        from,
        ownEntry(this._startingValues, from),
        parametersOf(root, from),
        ownEntry(this._playedValues, from),
      );
      const plan = setting.values.length > 0 ? this.appliedSetting(setting) : setting;
      kept = { plan, json: startSettingKey(plan) };
      this._startPlans.set(from, kept);
    }
    return kept;
  }

  protected appliedSetting(setting: StartSetting): StartSetting {
    const listed = new Set(listingItems(this.startingValueListing(setting.from)).map(({ key }) => key));
    const { visitedAt, ...rest } = setting;
    const values = setting.values.filter(
      ({ key, value }) =>
        listed.has(key) && (key.startsWith("store:") || isWholeCount(value)),
    );
    const applied = new Set(values.map(({ key }) => key));
    const visited = Object.entries(visitedAt ?? {}).filter(([key]) => applied.has(key));
    return {
      ...rest,
      values,
      ...(visited.length > 0 ? { visitedAt: Object.fromEntries(visited) } : {}),
    };
  }

  startingValueListing(from: string): StartingValueListing {
    const root = this._view.root;
    if (this._listingsRoot !== root) {
      this._listings.clear();
      this._listingsRoot = root;
    }
    let listing = this._listings.get(from);
    if (!listing) {
      const source = this.startingValueSource();
      listing = startingValueListing(root, from, source, this.listedStores(source));
      this._listings.set(from, listing);
    }
    return listing;
  }

  protected startingValueSource(): StartingValueSource {
    const program = this._view.program;
    const uris = Object.keys(program.scripts ?? {});
    const flows: { name: string; uri: string; line: number }[] = [];
    for (const locations of [
      program.sceneLocations,
      program.branchLocations,
      program.labelLocations,
    ]) {
      for (const [name, location] of Object.entries(locations ?? {})) {
        const uri = uris[location[0]];
        if (uri !== undefined) {
          flows.push({ name, uri, line: location[1] });
        }
      }
    }
    return {
      uris,
      flows,
      lineText: (uri, line) => this._scriptLineText?.(uri, line),
      storeTypes: program.storeTypes,
    };
  }

  protected listedStores(source: StartingValueSource): StartingValueItem[] {
    const root = this._view.root;
    if (this._listedStores?.root !== root) {
      const vm = this.scratchVm();
      vm.reset(0);
      const values = vm.saveValues().values;
      const defines = vm.defines();
      const instanceFields = new Map<string, readonly string[]>();
      for (const name of instanceStores(root, source, values, defines)) {
        const named = vm.defineOf([name]);
        if (named.ok) {
          instanceFields.set(name, fieldsOfDefine(defines, named));
        }
      }
      this._listedStores = {
        root,
        items: storeItemsOf(root, source, { values, defines, instanceFields }),
      };
    }
    return this._listedStores.items;
  }

  protected scratchVm(): Vm {
    return this._vm.sibling({ ...silentHost(this._host), progress: () => {} }, { saveHistory: this._saveHistory }).vm;
  }

  saveValuesOf(saveJSON: string): SaveValues {
    const vm = this.scratchVm();
    const loaded = vm.loadSave((JSON.parse(saveJSON) as SaveData).story);
    if (!loaded.ok) {
      throw new Error(loaded.failure.message);
    }
    return listedSaveValues(this._view.root, vm.saveValues());
  }

  protected placedValues<T>(values: Readonly<Record<string, T>>): Record<string, T> {
    const out: Record<string, T> = {};
    for (const [key, value] of Object.entries(values)) {
      if (!isFormKey(key)) {
        out[key] = value;
        continue;
      }
      const place = this._vm.placeSavedKey(key);
      if (place !== null) {
        out[place] = value;
      }
    }
    return out;
  }

  protected valuesOfSave(save: SaveSource): SaveValues {
    if (save.entry) {
      return {
        values: this.placedValues(save.entry.values),
        frames: save.entry.frames,
      };
    }
    const vm = this.scratchVm();
    const json = (JSON.parse(save.data) as SaveData).story;
    if (!vm.loadSave(json).ok) {
      const loaded = vm.loadSaveValues(json);
      if (!loaded.ok) {
        throw new Error(loaded.failure.message);
      }
    }
    if (save.edits?.length) {
      vm.applySaveValues(savedChanges(save.edits));
    }
    return listedSaveValues(this._view.root, vm.saveValues());
  }

  saveListing(save: SaveSource, start: string, keep: readonly string[] = []): SaveListed {
    const listing = this.startingValueListing(start);
    const kept = new Map<string, string>();
    for (const key of keep) {
      const place = isFormKey(key) ? this._vm.placeSavedKey(key) : null;
      if (place !== null && !kept.has(place)) {
        kept.set(place, key);
      }
    }
    const rowKeys = new Map<string, string>();
    for (const item of listing.items) {
      const form = isPlaceKey(item.key)
        ? (kept.get(item.key) ?? this._vm.savedKey(item.key))
        : null;
      if (form !== null) {
        rowKeys.set(item.key, form);
      }
    }
    const values = this.valuesOfSave(save);
    return {
      listing: {
        ...listing,
        items: listing.items.map((item) =>
          rowKeys.has(item.key) ? { ...item, key: rowKeys.get(item.key)! } : item,
        ),
      },
      values: {
        ...values,
        values: Object.fromEntries(
          Object.entries(values.values).map(([key, value]) => [rowKeys.get(key) ?? key, value]),
        ),
      },
    };
  }

  saveStartingValuesOf(save: SaveSource, start: string): StartingValueSet {
    return saveStartingValues(this.valuesOfSave(save), this.startingValueListing(start));
  }

  playedValuesOf(arrivals: ReadonlyMap<string, SceneArrival>): PlayedValues {
    const played: PlayedValues = {};
    for (const [scene, arrival] of arrivals) {
      if (this._view.root.flowNamed(scene)?.kind === SymbolKind.Scene) {
        setOwnEntry(played, scene, this.playedSetOf(scene, arrival));
      }
    }
    return played;
  }

  protected playedSetOf(scene: string, { entry, draw, turn, visitedAt }: SceneArrival): PlayedValueSet {
    const brought = this.saveStartingValuesOf({ data: "", entry }, scene);
    const values = playedRowsOf(brought, this.startingValueListing(scene), draw);
    const visited = Object.entries(this.placedValues(visitedAt)).filter(([key]) => Object.hasOwn(values, key));
    return { values, draw, turn, ...(visited.length > 0 ? { visitedAt: Object.fromEntries(visited) } : {}) };
  }

  protected sameValueKey(a: string, b: string): boolean {
    if (a === b) {
      return true;
    }
    if (!isFormKey(a) || !isFormKey(b)) {
      return false;
    }
    const place = this._vm.placeSavedKey(a);
    return place !== null && place === this._vm.placeSavedKey(b);
  }

  protected editedData(save: SaveSource, edits: readonly [string, string][]): string {
    const saveData = JSON.parse(save.data) as SaveData;
    const vm = this.scratchVm();
    const loaded = vm.loadSave(saveData.story);
    if (!loaded.ok) {
      throw new Error(loaded.failure.message);
    }
    vm.applySaveValues(savedChanges(edits));
    const saved = vm.toSave(loaded.report.header.gameVersion);
    if (!saved.ok) {
      throw new Error("The edited save could not be written.");
    }
    saveData.story = saved.save;
    return JSON.stringify(saveData);
  }

  editSave(save: SaveSource, key: string, value: string): SaveSource {
    if (isFormKey(key) && this._vm.placeSavedKey(key) === null) {
      throw new Error("The option or alternator is no longer in the script.");
    }
    const edits: [string, string][] = [
      ...(save.edits ?? []).filter(([edited]) => !this.sameValueKey(edited, key)),
      [key, value],
    ];
    const local = readLocalKey(key);
    const shared =
      local && save.entry ? sharedLocalFrames(save.entry.frames, local.frame, local.name) : [];
    const keys = local && shared.length ? shared.map((i) => localKey(i, local.name)) : [key];
    const entry: SaveValues | undefined = save.entry && {
      values: keys.reduce(
        (values, shown) => withSavedValue(values, shown, value),
        Object.fromEntries(
          Object.entries(save.entry.values).filter(([entered]) => !this.sameValueKey(entered, key)),
        ),
      ),
      frames: save.entry.frames.map((frame, i) =>
        local && (shared.length ? shared.includes(i) : i === local.frame)
          ? withSavedLocal(frame, local.name, value)
          : frame,
      ),
    };
    const kept = entry ? { entry } : {};
    if (saveRefusal(this._vm, save.data) !== null) {
      return { data: save.data, ...kept, edits };
    }
    return { data: this.editedData(save, edits), ...kept };
  }

  playableSave(save: SaveSource): SaveSource {
    const refusal = saveRefusal(this._vm, save.data);
    if (refusal !== null) {
      throw new Error(refusal);
    }
    if (!save.edits?.length) {
      return save;
    }
    return {
      data: this.editedData(save, save.edits),
      ...(save.entry ? { entry: save.entry } : {}),
    };
  }
}
