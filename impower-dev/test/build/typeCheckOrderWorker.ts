import { Port2MessageConnection } from "@impower/jsonrpc/src/browser/classes/Port2MessageConnection";
import { installWatchedWorker } from "../../../packages/sparkdown/test/typecheck/workerOrder";

const connection = new Port2MessageConnection((message) => self.postMessage(message));
connection.listen();
installWatchedWorker(connection);
