import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import {
  addsAfter,
  findTemplate,
  fromWord,
  getContextEntry,
  layoutStreamCallers,
  layoutStreams,
  type EntryPropOf,
  type StreamSettings,
  type TemplateCaller,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { StreamLane, StreamRun } from "../../../core/classes/presenters/streamRuns";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import { pageKey } from "../../../core/utils/pageKey";
import { keepSame } from "../../../core/utils/sameItems";
import type { UIContext } from "../media/PictureResolver";
import { showingName } from "../navigation/layoutPaths";
import type { UIState, UIStateStore } from "../state/UIStateStore";
import type { StreamAheadLine, StreamEntry, StreamRestart, StreamRunState, StreamState } from "../types/StreamState";
import type { LiveClears, StreamClear } from "../utils/liveClears";
import type { LiveStreamSettings } from "../utils/liveStreamSettings";
import {
  aheadLine,
  knownAfter,
  numberEntries,
  streamAt,
  streamEntry,
  streamKey,
  streamTemplate,
  writesWords,
  type StreamAt,
} from "../utils/streamTemplate";
import type { ScopeEnv, TemplatedScopes } from "../utils/templatedScopes";
import type { PageChannel } from "./PageChannel";

export interface StreamStackWrite {
  key: string;
  stack: StreamSettings["stack"];
}

export type SavedEntryField = "styles" | "attributes";

export interface StreamRecorderPort {
  sparkle(): SparkProgram["sparkle"];
  context(): UIContext;
  mountedEnv(key: string): ScopeEnv | undefined;
  mountedCaller(key: string): TemplateCaller | undefined;
  showingAt(layout: string): string;
  showingsAfter(events: readonly LayoutInstruction[]): readonly string[];
  showingsClosedBy(events: readonly LayoutInstruction[]): ReadonlySet<string>;
  endsLinesIn(instructions: Instructions, layout: string): boolean;
}

interface StreamBeat {
  readonly instructions: Instructions;
  readonly run: StreamRun | undefined;
  readonly number: number;
  readonly key: string;
  readonly events: readonly LayoutInstruction[];
  readonly states: Readonly<Record<string, StreamState>>;
  readonly ending: ReadonlyMap<string, StreamEntry>;
  readonly live: Record<string, StreamState>;
  readonly runs: Map<string, StreamRunState>;
  readonly aheads: Map<string, StreamAheadLine[]>;
  readonly stacks: StreamStackWrite[];
}

interface StreamLine {
  readonly node: StreamNode;
  readonly id: string;
  readonly at: StreamAt;
  readonly line: StreamEntry | undefined;
  readonly joins: boolean;
  readonly adds: boolean;
  readonly after: boolean;
}

interface LayoutBeat {
  readonly name: string;
  readonly closed: boolean;
  readonly clearedBy: readonly LayoutInstruction[];
  readonly adds: boolean;
  readonly entered: boolean;
  readonly repeated: boolean;
}

interface EntryOptions {
  readonly repeat: boolean;
  readonly carry?: number;
  readonly closed: boolean;
  readonly holdsOwn: boolean;
  readonly after: boolean;
  readonly propOf: EntryPropOf;
}

interface EntriesWrite {
  readonly before: StreamEntry[];
  readonly head: readonly StreamEntry[];
  readonly extended: StreamEntry | undefined;
  readonly joined: StreamEntry | undefined;
  readonly entry: StreamEntry | undefined;
  readonly reserved: readonly StreamEntry[];
  readonly restart: StreamRestart | undefined;
}

interface JoinedLine {
  readonly extended: StreamEntry | undefined;
  readonly carriedOn: StreamEntry | undefined;
  readonly restart: StreamRestart | undefined;
}

const keep = <T extends object, K extends keyof T>(record: T, key: K, value: T[K] | undefined): void => {
  if (value !== undefined) {
    record[key] = value;
  } else {
    delete record[key];
  }
};

const reservedIn = (stream: StreamState): readonly StreamEntry[] =>
  stream.entries.slice(stream.entries.length - (stream.reserved ?? 0));

const copyStream = (stream: StreamState): StreamState => ({
  ...stream,
  ...(stream.styles && { styles: { ...stream.styles } }),
  ...(stream.attributes && { attributes: { ...stream.attributes } }),
});

const startedIn = (stream: StreamState): StreamEntry[] =>
  stream.entries.slice(0, stream.entries.length - (stream.reserved ?? 0));

export class StreamRecorder {
  protected _line?: StreamAheadLine;

  protected _closing = new Map<string, StreamState>();

  protected _loaded = false;

  protected _resumed = false;

  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _page: Pick<PageChannel, "state">,
    protected readonly _clears: Pick<LiveClears, "streamAfter">,
    protected readonly _scopes: Pick<TemplatedScopes, "envOf" | "forLine" | "labelOf">,
    protected readonly _settings: Pick<LiveStreamSettings, "entryProps" | "turnOf">,
    protected readonly _port: StreamRecorderPort,
  ) {}

  protected get _state(): UIState {
    return this._store.state;
  }

  get line(): StreamAheadLine | undefined {
    return this._line;
  }

  get ended(): boolean {
    return Object.values(this._state.streams ?? {}).some((stream) => stream.ended);
  }

  stream(key: string): StreamState | undefined {
    return this._state.streams?.[key];
  }

  entries(layout: string, index = 0): readonly StreamEntry[] {
    return this.stream(streamKey(this._port.showingAt(layout), index))?.entries ?? [];
  }

  runLines(layout: string, index = 0, turns = false): number {
    const run = this.runOf(streamKey(this._port.showingAt(layout), index));
    return !run || run.ends || (turns && run.waited) ? 0 : run.lines;
  }

  protected runOf(key: string): StreamRunState | undefined {
    return ownEntry(this._state.streamRuns, key);
  }

  linesAhead(layout: string): readonly StreamAheadLine[] {
    return layoutStreams(this._port.sparkle(), showingName(layout))
      .map((_, index) => ownEntry(this._state.streamAhead, streamKey(layout, index)) ?? [])
      .reduce((longest, lines) => (lines.length > longest.length ? lines : longest), []);
  }

  loaded(): void {
    this._loaded = true;
    this._closing.clear();
    this._line = undefined;
    for (const stream of Object.values(this._state.streams ?? {})) {
      numberEntries(stream);
    }
  }

  started(): void {
    this._resumed = this._loaded;
    this._loaded = false;
  }

  shown(key: string): void {
    const resumed = this._resumed;
    this._resumed = false;
    if (!resumed) {
      return;
    }
    const beat = this._page.state.shown ?? 0;
    for (const stream of Object.values(this._state.streams ?? {})) {
      if (stream.key === key && stream.beat === beat - 1) {
        stream.beat = beat;
      }
    }
  }

  record(instructions: Instructions, run?: StreamRun): StreamStackWrite[] {
    const events = instructions.layout ?? [];
    const number = this._page.state.shown ?? 0;
    const states = this._state.streams ?? {};
    const ending = new Map(
      Object.entries(states).flatMap(([id, stream]): [string, StreamEntry][] =>
        stream.after && stream.beat !== number && !instructions.hold ? [[id, stream.after]] : [],
      ),
    );
    const before = new Map([...ending.keys()].map((id) => [id, copyStream(states[id]!)]));
    this._line = aheadLine(instructions);
    const beat: StreamBeat = {
      instructions,
      run,
      number,
      key: pageKey(instructions),
      events,
      states,
      ending,
      live: {},
      runs: new Map(),
      aheads: new Map(),
      stacks: [],
    };
    const closing = this._port.showingsClosedBy(events);
    for (const layout of this._port.showingsAfter(events)) {
      this.recordLayout(beat, layout, closing.has(layout));
    }
    this.keepClosing(beat, before);
    this.keepRecords(beat);
    return beat.stacks;
  }

  protected repeats({ instructions, number, states }: StreamBeat, id: string): boolean {
    return states[id]?.beat === number || Boolean(instructions.hold);
  }

  protected recordLayout(beat: StreamBeat, layout: string, closed: boolean): void {
    const { instructions, events } = beat;
    const name = showingName(layout);
    const lines = layoutStreams(this._port.sparkle(), name).map((node, index) =>
      this.lineAt(beat, node, { layout, index }),
    );
    const around: LayoutBeat = {
      name,
      closed,
      clearedBy: events.filter((event) => event.control === LayoutVerb.clear && event.name === name),
      adds: lines.some((stream) => stream.adds),
      entered: lines.some((stream) => stream.line !== undefined),
      repeated: Boolean(instructions.hold) || lines.some(({ id }) => this.repeats(beat, id)),
    };
    for (const line of lines) {
      this.recordLine(beat, around, line);
    }
  }

  protected lineAt(beat: StreamBeat, node: StreamNode, at: StreamAt): StreamLine {
    const { instructions, run, key, states, ending } = beat;
    const id = streamKey(at.layout, at.index);
    const line = this.entryFor(node, instructions, at);
    const pending = ending.get(id);
    const joins = pending !== undefined && !this.continuesEntry(node, line, pending, at);
    const { entryProps } = this._settings;
    const after = entryProps.startsAfter({
      template: line && this.resolvedTemplate(node, line, at),
      propOf: entryProps.propsAt(node, at, run?.lanes.get(id)?.gathering.reads ?? instructions),
      known: knownAfter(states[id], this.repeats(beat, id), key, (last) => this.continuesEntry(node, line, last, at)),
    });
    return { node, id, at, line, joins, adds: joins || (line !== undefined && !after), after };
  }

  protected recordLine(beat: StreamBeat, around: LayoutBeat, { node, id, at, line, joins, after }: StreamLine): void {
    const { instructions, states } = beat;
    const { name, closed, clearedBy, adds, entered, repeated } = around;
    const lane = beat.run?.lanes.get(id);
    const stream = states[id] ?? { entries: [], current: 0 };
    const repeat = this.repeats(beat, id);
    const takes = line !== undefined || joins;
    const started = startedIn(stream);
    const left = repeated || takes ? undefined : this._clears.streamAfter(node, id, started);
    const clears =
      left !== undefined &&
      left.entries !== started &&
      started.length > 0 &&
      this._port.endsLinesIn(instructions, name);
    const empties = clears && left.entries.length === 0;
    if (clears && !empties) {
      this.emptyDrawings(stream, left);
    }
    const turn = this._settings.turnOf(instructions, {
      node,
      at,
      lane,
      previous: this.runOf(id),
      closed,
      clearedBy,
      takes,
      repeat,
      entered,
      adds,
      empties,
    });
    beat.stacks.push({ key: id, stack: turn.stack });
    this.keepRun(beat, around, id, lane, turn.run);
    const reserves = lane !== undefined && !(turn.turns && !turn.clears);
    const ahead = repeat
      ? reservedIn(stream)
      : reserves
        ? this.entriesAhead(node, at, lane)
        : [];
    this.recordStream(
      stream,
      node,
      instructions,
      {
        repeat,
        carry: turn.carry,
        closed,
        holdsOwn: reserves && !this.endsAfter(node, at, lane, -1, line),
        after,
        propOf: this._settings.entryProps.propsAt(node, at, instructions),
      },
      ahead,
      at,
    );
    stream.beat = beat.number;
    stream.key = beat.key;
    keep(stream, "stack", turn.kept);
    beat.live[id] = stream;
  }

  protected emptyDrawings(stream: StreamState, { entries, emptied }: StreamClear): void {
    stream.entries = [...entries, ...reservedIn(stream)];
    stream.emptied = {
      ...stream.emptied,
      ...Object.fromEntries(emptied.map((drawing) => [drawing, (ownEntry(stream.emptied, drawing) ?? 0) + 1])),
    };
  }

  protected keepRun(
    { runs, aheads }: StreamBeat,
    { adds, entered, repeated }: LayoutBeat,
    id: string,
    lane: StreamLane | undefined,
    counted: StreamRunState,
  ): void {
    const held = ownEntry(this._state.streamAhead, id);
    const kept = repeated ? held : lane && keepSame(lane.ahead.map(aheadLine), held ?? []);
    if (kept && kept.length > 0) {
      aheads.set(id, kept);
    }
    if (repeated) {
      const previous = this.runOf(id);
      if (previous) {
        runs.set(id, previous);
      }
    } else if (adds || entered) {
      runs.set(id, counted);
    }
  }

  protected entriesAhead(node: StreamNode, at: StreamAt, lane: StreamLane): StreamEntry[] {
    return lane.ahead.flatMap((next, position) => {
      const entry = this.entryFor(node, next, at);
      return entry &&
        !entry.shown &&
        (!this.endsAfter(node, at, lane, position, entry) || !this.addsAfterAt(node, entry, at, lane.aheadReads[position]))
        ? [entry]
        : [];
    });
  }

  protected endsAfter(
    node: StreamNode,
    at: StreamAt,
    lane: StreamLane,
    position: number,
    from: StreamEntry | undefined,
  ): boolean {
    let last = position;
    let entry = from;
    while (last + 1 < lane.ahead.length) {
      const next = this.entryFor(node, lane.ahead[last + 1]!, at);
      if (!this.continuesEntry(node, next, entry, at)) {
        break;
      }
      entry = next;
      last += 1;
    }
    return last >= lane.ahead.length - 1;
  }

  protected keepClosing({ instructions, live }: StreamBeat, before: ReadonlyMap<string, StreamState>): void {
    this._closing.clear();
    for (const [id, stream] of before) {
      if ((!live[id] || live[id].restart?.closed) && this.joinPending(stream, streamAt(id), instructions)) {
        this._closing.set(id, stream);
      }
    }
  }

  protected keepRecords({ live, runs, aheads }: StreamBeat): void {
    keep(this._state, "streams", Object.keys(live).length > 0 ? live : undefined);
    keep(this._state, "streamRuns", runs.size > 0 ? Object.fromEntries(runs) : undefined);
    keep(this._state, "streamAhead", aheads.size > 0 ? Object.fromEntries(aheads) : undefined);
  }

  protected recordStream(
    stream: StreamState,
    node: StreamNode,
    instructions: Instructions,
    options: EntryOptions,
    ahead: readonly StreamEntry[],
    at: StreamAt,
  ): void {
    const { after, repeat } = options;
    if (repeat && stream.ended) {
      return;
    }
    delete stream.ended;
    const line = this.entryFor(node, instructions, at);
    const continues = (last: StreamEntry | undefined): boolean => this.continuesEntry(node, line, last, at);
    const ended = repeat ? stream.joined : stream.after;
    const carriedOn = !repeat && continues(ended) ? ended : undefined;
    const joining = carriedOn ? undefined : ended;
    const arriving = (entry: StreamEntry) =>
      this._settings.entryProps.arriving(entry, this.resolvedTemplate(node, entry, at), at, options.propOf);
    const extendsLast = (entries: readonly StreamEntry[]): boolean =>
      !after && !ended && continues(entries[entries.length - 1]);
    const restart = this.restartOf(stream, options, extendsLast);
    const before = this.entriesBefore(stream, repeat, restart).filter(
      (kept) => kept.id === undefined || kept.id !== joining?.id,
    );
    const extended = !restart?.closed && extendsLast(before) ? before[before.length - 1] : undefined;
    const head = restart
      ? before.slice(before.length - restart.carried).map((kept): StreamEntry => ({ ...kept, carried: true }))
      : before;
    const joined = restart?.closed || !joining ? undefined : repeat ? joining : arriving(joining);
    const { entry, next } = this.ownLine(stream, line, options, { extended, carriedOn, restart }, arriving);
    const reserved = repeat
      ? ahead
      : [
          ...(after && entry && options.holdsOwn ? [entry] : []),
          ...keepSame(
            ahead.map((upcoming, index): StreamEntry => ({ ...upcoming, id: next + index })),
            reservedIn(stream),
          ),
        ];
    if (restart && !repeat) {
      stream.cleared = (stream.cleared ?? 0) + 1;
      delete stream.emptied;
    }
    stream.next = next;
    this.keepEntries(stream, after, { before, head, extended, joined, entry, reserved, restart });
  }

  protected keepEntries(
    stream: StreamState,
    after: boolean,
    { before, head, extended, joined, entry, reserved, restart }: EntriesWrite,
  ): void {
    const count = extended ? head.length - 1 : head.length;
    const kept = head.slice(0, count);
    const absorbed = restart ? before : before.slice(count);
    stream.entries = [...kept, ...(joined ? [joined] : []), ...(entry && !after ? [entry] : []), ...reserved];
    stream.current = count + (joined ? 1 : 0);
    keep(stream, "restart", restart);
    keep(stream, "reserved", reserved.length > 0 ? reserved.length : undefined);
    keep(stream, "after", after ? entry : undefined);
    keep(stream, "joined", joined);
    this.dropStyles(stream, kept);
    keep(stream, "absorbed", absorbed.length > 0 ? absorbed : undefined);
  }

  protected restartOf(
    stream: StreamState,
    { repeat, closed, carry }: EntryOptions,
    extendsLast: (entries: readonly StreamEntry[]) => boolean,
  ): StreamRestart | undefined {
    if (repeat) {
      return stream.restart;
    }
    if (closed) {
      return { carried: 0, closed: true };
    }
    if (carry === undefined) {
      return undefined;
    }
    const started = startedIn(stream);
    return { carried: Math.min(extendsLast(started) ? Math.max(carry, 1) : carry, started.length) };
  }

  protected entriesBefore(stream: StreamState, repeat: boolean, restart: StreamRestart | undefined): StreamEntry[] {
    if (!repeat) {
      return startedIn(stream);
    }
    const absorbed = stream.absorbed ?? [];
    return restart ? absorbed : [...startedIn(stream).slice(0, stream.current), ...absorbed];
  }

  protected ownLine(
    stream: StreamState,
    line: StreamEntry | undefined,
    { after, repeat }: EntryOptions,
    { extended, carriedOn, restart }: JoinedLine,
    arriving: (entry: StreamEntry) => StreamEntry,
  ): { entry: StreamEntry | undefined; next: number } {
    const next = stream.next ?? 0;
    const shown = repeat ? (after ? stream.after : stream.entries[stream.current]) : undefined;
    const id = extended?.id ?? shown?.id ?? carriedOn?.id ?? next;
    const added = extended ?? (after ? undefined : shown);
    const own: StreamEntry | undefined = line && {
      ...line,
      id,
      ...(extended && (restart || extended.carried) ? { carried: true as const } : {}),
      ...(added?.from ? { from: added.from } : {}),
    };
    return {
      entry: own && !after && !added ? arriving(own) : own,
      next: line && !repeat && !extended && !carriedOn ? id + 1 : next,
    };
  }

  protected dropStyles(stream: StreamState, kept: readonly StreamEntry[]): void {
    const ids = new Set(kept.map(({ id }) => id));
    for (const key of Object.keys(stream.styles ?? {})) {
      if (!ids.has(Number(key))) {
        delete stream.styles![Number(key)];
      }
    }
  }

  protected addsAfterAt(node: StreamNode, entry: StreamEntry, at: StreamAt, reads: Instructions | undefined): boolean {
    return addsAfter(this.resolvedTemplate(node, entry, at), this._settings.entryProps.propsAt(node, at, reads));
  }

  protected continuesEntry(
    node: StreamNode,
    line: StreamEntry | undefined,
    last: StreamEntry | undefined,
    at: StreamAt,
  ): boolean {
    return Boolean(
      line?.shown &&
        last &&
        this.resolvedTemplate(node, last, at) === this.resolvedTemplate(node, line, at) &&
        Object.keys(line.shown).every((target) => ownEntry(last.text, target)),
    );
  }

  resolvedTemplate(node: StreamNode, entry: StreamEntry, at: StreamAt): ElementNode | undefined {
    if (entry.templateKey === undefined) {
      return node.templates[entry.template];
    }
    return (
      findTemplate(node.templates, entry.template, entry.templateKey) ??
      node.templates[
        this.templateFor(
          node,
          {
            text: entry.text,
            ...(entry.variant ? { variant: entry.variant } : {}),
            ...(entry.speaker ? { speaker: { character: entry.speaker } } : {}),
          } as Instructions,
          at,
        )
      ]
    );
  }

  envOf(layout: string, template: ElementNode): ScopeEnv {
    const nodes = layoutStreams(this._port.sparkle(), showingName(layout));
    const index = nodes.findIndex((node) => node.templates.includes(template));
    return index < 0 ? {} : this.scopeEnv(nodes[index]!, { layout, index });
  }

  scopeEnv(node: StreamNode, at: StreamAt): ScopeEnv {
    return this._scopes.envOf(at.layout, node, this._port.mountedEnv(streamKey(at.layout, at.index)));
  }

  templateFor(node: StreamNode, instructions: Instructions, at: StreamAt): number {
    if (instructions.passedLayouts?.includes(at.layout)) {
      return -1;
    }
    const sparkle = this._port.sparkle();
    let env: ScopeEnv | undefined;
    const envOf = () => (env ??= this.scopeEnv(node, at));
    const caller =
      this._port.mountedCaller(streamKey(at.layout, at.index)) ??
      layoutStreamCallers(sparkle, showingName(at.layout))[at.index];
    const cueParenTarget = this.cueParenTarget();
    return streamTemplate(node, instructions, {
      labelOf: (child, key) => this._scopes.labelOf(at.layout, child, key, envOf),
      ...(sparkle?.components ? { components: sparkle.components } : {}),
      ...(caller ? { caller } : {}),
      around: showingName(at.layout),
      ...(cueParenTarget ? { cueParenTarget } : {}),
    });
  }

  protected cueParenTarget(): string | undefined {
    return this._port.context()?.config?.["interpreter"]?.fallbacks?.text_cue;
  }

  protected entryFor(node: StreamNode, instructions: Instructions, at: StreamAt): StreamEntry | undefined {
    const text = Object.fromEntries(
      Object.entries(instructions.text ?? {}).filter(([target]) => !target.startsWith("choice ")),
    );
    if (!writesWords(text, this.cueParenTarget())) {
      return undefined;
    }
    const template = this._scopes.forLine(instructions, () => this.templateFor(node, instructions, at));
    if (template < 0) {
      return undefined;
    }
    return streamEntry(node, template, instructions, text);
  }

  originWord(node: StreamNode, entry: StreamEntry, at: StreamAt): string | undefined {
    return entry.from ?? fromWord(this.resolvedTemplate(node, entry, at));
  }

  avatarOf(entry: StreamEntry): string {
    const character = entry.speaker
      ? (getContextEntry(this._port.context(), "character", entry.speaker) as { avatar?: unknown } | undefined)
      : undefined;
    const named = character?.avatar;
    return typeof named === "string"
      ? named
      : named != null && typeof named === "object" && "$name" in named && typeof named.$name === "string"
        ? named.$name
        : "";
  }

  saveEntry(field: SavedEntryField, target: string, values: Record<string, string | null> | null, waiting: boolean): void {
    for (const stream of Object.values(this._state.streams ?? {})) {
      const waitingId = stream.entries[stream.current]?.id;
      const ids = waiting
        ? stream.entries.length - (stream.reserved ?? 0) > stream.current && waitingId !== undefined
          ? [waitingId]
          : []
        : Object.keys(stream[field] ?? {})
            .map(Number)
            .filter((id) => ownEntry(stream[field]?.[id], target));
      for (const id of ids) {
        const map = (stream[field] ??= {});
        const entries: Record<string, Readonly<Record<string, string>>> = { ...map[id] };
        if (values) {
          const state = { ...ownEntry(entries, target) };
          for (const [k, v] of Object.entries(values)) {
            setOwnEntry(state, k, v ?? "");
          }
          setOwnEntry(entries, target, state);
        } else {
          delete entries[target];
        }
        map[id] = entries;
      }
    }
  }

  entryKeys(field: SavedEntryField, target: string): Set<string> {
    const keys = new Set<string>();
    for (const stream of Object.values(this._state.streams ?? {})) {
      for (const entry of Object.values(stream[field] ?? {})) {
        Object.keys(ownEntry(entry, target) ?? {}).forEach((key) => keys.add(key));
      }
    }
    return keys;
  }

  protected joinPending(stream: StreamState, at: StreamAt, reads?: Instructions): boolean {
    const node = layoutStreams(this._port.sparkle(), showingName(at.layout))[at.index];
    if (!stream.after || !node) {
      return false;
    }
    this.recordStream(
      stream,
      node,
      {} as Instructions,
      {
        repeat: false,
        closed: false,
        holdsOwn: false,
        after: false,
        propOf: this._settings.entryProps.propsAt(node, at, reads),
      },
      [],
      at,
    );
    stream.ended = true;
    return true;
  }

  end(): [key: string, stream: StreamState][] {
    return Object.entries(this._state.streams ?? {}).filter(([id, stream]) => this.joinPending(stream, streamAt(id)));
  }

  takeClosing(layout: string): [key: string, stream: StreamState][] {
    const joined = [...this._closing].filter(([key]) => streamAt(key).layout === layout);
    for (const [key] of joined) {
      this._closing.delete(key);
    }
    return joined;
  }

  forgetClosing(): void {
    this._closing.clear();
  }
}
