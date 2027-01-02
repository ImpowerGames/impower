import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { CutsceneInstruction } from "../../../core/types/Instruction";
import { PlayCutsceneMessage, type PlayCutsceneParams } from "../classes/messages/PlayCutsceneMessage";
import { SkipCutsceneMessage } from "../classes/messages/SkipCutsceneMessage";
import type { PictureResolver, UIContext } from "../media/PictureResolver";
import { layoutAnimation, type AnimationContext } from "../utils/lineAnimations";
import type { BeatPlayback } from "./BeatPlayback";
import type { CutsceneScreen } from "./CutsceneScreen";

export interface CutscenePort {
  context(): UIContext;
  nextTriggerId(): number;
  enableTrigger(id: number): void;
  stopMusic(over: number): void;
  closeHeldScreen(): void;
  afterSent(work: () => void): void;
  emit(message: NotificationMessage<string, unknown>): void;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
}

interface Play {
  id: number;
  still: boolean;
  closesAtOnce: boolean;
  asked: boolean;
  over: boolean;
}

const MUSIC_FADE = 0.5;

export class Cutscenes {
  protected readonly _plays = new Set<Play>();

  constructor(
    protected readonly _pictures: Pick<PictureResolver, "getMovieMixer" | "getVideoSrcByName">,
    protected readonly _playback: Pick<BeatPlayback, "showsMovieStill">,
    protected readonly _screen: Pick<CutsceneScreen, "arrivesByStyle" | "close" | "keep" | "open" | "root">,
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
    const still = this._playback.showsMovieStill();
    const closesAtOnce = still || this.movesAtOnce(cutscene);
    const play: Play = { id, still, closesAtOnce, asked: false, over: false };
    this.take(play);
    const params = this.paramsOf(cutscene, src, still);
    this._port.closeHeldScreen();
    const opening = this._screen.open(closesAtOnce);
    if (opening) {
      void opening.then(() => this.ask(play, params));
    } else {
      this.ask(play, params);
    }
    return id;
  }

  keepFor(cutscene: CutsceneInstruction | undefined): boolean {
    if (!cutscene || !this._pictures.getVideoSrcByName(cutscene.name)) {
      return false;
    }
    if (this.movesAtOnce(cutscene) || !this._screen.arrivesByStyle) {
      this._screen.keep();
    }
    return true;
  }

  skip(): void {
    if (this._port.context().system.simulating) {
      return;
    }
    this.finishUnasked([...this._plays]);
    this._port.emit(SkipCutsceneMessage.type.notification({}));
  }

  forget(): void {
    this._plays.clear();
  }

  protected movesAtOnce({ using }: CutsceneInstruction): boolean {
    return !this._port.context().system.transitions || Boolean(using);
  }

  protected take(play: Play): void {
    const earlier = [...this._plays];
    if (play.still) {
      this._plays.clear();
    }
    this._plays.add(play);
    this.finishUnasked(earlier);
  }

  protected finishUnasked(plays: readonly Play[]): void {
    plays.filter(({ asked }) => !asked).forEach((play) => this.finish(play));
  }

  protected ask(play: Play, params: Omit<PlayCutsceneParams, "element">): void {
    this._port.afterSent(() => {
      const element = this._screen.root;
      if (play.over || element === undefined) {
        this.finish(play);
        return;
      }
      play.asked = true;
      void this._port.emitSettled(PlayCutsceneMessage.type.request({ element, ...params })).then(() => this.finish(play));
    });
  }

  protected finish(play: Play): void {
    if (play.over) {
      return;
    }
    play.over = true;
    if (this._plays.delete(play) && !play.still && this._plays.size === 0) {
      this._screen.close(play.closesAtOnce);
    }
    this._port.enableTrigger(play.id);
  }

  protected paramsOf(
    cutscene: CutsceneInstruction & { playId?: number },
    src: string,
    still: boolean,
  ): Omit<PlayCutsceneParams, "element"> {
    const params: Omit<PlayCutsceneParams, "element"> = {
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
