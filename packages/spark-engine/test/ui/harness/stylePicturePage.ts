import type { UIHarness } from "./uiTestHarness";

export interface ChosenPicture {
  element: string;
  target: string;
  picture: string;
  start?: any;
  write?: any;
  bends: boolean;
}

export const sentIn = (messages: any[]): any[] =>
  messages.flatMap((m: any) => (m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? sentIn(m.params.messages) : [m]));

export const styleQuestions = (h: UIHarness): any[] => sentIn(h.messages).filter((m) => m?.method === "ui/style-images");

export const styleBendRequests = (messages: any[]): any[] =>
  sentIn(messages).filter((m) => m?.method === "ui/style-bends" || (m?.method === "ui/presence" && m.params.bend));

export const styleBendsOf = (request: any): { bend: number; choices: any[] } =>
  request.method === "ui/style-bends" ? request.params : request.params.bend;

export const picturesOffered = (choice: any): string[] => choice.writes.map((write: any) => write.picture);

export function chooseStylePictures(
  h: UIHarness,
  request: any,
  named: (element: string) => string | undefined,
  initial: (element: string) => string | undefined = () => undefined,
  send: (report: any) => void = (report) => h.game.connection.receive(report),
): ChosenPicture[] {
  const { bend, choices } = styleBendsOf(request);
  return choices.flatMap((choice) => {
    const picture = named(choice.element);
    if (picture === undefined) {
      return [];
    }
    const start = choice.initial?.find((write: any) => write.picture === initial(choice.element));
    const from = start?.picture;
    const write = choice.writes.find((each: any) => each.picture === picture && each.from === from);
    const played = write !== undefined || (from !== undefined && from === picture);
    send({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: choice.element, image: picture, bend, ...(played ? { played: true } : from !== undefined ? { from } : {}) },
    });
    return [{ element: choice.element, target: choice.target, picture, start, write, bends: write !== undefined && !write.instant }];
  });
}

export class StylePicturePage {
  readonly chosen: ChosenPicture[] = [];

  protected _chosen = new Map<unknown, string[]>();

  protected _answered = new Set<unknown>();

  constructor(
    protected readonly _h: UIHarness,
    protected readonly _named: (element: string) => string | undefined,
  ) {}

  get bent(): ChosenPicture[] {
    return this.chosen.filter(({ bends }) => bends);
  }

  play(ends = true): void {
    for (const request of styleBendRequests(this._h.messages).filter(({ method }) => method === "ui/style-bends")) {
      if (!this._chosen.has(request.id)) {
        const chosen = chooseStylePictures(this._h, request, this._named);
        this.chosen.push(...chosen);
        this._chosen.set(request.id, chosen.flatMap(({ element, bends }) => (bends ? [element] : [])));
      }
      if (ends && !this._answered.has(request.id)) {
        this._answered.add(request.id);
        this._h.game.connection.receive({ jsonrpc: "2.0", id: request.id, method: request.method, result: this._chosen.get(request.id) } as any);
      }
    }
  }
}
