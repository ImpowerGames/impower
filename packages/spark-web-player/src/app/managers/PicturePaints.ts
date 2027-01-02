import type { DrawAheadPicture } from "../../../../spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { drawsOnCanvas } from "../../../../spark-engine/src/game/modules/assets/utils/drawsOnCanvas";
import type { WriteImageInstruction } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { isSvgFile } from "../assets/AssetCache";
import type { MorphLayer } from "../morph/MorphPlayback";
import { BitmapPaint, framePaint, type BitmapBox, type BitmapFiles } from "./BitmapPaint";

type PictureContent = DrawAheadPicture["content"];

interface Reach {
  zoom: number;
  scale: number;
}

export interface StagedCanvas {
  layer: MorphLayer;
  painted: boolean;
}

export interface PicturePaintsHost {
  overlay(): HTMLElement;
  files(): BitmapFiles;
  holders(target: HTMLElement): HTMLElement[];
}

function canvasFiles({ pictures, morph }: Pick<PictureContent, "pictures" | "morph">): string[] {
  return [...(pictures ?? []), ...(morph?.plays ?? []).flatMap(({ picture }) => picture ?? [])].flatMap(({ files }) => files.map(({ src }) => src));
}

function bitmapsIn(content: PictureContent): string[] {
  if (content.video) {
    return [];
  }
  const canvas = drawsOnCanvas(content);
  const drawn = new Set(canvasFiles(content));
  return content.srcs.filter((src) => !drawn.has(src) && !(canvas && isSvgFile(src)));
}

export function drawsBitmaps(picture: Pick<PictureContent, "pictures" | "morph">): boolean {
  return canvasFiles(picture).some((src) => !isSvgFile(src));
}

export class PicturePaints {
  constructor(protected readonly _host: PicturePaintsHost) {}

  bitmaps(content: PictureContent, targets: () => readonly HTMLElement[], reach: () => Reach, paints = new Map<string, BitmapPaint>()): BitmapPaint[] {
    const srcs = bitmapsIn(content);
    if (srcs.length === 0) {
      return [];
    }
    const box = this.box(targets(), reach());
    for (const src of srcs) {
      const key = `${src}|${box.width}|${box.height}|${box.fit}`;
      if (!paints.has(key)) {
        paints.set(key, new BitmapPaint(this._host.overlay().ownerDocument, src, box, this._host.files()));
      }
    }
    return [...paints.values()];
  }

  canvases(staged: readonly StagedCanvas[]): BitmapPaint[] {
    const layers = staged.filter(({ painted }) => painted).map(({ layer }) => layer);
    return layers.length > 0 ? [framePaint(this._host.overlay().ownerDocument, layers)] : [];
  }

  line(moves: boolean): LinePaints {
    return new LinePaints(this, moves);
  }

  protected box(targets: readonly HTMLElement[], reach: Reach): BitmapBox {
    const overlay = this._host.overlay();
    const sized = targets
      .flatMap((target) => this._host.holders(target))
      .map((holder) => ({ holder, rect: holder.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0)
      .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)[0];
    const { width, height } = sized?.rect ?? overlay.getBoundingClientRect();
    const picture = sized?.holder.querySelector("[image]");
    const fit = picture && overlay.ownerDocument.defaultView?.getComputedStyle(picture).backgroundSize;
    const grow = reach.zoom * reach.scale;
    return { width: Math.ceil(width * grow), height: Math.ceil(height * grow), fit: fit && !fit.includes(",") ? fit : "cover" };
  }
}

export class LinePaints {
  protected readonly _bitmaps = new Map<string, BitmapPaint>();

  protected readonly _staged: StagedCanvas[] = [];

  constructor(
    protected readonly _paints: PicturePaints,
    protected readonly _moves: boolean,
  ) {}

  write(instructions: readonly WriteImageInstruction[], targets: () => readonly HTMLElement[], reach: (instruction: WriteImageInstruction) => Reach): void {
    for (const instruction of this._moves ? instructions : []) {
      if (instruction.content && instruction.control !== "hide") {
        this._paints.bitmaps(instruction.content, targets, () => reach(instruction), this._bitmaps);
      }
    }
  }

  stage(staged: readonly StagedCanvas[]): void {
    this._staged.push(...staged);
  }

  finish(): BitmapPaint[] {
    return [...this._bitmaps.values(), ...(this._moves ? this._paints.canvases(this._staged) : [])];
  }
}
