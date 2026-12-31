import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { BeatSpeech } from "../../../core/types/Instructions";
import { MotionBeginMessage } from "../classes/messages/MotionBeginMessage";
import { MotionEndedMessage } from "../classes/messages/MotionEndedMessage";
import { SpeechMessage } from "../classes/messages/SpeechMessage";
import { WordsPaintedMessage } from "../classes/messages/WordsPaintedMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { SwapGroups } from "../compose/SwapGroups";
import type { UIContext } from "../media/PictureResolver";

export interface BeatPlaybackPort {
  swaps(): Pick<SwapGroups, "entered" | "idle">;
  context(): UIContext | undefined;
  emit(message: NotificationMessage<string, unknown>): Promise<unknown>;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
}

export class BeatPlayback {
  protected _playing = false;

  protected _speaking = false;

  protected _voicedSpeech?: BeatSpeech;

  constructor(
    protected readonly _composer: Pick<BeatComposer, "onBeat">,
    protected readonly _motions: Pick<BeatMotions, "wordsTime">,
    protected readonly _port: BeatPlaybackPort,
  ) {}

  get playing(): boolean {
    return this._playing;
  }

  setBeatPlaying(playing: boolean): void {
    this._playing = playing;
    if (playing) {
      void this._port.emit(MotionBeginMessage.type.notification({}));
    }
  }

  async motionEnded(): Promise<void> {
    const { swaps } = this._port;
    let entered: number;
    do {
      entered = swaps().entered;
      await this._port.emitSettled(MotionEndedMessage.type.request({}));
      await swaps().idle();
    } while (swaps().entered !== entered);
  }

  async wordsPainted(): Promise<void> {
    await this._port.emitSettled(WordsPaintedMessage.type.request({}));
  }

  showsMovieStill(): boolean {
    const previewing = this._port.context()?.system?.previewing;
    return previewing != null && previewing !== false && !this._playing;
  }

  speak(speech: BeatSpeech | undefined, instant = false, time?: number): void {
    if (this._port.context()?.system?.simulating) {
      return;
    }
    const voiced = Boolean(speech?.voiced) && (!instant || speech === this._voicedSpeech);
    const spans = instant ? [] : (speech?.spans ?? []);
    const beeps = instant ? undefined : speech?.beeps;
    const speaking = voiced || spans.length > 0;
    this._voicedSpeech = voiced ? speech : undefined;
    if (!speaking && !this._speaking) {
      return;
    }
    this._speaking = speaking;
    void this._port.emit(
      this._composer.onBeat(
        SpeechMessage.type.notification({
          ...(speech?.character ? { character: speech.character } : {}),
          spans,
          ...(beeps ? { beeps } : {}),
          ...(voiced ? { voiced: true as const } : {}),
          ...(voiced && instant ? { revealed: true as const } : {}),
          ...(time != null ? { time: this._motions.wordsTime(time) } : {}),
        }),
        !instant && time != null,
      ),
    );
  }
}
