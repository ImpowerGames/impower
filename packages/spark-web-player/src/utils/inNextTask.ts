export function inNextTask(view: (Window & typeof globalThis) | null, run: () => void) {
  if (!view?.MessageChannel) {
    setTimeout(run, 0);
    return;
  }
  const { port1, port2 } = new view.MessageChannel();
  port1.onmessage = () => {
    port1.close();
    run();
  };
  port2.postMessage(null);
}
