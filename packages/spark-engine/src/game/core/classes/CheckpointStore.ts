import type {
  SnapshotId,
  VmSnapshots,
} from "@impower/sparkdown/src/vm";
import type { RecencyEntry } from "./RecencySet";

export interface RuntimeCollections {
  pe: RecencyEntry[];
  ce: { options: string[]; selected: number }[];
  cde: { selected: boolean }[];
}

export interface CheckpointHost
  extends Pick<
    VmSnapshots,
    "captureBeat" | "releaseSnapshot" | "snapshotNeeds" | "snapshotsSize"
  > {
  snapshotRuntime(): RuntimeCollections;
  drainRuntime(): RuntimeCollections | null;
  saveWithoutStory(): string;
  saveOf(snapshot: SnapshotId): string | null;
  durableExecuted(executed: RecencyEntry[]): RecencyEntry[];
}

export interface StoredCheckpoint {
  readonly snapshot: SnapshotId;
  readonly body: string;
  readonly runtime: RuntimeCollections;
}

export interface RestorePoint {
  readonly snapshot: SnapshotId;
  readonly body: string;
  readonly executed: ReadonlySet<RecencyEntry>;
  readonly ce: readonly Readonly<RuntimeCollections["ce"][number]>[];
  readonly cde: readonly Readonly<RuntimeCollections["cde"][number]>[];
}

interface CheckpointEntry {
  keyframe: boolean;
  snapshot: SnapshotId;
  body: string;
  rt: RuntimeCollections;
  chainStart: boolean;
  bytes: number;
  folded: boolean;
  pins: number[];
  pinnedBy: number;
}

interface RuntimeChain {
  pe: Set<RecencyEntry>;
  ce: RuntimeCollections["ce"];
  cde: RuntimeCollections["cde"];
}

const ENTRY_BYTES = 96;
const SLOT_BYTES = 8;
const RECORD_BYTES = 32;

const NO_RUNTIME: RuntimeCollections = { pe: [], ce: [], cde: [] };

const FOLDED: CheckpointEntry = {
  keyframe: false,
  snapshot: -1,
  body: "",
  rt: NO_RUNTIME,
  chainStart: false,
  bytes: 0,
  folded: true,
  pins: [],
  pinnedBy: 0,
};

export class CheckpointStore {
  protected _entries: CheckpointEntry[] = [];

  protected _host: CheckpointHost;
  protected _baseInterval: number;

  protected _chainEnd: RuntimeChain | null = null;

  protected _chainMemo: { index: number; chain: RuntimeChain } | null = null;

  protected _bytes = 0;
  get bytes(): number {
    return this._bytes + (this._host.snapshotsSize([...this._holders.keys()]) ?? 0);
  }

  protected _holders = new Map<SnapshotId, number>();

  protected _handedOut = new Map<SnapshotId, number>();

  protected _dropped = new Set<SnapshotId>();

  protected readonly _returned = new FinalizationRegistry<SnapshotId>(
    (snapshot) => {
      const held = (this._handedOut.get(snapshot) ?? 1) - 1;
      if (held > 0) {
        this._handedOut.set(snapshot, held);
        return;
      }
      this._handedOut.delete(snapshot);
      if (this._dropped.delete(snapshot)) {
        this._host.releaseSnapshot(snapshot);
      }
    },
  );

  protected _foldExhaustedAt = -1;

  get stats(): {
    total: number;
    keyframes: number;
    deltas: number;
    folded: number;
  } {
    let keyframes = 0;
    let folded = 0;
    for (const e of this._entries) {
      if (e.folded) {
        folded++;
      } else if (e.keyframe) {
        keyframes++;
      }
    }
    const total = this._entries.length;
    return { total, keyframes, deltas: total - keyframes - folded, folded };
  }

  constructor(host: CheckpointHost, options?: { baseInterval?: number }) {
    this._host = host;
    this._baseInterval = Math.max(1, options?.baseInterval ?? 50);
  }

  get length(): number {
    return this._entries.length;
  }

