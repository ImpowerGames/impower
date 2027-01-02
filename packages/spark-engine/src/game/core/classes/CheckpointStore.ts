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
import {
  KEPT_LIMIT,
  KeptRuns,
  type KeepableEntry,
  type KeptCheckpoints,
  type LeavingCheckpoints,
} from "./KeptCheckpoints";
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

interface CheckpointEntry<Mark = unknown> extends KeepableEntry<Mark> {
  keyframe: boolean;
  snapshot: SnapshotId;
  body: CheckpointBody;
  addedBytes: number;
  rt: RuntimeCollections;
  chainStart: boolean;
  bytes: number;
  folded: boolean;
  pins: readonly CheckpointEntry<Mark>[];
  pinnedBy: number;
}

interface FollowingEntry<Mark> {
  readonly entries: readonly CheckpointEntry<Mark>[];
  readonly next: number;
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

const FOLDED = {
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
} satisfies Partial<CheckpointEntry>;

export class CheckpointStore<Mark = unknown, Route = unknown> {
  protected _entries: CheckpointEntry<Mark>[] = [];

  protected _host: CheckpointHost;
  protected _baseInterval: number;

  protected readonly _kept: KeptRuns<CheckpointEntry<Mark>, Mark, Route>;
  get kept(): readonly KeptCheckpoints<Mark, Route>[] {
    return this._kept.runs;
  }

  protected _chainEnd: RuntimeChain | null = null;

  protected _chainMemo: { index: number; chain: RuntimeChain } | null = null;

  protected _bytes = 0;

  protected _itemBytes = new WeakMap<object, number>();
  get bytes(): number {
    return this._bytes + (this._host.snapshotsSize([...this._holders.keys()]) ?? 0);
  }

  protected bytesWithin(budget: number): number {
    const held = [...this._holders.keys()];
    return this._bytes + (this._host.snapshotsSize(held, budget - this._bytes) ?? 0);
  }

  protected _holders = new Map<SnapshotId, CheckpointEntry<Mark>>();

  protected _uses = new Map<SnapshotId, number>();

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
    this._kept = new KeptRuns(options?.keptLimit ?? KEPT_LIMIT, (entry) =>
      this.free(entry),
    );
  }

  keep(count: number, leaving: LeavingCheckpoints<Mark, Route>): void {
    this.setAside(count, leaving);
    this._kept.trim();
  }

  restoreKept(
    kept: KeptCheckpoints<Mark, Route>,
    through: number,
    leaving: LeavingCheckpoints<Mark, Route>,
  ): { from: number; marks: (Mark | undefined)[] } | null {
    const run = this._kept.runs.find((other) => other === kept);
    if (!run || through < 0 || through >= run.length) {
      return null;
    }
    const from = Math.min(run.sharedWith(this._entries), through + 1);
    const entries = run.entries.slice(from, through + 1);
    for (const entry of entries) {
      this._kept.enterRun(entry);
    }
    this.setAside(from, leaving);
    for (const entry of entries) {
      this._entries.push(entry);
      this._bytes += entry.bytes;
      if (!entry.folded && !this._holders.has(entry.snapshot)) {
        this._holders.set(entry.snapshot, entry);
      }
    }
    this._chainEnd = null;
    this._foldExhaustedAt = -1;
    this._kept.use(run);
    this._kept.trim();
    return { from, marks: entries.map((entry) => entry.mark) };
  }

  dropKept(): void {
    this._kept.dropAll();
  }

