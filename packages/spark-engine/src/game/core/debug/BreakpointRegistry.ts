import { ownEntry } from "../utils/ownEntry";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { chunkOfAddress } from "@impower/sparkdown/src/program/ProgramChunk";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { Vm, WatchedCapture } from "@impower/sparkdown/src/vm";
import type { ProgramView } from "../program/ProgramView";
import type { Breakpoint } from "../types/Breakpoint";
import type { SaveData } from "../types/SaveData";
import {
  programAssignmentAddresses,
  programBreakpointLines,
  programEntryCode,
  programFunctionAddress,
  runsAfterReset,
} from "../utils/programBreakpoints";

export interface DataWatch {
  dataId: string;
  scope?: string;
  name: string;
}

export class BreakpointRegistry {
  protected readonly _view: ProgramView;

  protected readonly _vm: Pick<Vm, "variables" | "setWatches">;

  protected _requestedBreakpoints: {
    lines: { file: string; line: number }[];
    functions: { name: string }[];
    data: { dataId: string }[];
  } = { lines: [], functions: [], data: [] };

  protected _lineBreakAddresses = new Set<ProgramAddress>();

  protected _functionBreakAddresses = new Set<ProgramAddress>();

  protected _breakAddresses: ProgramAddress[] = [];
  get addresses(): ProgramAddress[] {
    return this._breakAddresses;
  }

  protected _dataWatches: DataWatch[] = [];
  get watches(): readonly DataWatch[] {
    return this._dataWatches;
  }

  protected _entryCode: { root: ProgramRoot; addresses: Set<number> } | null =
    null;

  constructor(view: ProgramView, vm: Pick<Vm, "variables" | "setWatches">) {
    this._view = view;
    this._vm = vm;
  }

  entryCode(): Set<number> {
    const root = this._view.root;
    if (this._entryCode?.root !== root) {
      this._entryCode = { root, addresses: programEntryCode(root) };
    }
    return this._entryCode.addresses;
  }

  possibleLines(search: Parameters<typeof programBreakpointLines>[1]): number[] {
    return programBreakpointLines(this._view.root, search);
  }

  resolve(): void {
    this.setLines(this._requestedBreakpoints.lines);
    this.setFunctions(this._requestedBreakpoints.functions);
    this.setData(this._requestedBreakpoints.data);
  }

  protected joinBreakAddresses(): void {
    this._breakAddresses = [
      ...new Set([...this._lineBreakAddresses, ...this._functionBreakAddresses]),
    ];
  }

  protected programBreakpoint(
    address: number | undefined,
    message: string,
  ): Breakpoint {
    const location =
      address === undefined ? undefined : this._view.locationOf(address);
    if (!location) {
      return { verified: false, reason: "failed", message };
    }
    return {
      verified: true,
      location: {
        uri: location.uri,
        range: {
          start: { line: location.startLine, character: 0 },
          end: { line: location.startLine, character: 0 },
        },
      },
    };
  }

  protected firstInSource(addresses: number[]): number | undefined {
    let first: number | undefined;
    let key: [number, number, number] | undefined;
    for (const address of addresses) {
      const location = this._view.locationOf(address);
      if (!location) {
        continue;
      }
      const at: [number, number, number] = [
        this._view.scripts.indexOf(location.uri),
        location.startLine,
        location.startColumn,
      ];
      if (
        !key ||
        at[0] < key[0] ||
        (at[0] === key[0] &&
          (at[1] < key[1] || (at[1] === key[1] && at[2] < key[2])))
      ) {
        first = address;
        key = at;
      }
    }
    return first;
  }

  setLines(breakpoints: { file: string; line: number }[]): Breakpoint[] {
    this._requestedBreakpoints.lines = breakpoints;
    const root = this._view.root;
    this._lineBreakAddresses = new Set();
    const actual = breakpoints.map((b) => {
      const address = root.addressAt(b.file, b.line, {
        functions: true,
      });
      const at =
        address === undefined
          ? undefined
          : root.position(chunkOfAddress(address));
      if (at && !runsAfterReset(root, at.sequence)) {
        return this.programBreakpoint(
          undefined,
          "A declaration runs before the story starts",
        );
      }
      if (address !== undefined) {
        this._lineBreakAddresses.add(address);
      }
      return this.programBreakpoint(
        address,
        "No statement to stop at here.",
      );
    });
    this.joinBreakAddresses();
    return actual;
  }

