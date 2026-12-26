import { ownEntry } from "../../../core/utils/ownEntry";
import { getImageOwner, sortFilteredName } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ChangeShare } from "@impower/sparkdown/src/morph/channel";
import { cssList } from "@impower/sparkdown/src/morph/cssList";
import { hashText } from "@impower/sparkdown/src/morph/hash";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import type { PictureLook } from "@impower/sparkdown/src/morph/look";
import { buildMorphMotion } from "@impower/sparkdown/src/morph/motion";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphRef } from "@impower/sparkdown/src/morph/types";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import { MorphArtifactMessage, type MorphArtifactParams } from "../classes/messages/MorphArtifactMessage";
import type { MorphStillParams } from "../classes/messages/MorphStillMessage";
import type { MorphImageContent, MorphLayerPlay, MorphPicture, MorphPlay } from "../classes/messages/WriteImageMessage";
import { MorphReports } from "./MorphReports";
import { pictureFileName, type ImagePick, type PictureResolver, type ShownPicture, type UIContext } from "./PictureResolver";

export interface MorphCoordinatorPort {
  context(): UIContext | undefined;
  morphs(): SparkProgram["morphs"];
  emit(message: NotificationMessage<string, MorphArtifactParams>): void;
  warn(message: string): void;
}

interface PlacedLook {
  asset: string;
  imageName: string;
  look: PictureLook;
  first: number;
  count: number;
}

export class MorphCoordinator {
  protected _epoch = 0;

  protected _changes = 0;

  protected _host?: MorphHost;

  protected readonly _sent = new Set<string>();

  protected readonly _written = new Map<string, MorphRef>();

  protected _baking = new Set<string>();

  protected readonly _reports: MorphReports;

  constructor(
    protected readonly _pictures: PictureResolver,
    protected readonly _port: MorphCoordinatorPort,
  ) {
    this._reports = new MorphReports(_port);
  }

  get epoch(): number {
    return this._epoch;
  }

  advance(): void {
    this._epoch += 1;
  }

  withoutChange<T>(work: () => T): T {
    const changes = this._changes;
    try {
      return work();
    } finally {
      this._changes = changes;
    }
  }

  forgetDeliveries(): void {
    this._sent.clear();
    this._written.clear();
    this._baking = new Set();
  }

  redeliver(key: string): void {
    const ref = this._written.get(key);
    if (ref) {
      this.deliver(ref, true);
    }
  }

  reportStill(params: MorphStillParams): void {
    this._reports.still(params);
  }

  reportShare(image: string, share: ChangeShare): void {
    this._reports.share(image, share);
  }

  content(
    assets: string[],
    pickOf: (asset: string) => ImagePick | undefined,
    shown: readonly ShownPicture[] = [],
  ): MorphImageContent | undefined {
    const channel = this._port.morphs();
    if (!channel || !this._port.context()) {
      return undefined;
    }
    if (channel.change && shown.length > 0) {
      this._changes += 1;
    }
    const froms = this._pictures.pairedPictures(assets, shown);
    const plays: MorphLayerPlay[] = [];
    let next = 0;
    for (const [index, asset] of assets.entries()) {
      const first = next;
      const pick = pickOf(asset);
      const count = cssList(this._pictures.getBackgroundImageFromString(asset, undefined, pick)).length;
      next += count;
      if (asset.at(0) === '"' && asset.at(-1) === '"') {
        continue;
      }
      const look = this._pictures.pictureLook("", asset, pick, froms[index]);
      if (look) {
        plays.push(...this.playsOfLook({ asset, imageName: sortFilteredName(asset), look, first, count }));
      }
    }
    return plays.length === 0 ? undefined : { plays, epoch: this._epoch };
  }

  protected playsOfLook(placed: PlacedLook): MorphLayerPlay[] {
    const { imageName, look, count } = placed;
    if (look.conflict === "overlap") {
      this._reports.conflict(imageName, look.refs);
    }
    for (const share of look.shared ?? []) {
      this._reports.share(imageName, share);
    }
    if (look.plays) {
      return count > 0 ? this.artworkPlays(placed) : [];
    }
    return look.layers.length === count ? this.layerPlays(placed) : [];
  }

  protected artworkPlays({ imageName, look, first, count }: PlacedLook): MorphLayerPlay[] {
    const context = this._port.context();
    const owner = getImageOwner(context, imageName);
    const files = look.artwork!.files.map((file, index) => {
      const refs = look.files[index]?.refs ?? [];
      if (refs.length > 1) {
        this._reports.conflict(file.struct?.$name ?? pictureFileName(file), refs);
      }
      const plays = refs.length === 1 ? this.playsOf(refs[0]!, owner ?? getImageOwner(context, file.struct?.$name)) : [];
      const at = plays.length && look.rest.length === count ? look.files[index]?.rest : undefined;
      return {
        src: file.src,
        name: pictureFileName(file),
        ...(plays.length ? { plays } : {}),
        ...(at === undefined ? {} : { layer: first + at }),
      };
    });
    const picture: MorphPicture = { span: count, files };
    return this.playsOf(look.refs[0]!, owner ?? getImageOwner(context, look.root?.$name)).map((play) => ({
      layer: first,
      picture,
      ...play,
    }));
  }

  protected layerPlays({ asset, imageName, look, first }: PlacedLook): MorphLayerPlay[] {
    const context = this._port.context();
    const owner = getImageOwner(context, imageName);
    return look.layers.flatMap((layer, offset) => {
      const [ref, ...others] = layer.refs;
      if (others.length > 0) {
        this._reports.conflict(layer.struct?.$name ?? asset, layer.refs);
        return [];
      }
      return ref
        ? this.playsOf(ref, owner ?? getImageOwner(context, layer.struct?.$name)).map((play) => ({ layer: first + offset, ...play }))
        : [];
    });
  }

  protected playsOf(ref: MorphRef, owner: string | undefined): MorphPlay[] {
    this.deliver(ref);
    return ref.morphs.map((morph) => {
      const timing = this._pictures.morphTiming(morph);
      const changed = ownEntry(ref.recipes, morph);
      const motion = changed === undefined ? buildMorphMotion(ownEntry(this._port.context()?.morph, morph)?.keyframes) : undefined;
      const recipe = changed ?? ownEntry(this._port.morphs()?.recipes, morph) ?? "";
      return {
        ref,
        morph,
        timing,
        ...(motion ? { motion } : {}),
        ...(owner ? { owner } : {}),
        definition: hashText(
          `${recipe}\n${JSON.stringify(timing)}${motion ? `\n${JSON.stringify(motion)}` : ""}${changed === undefined ? "" : `\n${this._changes}`}`,
        ),
      };
    });
  }

  protected deliver(ref: MorphRef, again = false): void {
    if (ref.src) {
      return;
    }
    const { key } = ref;
    this._written.set(key, ref);
    if (this._baking.has(key) || (this._sent.has(key) && !again)) {
      return;
    }
    this._sent.add(key);
    this._baking.add(key);
    this._host ??= createMorphHost({
      service: new MorphBakeService(),
      channel: () => this._port.morphs(),
      readSource: inlineMorphSource(() => this._port.context() as any),
    });
    const baking = this._baking;
    const send = (params: MorphArtifactParams) => {
      baking.delete(key);
      this._port.emit(MorphArtifactMessage.type.notification(params));
    };
    this._host.resolve(ref).then(
      (handle) => {
        send({ key, artifact: JSON.parse(JSON.stringify(handle.artifact)) });
        handle.release();
      },
      (error) => {
        send({ key, error: error instanceof Error ? error.message : String(error) });
      },
    );
  }
}
