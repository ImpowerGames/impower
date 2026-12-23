import { GameEncounteredRuntimeErrorMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameEncounteredRuntimeError";
import { GamePrintedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GamePrintedMessage";
import { GameToggledConsoleMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameToggledConsoleMessage";
import { onProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidChangeGameStateMessage } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";
import {
  RuntimeDiagnosticsMessage,
  type RuntimeDiagnosticsParams,
} from "@impower/spark-editor-protocol/src/protocols/workspace/RuntimeDiagnosticsMessage";
import { useEffect, useRef, useState } from "preact/hooks";
import PlayerConsole from "./PlayerConsole";
import {
  CONSOLE_LIMIT,
  entryFromPrint,
  entryFromRuntimeError,
  type ConsoleEntry,
} from "./consoleEntries";

const routeEntries = ({ diagnostics }: RuntimeDiagnosticsParams): ConsoleEntry[] =>
  Object.entries(diagnostics).flatMap(([uri, raised]) =>
    raised.map(({ message, severity, range }) => ({
      ...entryFromRuntimeError({
        message: typeof message === "string" ? message : message.value,
        type: severity ?? 1,
        location: { uri, range },
      }),
      time: Date.now(),
    })),
  );

export default function ConsoleDrawer() {
  const drawerRef = useRef<HTMLDivElement>(null);
  const runRef = useRef<number | null>(null);
  const awaitsRouteRef = useRef(false);
  const [entries, setEntries] = useState<readonly ConsoleEntry[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const player = drawerRef.current?.closest("spark-web-player");
    if (!player) {
      return;
    }
    const stops = [
      onProtocolMessage(
        DidChangeGameStateMessage.type,
        ({ params }) => {
          if (params.run != null && params.run !== runRef.current) {
            runRef.current = params.run;
            awaitsRouteRef.current = true;
            setEntries([]);
            setOpen(false);
          }
        },
        player,
      ),
      onProtocolMessage(
        RuntimeDiagnosticsMessage.type,
        ({ params }) => {
          if (awaitsRouteRef.current) {
            awaitsRouteRef.current = false;
            setEntries((current) =>
              [
                ...routeEntries(params),
                ...current.filter((entry) => entry.severity === "info"),
              ].slice(-CONSOLE_LIMIT),
            );
          }
        },
        player,
      ),
      onProtocolMessage(
        GameEncounteredRuntimeErrorMessage.type,
        ({ params }) => {
          if (params.state === "running") {
            const entry = { ...entryFromRuntimeError(params), time: Date.now() };
            setEntries((current) => [...current, entry].slice(-CONSOLE_LIMIT));
          }
        },
        player,
      ),
      onProtocolMessage(
        GamePrintedMessage.type,
        ({ params }) => {
          const entry = { ...entryFromPrint(params), time: Date.now() };
          setEntries((current) => [...current, entry].slice(-CONSOLE_LIMIT));
        },
        player,
      ),
      onProtocolMessage(
        GameToggledConsoleMessage.type,
        ({ params }) => setOpen(params.open),
        player,
      ),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);

  return (
    <div
      id="console-drawer"
      ref={drawerRef}
      hidden={!open}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {open ? (
        <PlayerConsole
          entries={entries}
          onClear={() => setEntries([])}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