  setFunctions(functionBreakpoints: { name: string }[]): Breakpoint[] {
    this._requestedBreakpoints.functions = functionBreakpoints;
    this._functionBreakAddresses = new Set();
    const { program, root, scripts } = this._view;
    const actual = functionBreakpoints.map((b) => {
      const declared = ownEntry(program.functionLocations, b.name);
      const address = programFunctionAddress(
        root,
        b.name,
        declared && scripts[declared[0]] !== undefined
          ? {
              uri: scripts[declared[0]]!,
              line: declared[1],
              column: declared[2],
            }
          : undefined,
      );
      if (address !== undefined) {
        this._functionBreakAddresses.add(address);
      }
      return this.programBreakpoint(
        address,
        "No instruction found at the breakpoint",
      );
    });
    this.joinBreakAddresses();
    return actual;
  }

  setData(dataBreakpoints: { dataId: string }[]): Breakpoint[] {
    this._requestedBreakpoints.data = dataBreakpoints;
    const root = this._view.root;
    let globals: Set<string> | undefined;
    const isGlobal = (name: string): boolean => {
      globals ??= new Set(
        (this._vm.variables({ kind: "globals" }) ?? []).map((v) => v.name),
      );
      return globals.has(name);
    };
    const watches: DataWatch[] = [];
    const actual = dataBreakpoints.map((b) => {
      const dot = b.dataId.lastIndexOf(".");
      const scope = dot < 0 ? undefined : b.dataId.slice(0, dot);
      const name = dot < 0 ? b.dataId : b.dataId.slice(dot + 1);
      const { assignments, declarations } = programAssignmentAddresses(
        root,
        b.dataId,
        (symbol, isFunction) =>
          isFunction || symbol >= 0 ? root.labelOf(symbol) : "global decl",
      );
      const exists =
        scope === undefined
          ? isGlobal(name)
          : assignments.length > 0 || declarations.length > 0;
      if (!exists) {
        return this.programBreakpoint(
          undefined,
          "No variable found at the breakpoint",
        );
      }
      watches.push({ dataId: b.dataId, scope, name });
      const first =
        scope === undefined
          ? (this.firstInSource(declarations) ??
            this.firstInSource(assignments))
          : (this.firstInSource(assignments) ??
            this.firstInSource(declarations));
      return first === undefined
        ? { verified: true }
        : this.programBreakpoint(first, "No variable found at the breakpoint");
    });
    this._dataWatches = watches;
    this._vm.setWatches(
      watches.map((watch) => ({ scope: watch.scope ?? null, name: watch.name })),
    );
    this.joinBreakAddresses();
    return actual;
  }

  watchedCells(
    captures: readonly WatchedCapture[],
  ): NonNullable<SaveData["watchedCells"]> {
    return captures.map((capture) => ({
      dataId: this._dataWatches[capture.watch]!.dataId,
      savedAs: capture.savedAs,
      lineage: capture.lineage,
    }));
  }

  watchedInSave(watchedCells: SaveData["watchedCells"]): WatchedCapture[] {
    const watched: WatchedCapture[] = [];
    if (!Array.isArray(watchedCells)) {
      return watched;
    }
    for (const entry of watchedCells) {
      const watch = this._dataWatches.findIndex((w) => w.dataId === entry?.dataId);
      if (
        watch >= 0 &&
        Number.isInteger(entry?.savedAs) &&
        Number.isInteger(entry?.lineage) &&
        !watched.some((capture) => capture.watch === watch)
      ) {
        watched.push({ watch, savedAs: entry.savedAs, lineage: entry.lineage });
      }
    }
    return watched;
  }
}
