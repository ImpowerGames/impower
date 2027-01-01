import { bootPlayer, flush } from "./playerBoot";

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

const rootOf = () => document.querySelector<HTMLElement>("#game-ui .cutscene")!;

const opacityOf = (root: HTMLElement) => Number(getComputedStyle(root).opacity);

async function stillAfterFadedReplay(source: string, css: string, line: number) {
  const { game, ui, router } = await bootPlayer(
    source,
    css,
    "position: relative; width: 1000px; height: 600px; background: #000;",
    undefined,
    () => performance.now(),
    false,
  );
  ui.app.audio.confirmPreviewMovie = () => {};
  const settle = async (done: () => boolean) => {
    while (!done()) {
      game.update({ deltaMS: 50 });
      await flush(10);
      ui.flushPendingBatch();
      rootOf()
        ?.getAnimations()
        .forEach((animation) => animation.finish());
      await frame();
    }
  };

  ui.cutscenes.beginReplay(1);
  await game.preview("inmemory:///main.sd", line, undefined, undefined, { playId: 1 });
  await settle(() => rootOf()?.querySelector("video") != null);
  ui.cutscenes.confirmDisplay(1, false);
  const root = rootOf();
  const replayed = root.querySelector("video")!;

  const waiting: any[] = [];
  const messages = router as any;
  const receive = messages.receive.bind(messages);
  messages.receive = (message: any) => (message?.method === "ui/play-cutscene" ? waiting.push(message) : receive(message));
  await game.preview("inmemory:///main.sd", line);
  await settle(() => waiting.length > 0);

  let lowest = 1;
  replayed.dispatchEvent(new Event("ended"));
  while (replayed.isConnected) {
    await flush(1);
    root.getAnimations().forEach((animation) => animation.finish());
    lowest = Math.min(lowest, opacityOf(root));
    await frame();
  }

  messages.receive = receive;
  waiting.forEach((message) => receive(message));
  await settle(() => rootOf()?.querySelector("video") != null);
  return {
    sameRoot: rootOf() === root,
    lowest,
    opacity: opacityOf(rootOf()),
    visibility: getComputedStyle(rootOf()).visibility,
    animations: rootOf().getAnimations().length,
  };
}

(window as unknown as { cutsceneReplay: unknown }).cutsceneReplay = { stillAfterFadedReplay };