  capture(): void {
    const index = this._entries.length;
    const keyframe = index % this._baseInterval === 0;
    const snapshot = this._host.captureBeat(keyframe ? "keyframe" : "delta");
    const changes = this._host.drainRuntime();
    const body = this._host.saveWithoutStory();
    let chainStart = index === 0 || changes === null;
    let chain = this._chainEnd;
    if (changes !== null && !chainStart) {
      chain ??= copyChain(this.chainAt(index - 1));
      applyChanges(chain, changes);
      chainStart =
        keyframe && !sameCollections(chain, this._host.snapshotRuntime());
    }
    let rt: RuntimeCollections;
    if (chainStart || changes === null) {
      rt = this._host.snapshotRuntime();
      chain = {
        pe: new Set<RecencyEntry>(rt.pe),
        ce: rt.ce.slice(),
        cde: rt.cde.slice(),
      };
    } else {
      rt = changes;
    }
    this._chainEnd = chain;
    const holder = this._holders.get(snapshot);
    const pins = new Set<number>();
    const bytes = ENTRY_BYTES + body.length * 2 + runtimeBytes(rt);
    if (holder !== undefined) {
      pins.add(holder);
    } else {
      for (const need of this._host.snapshotNeeds(snapshot) ?? []) {
        const at = this._holders.get(need);
        if (at !== undefined) {
          pins.add(at);
        }
      }
      this._holders.set(snapshot, index);
      this._dropped.delete(snapshot);
    }
    for (const at of pins) {
      this._entries[at]!.pinnedBy += 1;
    }
    this._bytes += bytes;
    this._entries.push({
      keyframe,
      snapshot,
      body,
      rt,
      chainStart,
      bytes,
      folded: false,
      pins: [...pins],
      pinnedBy: 0,
    });
  }

  replaceModuleState(index: number, module: string, state: unknown): void {
    const entry = this._entries[index];
    if (!entry || entry.folded) {
      return;
    }
    const save = JSON.parse(entry.body);
    if (!save.modules || !Object.hasOwn(save.modules, module)) {
      return;
    }
    save.modules[module] = state;
    const body = JSON.stringify(save);
    const bytes = (body.length - entry.body.length) * 2;
    entry.body = body;
    entry.bytes += bytes;
    this._bytes += bytes;
  }

  charge(index: number, bytes: number): void {
    const entry = this._entries[index];
    if (entry && !entry.folded) {
      entry.bytes += bytes;
      this._bytes += bytes;
    }
  }

  isFolded(index: number): boolean {
    return this._entries[index]?.folded ?? false;
  }

  fold(budget: number, keep: number): number[] {
    const folded: number[] = [];
    let total = this.bytes;
    if (total <= budget) {
      return folded;
    }
    let newest = this._entries.length - 1;
    while (newest > 0 && !this._entries[newest]!.keyframe) {
      newest--;
    }
    if (newest === this._foldExhaustedAt) {
      return folded;
    }
    const first = Math.max(0, keep + 1);
    const foldAt = (i: number): boolean => {
      const entry = this._entries[i]!;
      if (entry.folded || entry.pinnedBy > 0) {
        return false;
      }
      let next = i + 1;
      while (this._entries[next]!.folded) {
        next++;
      }
      this.startChainAt(next);
      if (this._chainMemo?.index === i) {
        this._chainMemo = null;
      }
      this.release(i);
      this._entries[i] = { ...FOLDED };
      folded.push(i);
      return true;
    };
    let progress = true;
    while (progress && total > budget) {
      progress = false;
      let from = first;
      while (from < newest && total > budget) {
        let next = from;
        while (next < newest && !this._entries[next]!.keyframe) {
          next++;
        }
        let segment = false;
        for (let i = next - 1; i >= from; i--) {
          segment = foldAt(i) || segment;
        }
        if (segment) {
          progress = true;
          total = this.bytes;
        }
        from = next + 1;
      }
      for (let i = first; i < newest && total > budget; i++) {
        if (this._entries[i]!.keyframe && foldAt(i)) {
          progress = true;
          total = this.bytes;
        }
      }
    }
    if (total > budget) {
      this._foldExhaustedAt = newest;
    }
    return folded;
  }

