import { getCharacterIdentifier } from "@impower/sparkdown/src/compiler/syntax";
import type {
  CompiledDirective,
  StoryCue,
  StoryPart,
  Value,
} from "@impower/sparkdown/src/vm";
import { Module } from "../../../core/classes/Module";
import type { HeldState } from "../../../core/saves/checkpointBody";
import type { Instructions } from "../../../core/types/Instructions";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import {
  InterpreterContextView,
  type Cue,
  type InterpreterContextSource,
} from "../context/InterpreterContextView";
import {
  StoryLineParser,
  type StoryLineParseResult,
} from "../parse/StoryLineParser";
import {
  BeatQueueStore,
  type AppendBeatOptions,
  type InterpreterState,
  type ShownBox,
} from "../queue/BeatQueueStore";
import { QueueCopies } from "../queue/QueueCopies";
import { BeatTimelineCompiler } from "../timeline/BeatTimelineCompiler";
import type { Chunk } from "../types/Chunk";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { InterpreterBuiltins } from "../types/InterpreterBuiltins";
import type { Phrase } from "../types/Phrase";

export type { AppendBeatOptions, Cue, InterpreterState, ShownBox };

export interface InterpreterConfig {}

export interface InterpreterMessageMap extends Record<string, any> {}

export interface AssetNoticePort {
  notice(kind: "image" | "audio", names: string[]): void;
}

export class InterpreterModule extends Module<
  InterpreterState,
  InterpreterMessageMap,
  InterpreterBuiltins
