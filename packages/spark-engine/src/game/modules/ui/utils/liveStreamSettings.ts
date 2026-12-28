import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import {
  liveStreamProps,
  readStreamProp,
  streamPropOf,
  streamSettingOf,
  layoutStreams,
  writtenStreamProp,
  type StreamSettings,
} from "@impower/sparkdown/src/compiler/syntax";
import type { StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { Game } from "../../../core/classes/Game";
import {
  liveSettingLayouts,
  readSettings,
  type RefusedSetting,
  type StreamLane,
  type StreamReading,
} from "../../../core/classes/presenters/streamRuns";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import type { StreamRunState } from "../types/StreamState";
import { showingName } from "../navigation/layoutPaths";
import { LiveEntryProps } from "./liveEntryProps";
import { refusedStreamProp } from "./refusedPropMessages";
import { RefusedProps } from "./refusedProps";
import { streamKey, type StreamAt } from "./streamTemplate";
import type { ScopeEnv, TemplatedScopes } from "./templatedScopes";

export interface StreamSettingsReads {
  game(): Game;
  scopes(): TemplatedScopes;
  trapped<T>(read: () => T): { value: T };
  stackOf(at: StreamAt): StreamSettings["stack"] | undefined;
  envAt(node: StreamNode, at: StreamAt): ScopeEnv;
}

export interface StreamBeat {
  node: StreamNode;
  at: StreamAt;
  lane: StreamLane | undefined;
  previous: StreamRunState | undefined;
  closed: boolean;
  clearedBy: readonly LayoutInstruction[];
  takes: boolean;
  repeat: boolean;
  entered: boolean;
  adds: boolean;
  empties: boolean;
}

export interface StreamTurn {
  stack: StreamSettings["stack"];
  kept: StreamSettings["stack"] | undefined;
  turns: boolean;
  clears: boolean;
  carry: number | undefined;
  run: StreamRunState;
}

const endedBefore = ({ replace }: StreamSettings, previous: StreamRunState | undefined): boolean =>
  !previous || Boolean(previous.ends) || (replace === "run" && Boolean(previous.waited));

const runAfter = (
  { node, lane, previous }: StreamBeat,
  fresh: boolean,
  unturned: boolean,
): StreamRunState => ({
  lines: (fresh ? 0 : (previous?.lines ?? 0)) + 1,
  ...(!lane || lane.ends ? { ends: true as const } : {}),
  ...(lane?.waits && !lane.ends && liveStreamProps(node).includes("replace") ? { waited: true as const } : {}),
  ...(unturned ? { unturned: true as const } : {}),
});

export class LiveStreamSettings {
  protected _refused: RefusedProps;

  readonly entryProps: LiveEntryProps;

  constructor(protected _reads: StreamSettingsReads) {
    this._refused = new RefusedProps(() => this._reads.game());
    this.entryProps = new LiveEntryProps(_reads, this._refused);
  }

  readingOf(node: StreamNode, at: StreamAt): StreamReading {
    const envOf = () => this._reads.envAt(node, at);
    return readSettings(node, (name) => this._reads.scopes().valueOf(at.layout, node, name, envOf));
  }

  turnOf(line: Instructions, beat: StreamBeat): StreamTurn {
    const { node, at, lane, closed, clearedBy, takes, adds, empties } = beat;
    const id = streamKey(showingName(at.layout), at.index);
    const { settings, refused } =
      lane?.gathering ?? this._reads.scopes().forLine(line, () => this.readingOf(node, at));
    const restarted = closed || clearedBy.length > 0;
    const clearing = this.carryAtClear(clearedBy, at.index) ?? { carry: settings.carry, refused };
    const ended = endedBefore(settings, beat.previous);
    const turns = settings.replace === "run" && (ended || Boolean(beat.previous?.unturned) || !beat.entered);
    const replaces = turns && adds;
    const clears = restarted || replaces || empties;
    const carried = Math.min(restarted ? clearing.carry : Infinity, replaces ? settings.carry : Infinity);
    this.warnRefused(node, id, [
      ...(takes ? refused : []),
      ...(restarted && !closed ? clearing.refused.filter(({ name }) => name === "carry") : []),
    ]);
    const stack = closed ? settings.stack : this.stackAfter(beat, settings);
    return {
      stack,
      kept: this.restacks(node) ? stack : undefined,
      turns,
      clears,
      carry: empties ? 0 : clears ? carried : undefined,
      run: runAfter(beat, restarted || ended, turns && !clears),
    };
  }

  restacks(node: StreamNode): boolean {
    return liveStreamProps(node).includes("stack");
  }

  protected stackAfter({ node, at, takes, repeat }: StreamBeat, { stack }: StreamSettings): StreamSettings["stack"] {
    return takes && !repeat ? stack : (this.keptStack(node, at) ?? stack);
  }

  stackAtMount(node: StreamNode, at: StreamAt, env: ScopeEnv): StreamSettings["stack"] {
    const known = this.keptStack(node, at);
    if (known) {
      return known;
    }
    const scopes = this._reads.scopes();
    const envOf = () => scopes.envOf(at.layout, node, env);
    const { value } = this._reads.trapped(() =>
      readSettings(node, (name) => (name === "stack" ? scopes.valueOf(at.layout, node, name, envOf) : undefined)),
    );
    return value.settings.stack;
  }

  noteClears(beats: readonly Instructions[]): void {
    const game = this._reads.game();
    const scopes = this._reads.scopes();
    const layouts = liveSettingLayouts(game);
    const events = layouts.length > 0 ? beats.flatMap((beat) => Object.values(beat.layout ?? {}).flat()) : [];
    for (const event of events) {
      if (event.control !== LayoutVerb.clear || event.carry || !layouts.includes(event.name)) {
        continue;
      }
      const nodes = layoutStreams(game.program?.sparkle, event.name);
      if (nodes.some((node) => liveStreamProps(node).includes("carry"))) {
        const layout = game.module.ui.showingOf(event.name);
        event.carry = scopes.apart(() =>
          nodes.map((node, index) => {
            if (!liveStreamProps(node).includes("carry")) {
              return streamSettingOf("carry", writtenStreamProp(node, "carry"));
            }
            const envOf = () => this._reads.envAt(node, { layout, index });
            return scopes.valueOf(layout, node, "carry", envOf) ?? null;
          }),
        );
      }
    }
  }

  protected keptStack(node: StreamNode, at: StreamAt): StreamSettings["stack"] | undefined {
    return this.restacks(node) ? this._reads.stackOf(at) : undefined;
  }

  forgetRefused(): void {
    this._refused.forget();
  }

  protected carryAtClear(
    clearedBy: readonly LayoutInstruction[],
    index: number,
  ): { carry: number; refused: RefusedSetting[] } | undefined {
    const cleared = clearedBy.findLast((event) => event.carry);
    const got = cleared?.carry?.[index];
    if (got === undefined) {
      return undefined;
    }
    const refused = got !== null && !readStreamProp("carry", got).valid;
    return { carry: streamSettingOf("carry", got), refused: refused ? [{ name: "carry", got }] : [] };
  }

  protected warnRefused(node: StreamNode, id: string, refused: readonly RefusedSetting[]): void {
    for (const { name, got } of refused) {
      this._refused.report(id, refusedStreamProp(name, got), streamPropOf(node, name));
    }
  }
}