  protected release(index: number): void {
    const entry = this._entries[index]!;
    this._bytes -= entry.bytes;
    for (const at of entry.pins) {
      const pinned = this._entries[at];
      if (pinned) {
        pinned.pinnedBy -= 1;
      }
    }
    if (this._holders.get(entry.snapshot) === index) {
      this._holders.delete(entry.snapshot);
      if (this._handedOut.has(entry.snapshot)) {
        this._dropped.add(entry.snapshot);
      } else {
        this._host.releaseSnapshot(entry.snapshot);
      }
    }
  }

  protected startChainAt(index: number): void {
    const entry = this._entries[index]!;
    if (entry.chainStart) {
      return;
    }
    const rt = this.runtimeAt(index);
    const was = runtimeBytes(entry.rt);
    entry.rt = { pe: rt.pe, ce: rt.ce.slice(), cde: rt.cde.slice() };
    entry.chainStart = true;
    const now = runtimeBytes(entry.rt);
    entry.bytes += now - was;
    this._bytes += now - was;
  }

  getJson(index: number): string | null {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= this._entries.length ||
      this._entries[index]!.folded
    ) {
      return null;
    }
    return this.reconstruct(index);
  }

  at(index: number): string | null {
    const n = this._entries.length;
    const i = index < 0 ? n + index : index;
    if (i < 0 || i >= n || this._entries[i]!.folded) {
      return null;
    }
    return this.reconstruct(i);
  }

  checkpointAt(index: number): StoredCheckpoint | null {
    const i = this.liveIndex(index);
    if (i === null) {
      return null;
    }
    const entry = this._entries[i]!;
    return this.handOut({
      snapshot: entry.snapshot,
      body: entry.body,
      runtime: this.runtimeAt(i),
    });
  }

  restorePointAt(index: number): RestorePoint | null {
    const i = this.liveIndex(index);
    if (i === null) {
      return null;
    }
    const entry = this._entries[i]!;
    const chain = this.chainAt(i);
    if (chain === this._chainEnd) {
      this._chainEnd = null;
      this._chainMemo = { index: i, chain };
    }
    return this.handOut({
      snapshot: entry.snapshot,
      body: entry.body,
      executed: chain.pe,
      ce: chain.ce,
      cde: chain.cde,
    });
  }

  protected liveIndex(index: number): number | null {
    const n = this._entries.length;
    const i = index < 0 ? n + index : index;
    if (!Number.isInteger(i) || i < 0 || i >= n || this._entries[i]!.folded) {
      return null;
    }
    return i;
  }

  protected handOut<T extends { readonly snapshot: SnapshotId }>(checkpoint: T): T {
    this._handedOut.set(
      checkpoint.snapshot,
      (this._handedOut.get(checkpoint.snapshot) ?? 0) + 1,
    );
    this._returned.register(checkpoint, checkpoint.snapshot);
    return checkpoint;
  }

  snapshotOf(index: number): SnapshotId | undefined {
    const entry = this._entries[index];
    return entry && !entry.folded ? entry.snapshot : undefined;
  }

  jsonOf(checkpoint: StoredCheckpoint): string | null {
    const story = this._host.saveOf(checkpoint.snapshot);
    if (story === null) {
      return null;
    }
    const save = JSON.parse(checkpoint.body);
    save["story"] = story;
    const rt = checkpoint.runtime;
    save["runtime"] = runtimeJson({
      ...rt,
      pe: this._host.durableExecuted(rt.pe),
    });
    return JSON.stringify(save);
  }

  snapshotAt(
    index: number,
  ): { snapshot: SnapshotId; save: Record<string, any> } | null {
    const entry = this._entries[index];
    if (!entry || entry.folded) {
      return null;
    }
    const save = JSON.parse(entry.body);
    save["runtime"] = runtimeJson(this.runtimeAt(index));
    return { snapshot: entry.snapshot, save };
  }

  protected runtimeAt(index: number): RuntimeCollections {
    const chain = this.chainAt(index);
    return { pe: Array.from(chain.pe), ce: chain.ce.slice(), cde: chain.cde.slice() };
  }

  protected chainAt(index: number): Readonly<RuntimeChain> {
    if (this._chainEnd && index === this._entries.length - 1) {
      return this._chainEnd;
    }
    const memo = this._chainMemo;
    if (memo?.index === index) {
      return memo.chain;
    }
    let base = index;
    while (base > 0 && base !== memo?.index && !this._entries[base]!.chainStart) {
      base--;
    }
    const fromMemo = memo?.index === base;
    const first = this._entries[base]!;
    const chain = fromMemo
      ? copyChain(memo.chain)
      : {
          pe: new Set<RecencyEntry>(first.rt.pe),
          ce: first.rt.ce.slice(),
          cde: first.rt.cde.slice(),
        };
    for (let i = base + 1; i <= index; i++) {
      applyChanges(chain, this._entries[i]!.rt);
    }
    if (!fromMemo) {
      this._chainMemo = { index, chain };
    }
    return chain;
  }

  truncate(keepCount: number): void {
    const kept = Math.max(0, Math.min(keepCount, this._entries.length));
    if (kept < this._entries.length) {
      this._chainEnd = null;
      this._foldExhaustedAt = -1;
    }
    if (this._chainMemo && this._chainMemo.index >= kept) {
      this._chainMemo = null;
    }
    for (let i = this._entries.length - 1; i >= kept; i--) {
      this.release(i);
    }
    this._entries.length = kept;
  }

  protected reconstruct(index: number): string | null {
    const entry = this._entries[index]!;
    const replay = () => this.runtimeAt(index);
    return this.jsonOf({
      snapshot: entry.snapshot,
      body: entry.body,
      get runtime() {
        return replay();
      },
    });
  }
}

