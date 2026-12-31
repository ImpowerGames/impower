import type {
  SnapshotId,
  VmSnapshots,
} from "@impower/sparkdown/src/vm";
import {
  itemCount,
  itemsAddedAfter,
  readCheckpointBody,
  withModuleState,
  type CheckpointBody,
  type HeldState,
} from "../saves/checkpointBody";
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
  saveWithoutStory(): CheckpointBody;
  saveOf(snapshot: SnapshotId): string | null;
  durableExecuted(executed: RecencyEntry[]): RecencyEntry[];
}

export interface StoredCheckpoint {
  readonly snapshot: SnapshotId;
  readonly body: CheckpointBody;
  readonly runtime: RuntimeCollections;
}

export interface RestorePoint {
  readonly snapshot: SnapshotId;
  readonly body: CheckpointBody;
  readonly executed: ReadonlySet<RecencyEntry>;
  readonly ce: readonly Readonly<RuntimeCollections["ce"][number]>[];
  readonly cde: readonly Readonly<RuntimeCollections["cde"][number]>[];
}

interface CheckpointEntry {
  keyframe: boolean;
  snapshot: SnapshotId;
  body: CheckpointBody;
  addedBytes: number;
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

const KEPT_LIMIT = 2048;

const NO_RUNTIME: RuntimeCollections = { pe: [], ce: [], cde: [] };

interface KeptTail<Mark, Route> {
  from: number;
  entries: CheckpointEntry[];
  marks: Mark[];
  route: Route;
  holders: Map<SnapshotId, number>;
}

export interface KeptCheckpoints<Route> {
  readonly from: number;
  readonly length: number;
  readonly route: Route;
}

const FOLDED: CheckpointEntry = {
  keyframe: false,
  snapshot: -1,
  body: { json: "", parts: [] },
  addedBytes: 0,
  rt: NO_RUNTIME,
  chainStart: false,
  bytes: 0,
  folded: true,
  pins: [],
  pinnedBy: 0,
};

export class CheckpointStore<Mark = unknown, Route = unknown> {
  protected _entries: CheckpointEntry[] = [];

  protected _host: CheckpointHost;
  protected _baseInterval: number;
  protected _keptLimit: number;

  protected _kept: KeptTail<Mark, Route> | null = null;

  protected _chainEnd: RuntimeChain | null = null;

  protected _chainMemo: { index: number; chain: RuntimeChain } | null = null;

  protected _bytes = 0;

  protected _itemBytes = new WeakMap<object, number>();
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

  constructor(
    host: CheckpointHost,
    options?: { baseInterval?: number; keptLimit?: number },
  ) {
    this._host = host;
    this._baseInterval = Math.max(1, options?.baseInterval ?? 50);
    this._keptLimit = Math.max(0, options?.keptLimit ?? KEPT_LIMIT);
  }

  get kept(): KeptCheckpoints<Route> | null {
    const kept = this._kept;
    return kept
      ? { from: kept.from, length: kept.entries.length, route: kept.route }
      : null;
  }

  keep(
    count: number,
    routeOf: () => Route,
    markAt: (index: number) => Mark,
  ): void {
    const n = this._entries.length;
    const from = Math.max(0, Math.min(count, n));
    const kept = this._kept;
    if (kept && from >= kept.from) {
      this.truncate(from);
      return;
    }
    const until = kept ? kept.from : n;
    this.truncate(until);
    if (from === until) {
      return;
    }
    if (kept) {
      this.chargeAdded(kept.entries.find(isLive), this.liveBefore(until));
    }
    if (!this._entries[from]!.folded) {
      this.startChainAt(from);
    }
    const entries = this._entries.splice(from);
    const marks: Mark[] = [];
    const holders = new Map<SnapshotId, number>();
    for (let i = 0; i < entries.length; i++) {
      const index = from + i;
      marks.push(markAt(index));
      this._bytes -= entries[i]!.bytes;
      const snapshot = entries[i]!.snapshot;
      if (this._holders.get(snapshot) === index) {
        this._holders.delete(snapshot);
        holders.set(snapshot, index);
      }
    }
    this._chainEnd = null;
    this._foldExhaustedAt = -1;
    if (this._chainMemo && this._chainMemo.index >= from) {
      this._chainMemo = null;
    }
    if (kept) {
      entries.push(...kept.entries);
      marks.push(...kept.marks);
      for (const [snapshot, index] of kept.holders) {
        holders.set(snapshot, index);
      }
    }
    this._kept = {
      from,
      entries,
      marks,
      route: kept ? kept.route : routeOf(),
      holders,
    };
    this.trimKept(this._keptLimit);
  }

  keptSnapshotOf(index: number): SnapshotId | undefined {
    const kept = this._kept;
    const entry = kept?.entries[index - kept.from];
    return entry && !entry.folded ? entry.snapshot : undefined;
  }

  keptMarkOf(index: number): Mark | undefined {
    const kept = this._kept;
    return kept?.marks[index - kept.from];
  }

