import { getCharacterIdentifier } from "@impower/sparkdown/src/compiler/utils/getCharacterIdentifier";
import type { Value } from "@impower/sparkdown/src/vm";
import { Module } from "../../../core/classes/Module";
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
    assetClauses: (kind, parsed) => this.assetClauses(kind, parsed),
    createImageChunk: (content) => this.createImageChunk(content),
    createAudioChunk: (content) => this.createAudioChunk(content),
    createLoadChunk: (content) => this.createLoadChunk(content),
    createLayoutChunk: (content) => this.createLayoutChunk(content),
    createCutsceneChunk: (content) => this.createCutsceneChunk(content),
  });

  protected readonly _timeline = new BeatTimelineCompiler(this._contextView);

  protected readonly _queueStore = new BeatQueueStore({
    contextView: this._contextView,
    parser: this._parser,
    timeline: this._timeline,
    getState: () => this._state,
    parseLine: (content, target, options) => this.parse(content, target, options),
    resolveCue: (declaration) => this.resolveCue(declaration),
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
    choices: string[],
    content: string,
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

  plainText(content: string): string {
    const target = "plain";
    const instructions = this.parse(content, target, { choice: true });
    return (instructions.text?.[target] ?? []).map((event) => event.text ?? "").join("");
  }

  parse(content: string, target: string, options?: InstructionOptions): Instructions {
    const wasCollecting = this._collectingDirectives;
    this._collectingDirectives = true;
    let parsed: StoryLineParseResult;
    try {
      parsed = this._parser.parse(content, target, options);
    } finally {
      this._collectingDirectives = wasCollecting;
    }
    this.forwardNoticedAssets(parsed);
    return this.chunksToInstructions(parsed.phrases, [], target, options);
  }

  protected forwardNoticedAssets(parsed: StoryLineParseResult): void {
    if (parsed.noticedImages.length > 0) {
      this._assetNotice.notice("image", parsed.noticedImages);
    }
    if (parsed.noticedAudio.length > 0) {
      this._assetNotice.notice("audio", parsed.noticedAudio);
    }
  }

  protected resolveCue(characterDeclaration: string): Cue {
    return this._contextView.resolveCue(characterDeclaration);
  }

  protected getMinSynthDuration(
    synth: { envelope?: Record<string, number> } | undefined,
  ): number {
    return this._contextView.getMinSynthDuration(synth);
  }

  protected createImageChunk(imageTagContent: string): Chunk {
    const chunk = this._parser.createImageChunk(imageTagContent);
    if (!this._collectingDirectives && chunk.control !== "hide" && chunk.assets?.length) {
      this._assetNotice.notice("image", chunk.assets);
    }
    return chunk;
  }

  protected createLayoutChunk(layoutTagContent: string): Chunk {
    return this._parser.createLayoutChunk(layoutTagContent);
  }

  protected createLoadChunk(loadTagContent: string): Chunk {
    return this._parser.createLoadChunk(loadTagContent);
  }

  protected createCutsceneChunk(cutsceneTagContent: string): Chunk {
    const chunk = this._parser.createCutsceneChunk(cutsceneTagContent);
    if (!this._collectingDirectives && chunk.target) {
      this._assetNotice.notice("image", [chunk.target]);
    }
    return chunk;
  }

  protected createAudioChunk(audioTagContent: string): Chunk {
    const chunk = this._parser.createAudioChunk(audioTagContent);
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
    assetTagContent: string,
    tag: string,
    defaultControl: string,
    defaultTarget: string | undefined,
  ): Chunk {
    return this._parser.createAssetChunk(assetTagContent, tag, defaultControl, defaultTarget);
  }

  protected assetClauses(
    ...args: Parameters<StoryLineParser["assetClauses"]>
  ): ReturnType<StoryLineParser["assetClauses"]> {
    return this._parser.assetClauses(...args);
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