const runtimeBytes = (rt: RuntimeCollections): number => {
  let bytes = SLOT_BYTES * rt.pe.length + SLOT_BYTES * 2 * rt.cde.length;
  for (const c of rt.ce) {
    bytes += RECORD_BYTES + SLOT_BYTES * c.options.length;
  }
  return bytes;
};

const applyChanges = (chain: RuntimeChain, changes: RuntimeCollections): void => {
  for (const p of changes.pe) {
    chain.pe.delete(p);
    chain.pe.add(p);
  }
  for (const c of changes.ce) {
    chain.ce.push(c);
  }
  for (const c of changes.cde) {
    chain.cde.push(c);
  }
};

const copyChain = (chain: Readonly<RuntimeChain>): RuntimeChain => ({
  pe: new Set(chain.pe),
  ce: chain.ce.slice(),
  cde: chain.cde.slice(),
});

const sameCollections = (chain: RuntimeChain, live: RuntimeCollections): boolean => {
  if (
    chain.pe.size !== live.pe.length ||
    chain.ce.length !== live.ce.length ||
    chain.cde.length !== live.cde.length
  ) {
    return false;
  }
  let i = 0;
  for (const p of chain.pe) {
    if (p !== live.pe[i++]) {
      return false;
    }
  }
  for (let j = 0; j < live.ce.length; j++) {
    const a = chain.ce[j]!;
    const b = live.ce[j]!;
    if (
      a !== b &&
      (a.selected !== b.selected ||
        a.options.length !== b.options.length ||
        a.options.some((o, k) => o !== b.options[k]))
    ) {
      return false;
    }
  }
  for (let j = 0; j < live.cde.length; j++) {
    if (chain.cde[j]!.selected !== live.cde[j]!.selected) {
      return false;
    }
  }
  return true;
};

const runtimeJson = (rt: RuntimeCollections): string =>
  JSON.stringify({
    pathsExecutedThisFrame: rt.pe,
    choicesEncountered: rt.ce,
    conditionsEncountered: rt.cde,
  });