  restoreKept(through: number): Mark[] | null {
    const kept = this._kept;
    if (!kept || through < kept.from || through >= kept.from + kept.entries.length) {
      return null;
    }
    this.truncate(kept.from);
    const count = through - kept.from + 1;
    const entries = kept.entries.splice(0, count);
    const marks = kept.marks.splice(0, count);
    for (const [snapshot, index] of kept.holders) {
      if (index <= through) {
        kept.holders.delete(snapshot);
        this._holders.set(snapshot, index);
        this._dropped.delete(snapshot);
      }
    }
    this.chargeAdded(entries.find(isLive), this.liveBefore(this._entries.length));
    for (const entry of entries) {
      this._bytes += entry.bytes;
    }
    this._entries.push(...entries);
    this._chainEnd = null;
    this._foldExhaustedAt = -1;
    kept.from = through + 1;
    const next = kept.entries[0];
    if (!next) {
      this._kept = null;
    } else if (!next.folded && !next.chainStart) {
      const chain = copyChain(this.chainAt(through));
      applyChanges(chain, next.rt);
      const was = runtimeBytes(next.rt);
      next.rt = { pe: Array.from(chain.pe), ce: chain.ce, cde: chain.cde };
      next.chainStart = true;
      next.bytes += runtimeBytes(next.rt) - was;
    }
    return marks;
  }

  dropKept(): void {
    this.trimKept(0);
  }

  protected trimKept(limit: number): void {
    const kept = this._kept;
    if (!kept) {
      return;
    }
    while (kept.entries.length > limit) {
      this.releaseKept(kept.from + kept.entries.length - 1);
      kept.entries.pop();
      kept.marks.pop();
    }
    if (kept.entries.length === 0) {
      this._kept = null;
    }
  }

  protected releaseKept(index: number): void {
    const kept = this._kept!;
    const entry = kept.entries[index - kept.from]!;
    for (const at of entry.pins) {
      const pinned =
        at < kept.from ? this._entries[at] : kept.entries[at - kept.from];
      if (pinned) {
        pinned.pinnedBy -= 1;
      }
    }
    if (kept.holders.get(entry.snapshot) === index) {
      kept.holders.delete(entry.snapshot);
      this.releaseSnapshot(entry.snapshot);
    }
  }

  protected releaseSnapshot(snapshot: SnapshotId): void {
    if (this._handedOut.has(snapshot)) {
      this._dropped.add(snapshot);
    } else {
      this._host.releaseSnapshot(snapshot);
    }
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
    if (holder === undefined && this._kept?.holders.delete(snapshot)) {
      this.dropKept();
    }
    const pins = new Set<number>();
    const addedBytes = this.addedBytes(this.liveBefore(index), body);
    const bytes =
      ENTRY_BYTES + bodyBytes(body) + addedBytes + runtimeBytes(rt);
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
      addedBytes,
      rt,
      chainStart,
      bytes,
      folded: false,
      pins: [...pins],
      pinnedBy: 0,
    });
  }

  replaceModuleState(index: number, module: string, held: HeldState): void {
    const entry = this._entries[index];
    if (!entry || entry.folded) {
      return;
    }
    const body = withModuleState(entry.body, module, held);
    if (!body) {
      return;
    }
    const bytes = bodyBytes(body) - bodyBytes(entry.body);
    entry.body = body;
    entry.bytes += bytes;
    this._bytes += bytes;
    this._bytes += this.chargeAdded(entry, this.liveBefore(index));
    this._bytes += this.chargeAdded(
      this._entries.slice(index + 1).find(isLive),
      entry,
    );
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
      this._bytes += this.chargeAdded(this._entries[next], this.liveBefore(i));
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

  protected liveBefore(index: number): CheckpointEntry | undefined {
    let at = index - 1;
    while (this._entries[at]?.folded) {
      at--;
    }
    return this._entries[at];
  }

  protected chargeAdded(
    entry: CheckpointEntry | undefined,
    before: CheckpointEntry | undefined,
  ): number {
    if (!entry) {
      return 0;
    }
    const addedBytes = this.addedBytes(before, entry.body);
    const change = addedBytes - entry.addedBytes;
    entry.addedBytes = addedBytes;
    entry.bytes += change;
    return change;
  }

  protected addedBytes(
    before: CheckpointEntry | undefined,
    body: CheckpointBody,
  ): number {
    return itemsAddedAfter(before?.body, body).reduce(
      (sum, item) => sum + this.itemBytes(item),
      0,
    );
  }

  protected itemBytes(item: object): number {
    const known = this._itemBytes.get(item);
    if (known !== undefined) {
      return known;
    }
    const bytes = JSON.stringify(item).length * 2;
    this._itemBytes.set(item, bytes);
    return bytes;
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
      this.releaseSnapshot(entry.snapshot);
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
    const save = readCheckpointBody(checkpoint.body);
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
    const save = readCheckpointBody(entry.body);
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
    if (this._kept && keepCount < this._kept.from) {
      this.dropKept();
    }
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

const bodyBytes = ({ json, parts }: CheckpointBody): number =>
  parts.reduce(
    (bytes, part) => bytes + SLOT_BYTES * itemCount(part),
    json.length * 2,
  );

const isLive = ({ folded }: CheckpointEntry): boolean => !folded;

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
