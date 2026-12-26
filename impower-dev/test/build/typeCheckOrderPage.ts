import { ConnectMessage } from "@impower/jsonrpc/src/common/classes/ConnectMessage";
import { orderOf, type EditsArrive, type OrderCase } from "../../../packages/sparkdown/test/typecheck/workerOrder";

const orderInWorker = async (asked: OrderCase, arrive: EditsArrive, script: string) => {
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  const worker = new Worker(url);
  const { port1, port2 } = new MessageChannel();
  try {
    await new Promise((connected) => {
      worker.onmessage = connected;
      worker.postMessage(ConnectMessage.type.request({}), [port2]);
    });
    return await orderOf(asked, arrive, port1, (receive) => {
      port1.onmessage = ({ data }) => receive(data);
    });
  } finally {
    worker.terminate();
    port1.close();
    URL.revokeObjectURL(url);
  }
};

Object.assign(window, { orderInWorker });
