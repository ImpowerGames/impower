import type { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import { CompileProgramMessage } from "../../src/compiler/messages/compilationMessages";
import {
  ConfigureCompilerMessage,
  RemoveCompilerFileMessage,
  UpdateCompilerDocumentMessage,
} from "../../src/compiler/messages/lifecycleMessages";
import { CheckedTypesMessage } from "../../src/typecheck/typecheckMessages";
import { installSparkdownWorker } from "../../src/worker/installSparkdownWorker";

const MAIN = "inmemory:///main.sd";
const OTHER = "inmemory:///other.sd";
const WORK = "test/checkWork";
const BEGUN = "test/compileBegun";

export interface OrderCase {
  mode: "strict" | "nocheck";
  then: "nothing" | "edits" | "removal";
}

export type EditsArrive = "before the compile begins" | "while the compile runs";

export interface Posting {
  postMessage(message: unknown): void;
}

export const ORDER_CASES: readonly (OrderCase & { name: string; order: string[] })[] = [
  {
    name: "posts the compile's answer before the check's work and its answer",
    mode: "strict",
    then: "nothing",
    order: ["compiled 1", "work", "checked 1"],
  },
  {
    name: "posts the compile's answer before the answer of a check that reads no types",
    mode: "nocheck",
    then: "nothing",
    order: ["compiled 1", "checked 1"],
  },
  {
    name: "drops a check when a newer compile waits behind its edits",
    mode: "strict",
    then: "edits",
    order: ["compiled 1", "updated", "updated", "updated", "compiled 2", "work", "checked 2"],
  },
  {
    name: "drops a check that reads no types when a newer compile waits behind its edits",
    mode: "nocheck",
    then: "edits",
    order: ["compiled 1", "updated", "updated", "updated", "compiled 2", "checked 2"],
  },
  {
    name: "drops the check of a file whose removal waits",
    mode: "strict",
    then: "removal",
    order: ["compiled 1", "removed", "compiled 2", "work", "checked 2"],
  },
];

export function installWatchedWorker(connection: MessageConnection): void {
  connection.addEventListener("message", ({ data: message }) => {
    if (CompileProgramMessage.type.isRequest(message)) connection.postMessage({ method: BEGUN });
  });
  installSparkdownWorker(connection, {
    typeAnalysis: {
      backend: {
        createProject() {
          connection.postMessage({ method: WORK });
          return Promise.reject(new Error("this worker has no type checker"));
        },
      },
    },
  });
}

const scriptFile = (uri: string, mode: OrderCase["mode"]) => ({
  uri,
  type: "script",
  name: uri.replace(/^.*\/|\.\w+$/g, ""),
  ext: "sd",
  text: ["---", `typecheck: ${mode}`, "---", "scene start", "  local n: number = 1", "end", ""].join("\n"),
  version: 1,
  languageId: "sparkdown",
});

export function orderOf(
  { mode, then }: OrderCase,
  arrive: EditsArrive,
  port: Posting,
  listen: (receive: (message: any) => void) => void,
): Promise<string[]> {
  const order: string[] = [];
  const last = then === "nothing" ? 1 : 2;
  const compile = (uri: string) => port.postMessage(CompileProgramMessage.type.request({ textDocument: { uri } }));
  const edit = (version: number) =>
    port.postMessage(
      UpdateCompilerDocumentMessage.type.request({
        textDocument: { uri: MAIN, version },
        contentChanges: [{ range: { start: { line: 4, character: 21 }, end: { line: 4, character: 21 } }, text: "1" }],
      }),
    );
  let sent = false;
  const sendTheRest = () => {
    if (sent) return;
    sent = true;
    if (then === "edits") {
      for (const version of [2, 3, 4]) edit(version);
      compile(MAIN);
    } else if (then === "removal") {
      port.postMessage(RemoveCompilerFileMessage.type.request({ file: { uri: MAIN } }));
      compile(OTHER);
    }
  };
  return new Promise((resolve) => {
    listen((message) => {
      if (message.method === BEGUN) sendTheRest();
      else if (message.method === WORK) order.push("work");
      else if (CheckedTypesMessage.is(message)) order.push(`checked ${message.params.typeCheck}`);
      else if (message.method === CompileProgramMessage.method) order.push(`compiled ${message.result.typeCheck}`);
      else if (message.method === UpdateCompilerDocumentMessage.method) order.push("updated");
      else if (message.method === RemoveCompilerFileMessage.method) order.push("removed");
      if (order.at(-1) === `checked ${last}`) resolve(order);
    });
    port.postMessage(ConfigureCompilerMessage.type.request({ files: [scriptFile(MAIN, mode), scriptFile(OTHER, mode)] } as never));
    compile(MAIN);
    if (arrive === "before the compile begins") sendTheRest();
  });
}