> {
  protected _presenting?: boolean;

  protected _collectingDirectives = false;

  protected readonly _assetNotice: AssetNoticePort = {
    notice: (kind, names) => {
      this._game.module?.assets?.notice(kind, names);
    },
  };

  protected readonly _contextView = new InterpreterContextView(
    this.createContextSource(),
  );

  protected readonly _parser = new StoryLineParser(this._contextView, {
    createImageChunk: (directive) => this.createImageChunk(directive),
    createAudioChunk: (directive) => this.createAudioChunk(directive),
    createLayoutChunk: (directive) => this.createLayoutChunk(directive),
    createCutsceneChunk: (directive) => this.createCutsceneChunk(directive),
  });

  protected readonly _timeline = new BeatTimelineCompiler(this._contextView);

  protected readonly _copies = new QueueCopies();

  protected readonly _queueStore = new BeatQueueStore({
    contextView: this._contextView,
    parser: this._parser,
    timeline: this._timeline,
    getState: () => this._state,
    parseLine: (content, target, options) => this.parse(content, target, { ...options, queued: true }),
    resolveCue: (written) => this.resolveCue(written),
  });

  protected createContextSource(): InterpreterContextSource {
    const self = this;
    return {
      get context() {
        return self.context;
      },
      get sparkle() {
        return self._game?.program?.sparkle;
      },
      get presenting() {
        return self._presenting;
      },
    };
  }

  override getStored(): string[] {
    return [];
  }

  override onInit(): void {
    this.setup();
  }

  override onProgramUpdate(): void {
    this.setup();
    this._queueStore.clearBoxAndRouting();
  }

  setup(): void {
    this._contextView.setup();
  }

  getCharacterIdentifier(characterName: string): string {
    return getCharacterIdentifier(characterName);
  }

  merge(a: Instructions, b: Instructions, prefix = false): void {
    this._queueStore.merge(a, b, prefix);
  }

  joinLayoutBefore(beat: Instructions, earlier: Instructions): Instructions | undefined {
    return this._queueStore.joinLayoutBefore(beat, earlier);
  }

  queue(
    tables: readonly Value[],
    choices: readonly (readonly StoryPart[])[],
    content: readonly StoryPart[],
    source?: ScriptLocation,
    presented?: boolean,
  ): void {
    const presenting = this._presenting;
    this._presenting = presented;
    try {
      this._queueStore.queueBeat(tables, choices, content, source);
    } finally {
      this._presenting = presenting;
    }
  }

  override heldState(): HeldState {
    return this._copies.heldState(this._state);
  }

  copyState(): InterpreterState {
    return this._copies.copyState(this._state);
  }

  shouldFlush(): boolean {
    return this._queueStore.shouldFlush();
  }

  get hasQueuedBeats(): boolean {
    return this._queueStore.hasQueuedBeats;
  }

  get queuedBeats(): readonly Instructions[] {
    return this._queueStore.queuedBeats;
  }

  get nextBeat(): Instructions | undefined {
    return this._queueStore.nextBeat;
  }

  requeue(instructions: Instructions): void {
    this._queueStore.requeue(instructions);
  }

  flush(): Instructions | undefined {
    return this._queueStore.flush();
  }

  clearQueuedBeats(): void {
    this._queueStore.clearQueuedBeats();
  }

  plainText(content: readonly StoryPart[]): string {
    const target = "plain";
    const instructions = this.parse(content, target, { choice: true, playsDirectives: false });
    return (instructions.text?.[target] ?? []).map((event) => event.text ?? "").join("");
  }

  parse(
    content: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ): Instructions {
    const wasCollecting = this._collectingDirectives;
    this._collectingDirectives = true;
    let parsed: StoryLineParseResult;
    try {
      parsed = this._parser.parse(content, target, options);
    } finally {
      this._collectingDirectives = wasCollecting;
    }
    this.forwardNoticedAssets(parsed);
    const result = this.chunksToInstructions(parsed.phrases, [], target, options);
    if (parsed.shownEvents !== undefined) result.extended = { [target]: parsed.shownEvents };
    return options?.queued ? result : this._queueStore.holdUnplayed(result);
  }

  protected forwardNoticedAssets(parsed: StoryLineParseResult): void {
    if (parsed.noticedImages.length > 0) {
      this._assetNotice.notice("image", parsed.noticedImages);
    }
    if (parsed.noticedAudio.length > 0) {
      this._assetNotice.notice("audio", parsed.noticedAudio);
    }
  }

  protected resolveCue(written: StoryCue): Cue {
    return this._contextView.resolveCue(written);
  }

  protected getMinSynthDuration(
    synth: { envelope?: Record<string, number> } | undefined,
  ): number {
    return this._contextView.getMinSynthDuration(synth);
  }

  protected createImageChunk(directive: CompiledDirective): Chunk {
    const chunk = this._parser.createImageChunk(directive);
    if (!this._collectingDirectives && chunk.control !== "hide" && chunk.assets?.length) {
      this._assetNotice.notice("image", chunk.assets);
    }
    return chunk;
  }

  protected createLayoutChunk(directive: CompiledDirective): Chunk {
    return this._parser.createLayoutChunk(directive);
  }

  protected createCutsceneChunk(directive: CompiledDirective): Chunk {
    const chunk = this._parser.createCutsceneChunk(directive);
    if (!this._collectingDirectives && chunk.target) {
      this._assetNotice.notice("image", [chunk.target]);
    }
    return chunk;
  }

  protected createAudioChunk(directive: CompiledDirective): Chunk {
    const chunk = this._parser.createAudioChunk(directive);
    if (
      !this._collectingDirectives &&
      (chunk.control === "play" || chunk.control === "queue") &&
      chunk.assets?.length
    ) {
      this._assetNotice.notice("audio", chunk.assets);
    }
    return chunk;
  }

  protected createAssetChunk(
    directive: CompiledDirective,
    tag: string,
    defaultControl: string,
    defaultTarget: string | undefined,
  ): Chunk {
    return this._parser.createAssetChunk(directive, tag, defaultControl, defaultTarget);
  }

  protected chunksToInstructions(
    allPhrases: Phrase[],
    uuids: string[],
    target: string,
    options?: InstructionOptions,
  ): Instructions {
    return this._timeline.compile(allPhrases, uuids, target, options);
  }
}