  protected setAside(
    count: number,
    leaving: LeavingCheckpoints<Mark, Route>,
  ): void {
    const from = Math.max(0, count);
    if (from >= this._entries.length) {
      return;
    }
    for (const [index, entry] of this._entries.entries()) {
      if (entry.keptBy === 0) {
        entry.mark = leaving.markAt(index);
      }
    }
    this._kept.setAside(this._entries, leaving);
    this.cut(from);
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
    const pins = new Set<CheckpointEntry<Mark>>();
    const addedBytes = this.addedBytes(this.liveBefore(index), body);
    const bytes =
      ENTRY_BYTES + bodyBytes(body) + addedBytes + runtimeBytes(rt);
    if (holder !== undefined) {
      pins.add(holder);
    } else {
      for (const need of this._host.snapshotNeeds(snapshot) ?? []) {
        const needed = this._holders.get(need);
        if (needed !== undefined) {
          pins.add(needed);
        }
      }
      this._dropped.delete(snapshot);
    }
    for (const pinned of pins) {
      pinned.pinnedBy += 1;
    }
    this._uses.set(snapshot, (this._uses.get(snapshot) ?? 0) + 1);
    this._bytes += bytes;
    const entry: CheckpointEntry<Mark> = {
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
      mark: undefined,
      inRun: true,
      keptBy: 0,
    };
    this._entries.push(entry);
    if (holder === undefined) {
      this._holders.set(snapshot, entry);
    }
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
    this.chargeFollowing(this.followingIn(index), entry);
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
    let newest = this._entries.length - 1;
    while (newest > 0 && !this._entries[newest]!.keyframe) {
      newest--;
    }
    if (newest === this._foldExhaustedAt) {
      return folded;
    }
    let total = this.bytesWithin(budget);
    if (total <= budget) {
      return folded;
    }
    const first = Math.max(0, keep + 1);
    const foldAt = (i: number): boolean => {
      const entry = this._entries[i]!;
      if (entry.folded || entry.pinnedBy > 0) {
        return false;
      }
      const following = this.followingIn(i);
      for (const { entries, next } of following) {
        this.startChainAt(next, entries);
      }
      if (this._chainMemo?.index === i) {
        this._chainMemo = null;
      }
      this._bytes -= entry.bytes;
      this.stopHolding(entry);
      this.free(entry);
      Object.assign(entry, FOLDED);
      this.chargeFollowing(following, this.liveBefore(i));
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
          total = this.bytesWithin(budget);
        }
        from = next + 1;
      }
      for (let i = first; i < newest && total > budget; i++) {
        if (this._entries[i]!.keyframe && foldAt(i)) {
          progress = true;
          total = this.bytesWithin(budget);
        }
      }
    }
    if (total > budget) {
      this._foldExhaustedAt = newest;
    }
    return folded;
  }

  protected chargeFollowing(
    following: readonly FollowingEntry<Mark>[],
    before: CheckpointEntry | undefined,
  ): void {
    for (const { entries, next } of following) {
      const entry = entries[next]!;
      const change = this.chargeAdded(entry, before);
      if (entry.inRun) {
        this._bytes += change;
      }
    }
  }

  protected followingIn(index: number): FollowingEntry<Mark>[] {
    const entry = this._entries[index];
    return [this._entries, ...this._kept.runs.map(({ entries }) => entries)]
      .filter((entries) => entries[index] === entry)
      .map((entries) => {
        let next = index + 1;
        while (entries[next]?.folded) {
          next++;
        }
        return { entries, next };
      })
      .filter(({ entries, next }) => next < entries.length);
  }

  protected liveBefore(index: number): CheckpointEntry | undefined {
    let at = index - 1;
    while (this._entries[at]?.folded) {
      at--;
    }
    return this._entries[at];
  }

  protected chargeAdded(
    entry: CheckpointEntry,
    before: CheckpointEntry | undefined,
  ): number {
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

  protected free(entry: CheckpointEntry<Mark>): void {
    if (entry.folded) {
      return;
    }
    for (const pinned of entry.pins) {
      pinned.pinnedBy -= 1;
    }
    const uses = this._uses.get(entry.snapshot)! - 1;
    if (uses > 0) {
      this._uses.set(entry.snapshot, uses);
    } else {
      this._uses.delete(entry.snapshot);
      this.releaseSnapshot(entry.snapshot);
    }
  }

  protected startChainAt(
    index: number,
    entries: readonly CheckpointEntry<Mark>[],
  ): void {
    const entry = entries[index]!;
    if (entry.chainStart) {
      return;
    }
    const chain = this.chainAt(index, entries);
    const was = runtimeBytes(entry.rt);
    entry.rt = { pe: Array.from(chain.pe), ce: chain.ce.slice(), cde: chain.cde.slice() };
    entry.chainStart = true;
    const change = runtimeBytes(entry.rt) - was;
    entry.bytes += change;
    if (entry.inRun) {
      this._bytes += change;
    }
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

  protected chainAt(
    index: number,
    entries: readonly CheckpointEntry<Mark>[] = this._entries,
  ): Readonly<RuntimeChain> {
    const live = entries === this._entries;
    if (live && this._chainEnd && index === entries.length - 1) {
      return this._chainEnd;
    }
    const memo = live ? this._chainMemo : null;
    if (memo?.index === index) {
      return memo.chain;
    }
    let base = index;
    while (base > 0 && base !== memo?.index && !entries[base]!.chainStart) {
      base--;
    }
    const fromMemo = memo?.index === base;
    const first = entries[base]!;
    const chain = fromMemo
      ? copyChain(memo.chain)
      : {
          pe: new Set<RecencyEntry>(first.rt.pe),
          ce: first.rt.ce.slice(),
          cde: first.rt.cde.slice(),
        };
    for (let i = base + 1; i <= index; i++) {
      applyChanges(chain, entries[i]!.rt);
    }
    if (live && !fromMemo) {
      this._chainMemo = { index, chain };
    }
    return chain;
  }

  truncate(keepCount: number): void {
    const from = Math.max(0, keepCount);
    const first = this._entries[from];
    if (!first) {
      return;
    }
    for (const run of this._kept.runs) {
      if (run.entries[from] === first) {
        this._kept.drop(run);
      }
    }
    this.cut(from);
  }

  protected cut(from: number): void {
    this._chainEnd = null;
    this._foldExhaustedAt = -1;
    if (this._chainMemo && this._chainMemo.index >= from) {
      this._chainMemo = null;
    }
    while (this._entries.length > from) {
      const entry = this._entries.pop()!;
      this._bytes -= entry.bytes;
      this.stopHolding(entry);
      this._kept.leaveRun(entry);
    }
  }

  protected stopHolding(entry: CheckpointEntry<Mark>): void {
    if (this._holders.get(entry.snapshot) === entry) {
      this._holders.delete(entry.snapshot);
    }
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
