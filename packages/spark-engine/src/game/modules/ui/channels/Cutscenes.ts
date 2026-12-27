import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { CutsceneInstruction } from "../../../core/types/Instruction";
import { PlayCutsceneMessage, type PlayCutsceneParams } from "../classes/messages/PlayCutsceneMessage";
import { SkipCutsceneMessage } from "../classes/messages/SkipCutsceneMessage";
import type { PictureResolver, UIContext } from "../media/PictureResolver";
import { layoutAnimation, type AnimationContext } from "../utils/lineAnimations";
import type { BeatPlayback } from "./BeatPlayback";

export interface CutscenePort {
  context(): UIContext;
  nextTriggerId(): number;
  enableTrigger(id: number): void;
  stopMusic(over: number): void;
  emit(message: NotificationMessage<string, unknown>): void;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
}

const MUSIC_FADE = 0.5;

export class Cutscenes {
  constructor(
    protected readonly _pictures: Pick<PictureResolver, "getMovieMixer" | "getVideoSrcByName">,
    protected readonly _playback: Pick<BeatPlayback, "showsMovieStill">,
    protected readonly _port: CutscenePort,
  ) {}

  run(cutscene: CutsceneInstruction & { playId?: number }): number {
    const id = this._port.nextTriggerId();
    const src = this._pictures.getVideoSrcByName(cutscene.name);
    if (!src) {
      this._port.enableTrigger(id);
      return id;
    }
    const { config, system } = this._port.context();
    const previewing = system.previewing != null && system.previewing !== false;
    if (!previewing && config?.movie?.stop_music !== false) {
      this._port.stopMusic(MUSIC_FADE);
    }
    if (system.simulating) {
      this._port.enableTrigger(id);
      return id;
    }
    void this._port
      .emitSettled(PlayCutsceneMessage.type.request(this.paramsOf(cutscene, src)))
      .then(() => this._port.enableTrigger(id));
    return id;
  }

  skip(): void {
    if (this._port.context().system.simulating) {
      return;
    }
    this._port.emit(SkipCutsceneMessage.type.notification({}));
  }

  protected paramsOf(cutscene: CutsceneInstruction & { playId?: number }, src: string): PlayCutsceneParams {
    const still = this._playback.showsMovieStill();
    const params: PlayCutsceneParams = {
      src,
      loop: Boolean(cutscene.loop),
      muted: Boolean(cutscene.mute),
      ...this._pictures.getMovieMixer(),
      ...(cutscene.playId != null ? { playId: cutscene.playId } : {}),
    };
    if (cutscene.using) {
      params.with = cutscene.using;
      if (!still) {
        const context = this._port.context() as AnimationContext;
        const clauses = { using: cutscene.using };
        const enter = layoutAnimation(context, "enter", clauses, false);
        const exit = layoutAnimation(context, "exit", clauses, false);
        if (enter) {
          params.enter = enter;
        }
        if (exit) {
          params.exit = exit;
        }
      }
    }
    if (still) {
      params.preview = true;
    }
    return params;
  }
}
