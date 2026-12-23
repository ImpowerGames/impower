export const CLIPBOARD_UNAVAILABLE =
  "Clipboard unavailable. Use Save to keep these messages.";

export type ConsoleSeverity = "error" | "warning" | "info";

export const CONSOLE_SEVERITIES: readonly ConsoleSeverity[] = [
  "error",
  "warning",
  "info",
];

export interface ConsoleJump {
  path: string;
  line: number;
}

export interface ConsoleEntry {
  severity: ConsoleSeverity;
  message: string;
  title?: string;
  path?: string;
  line?: number;
  time?: number;
}

export const CONSOLE_LIMIT = 100;

const SEVERITY_OF: Readonly<Record<number, ConsoleSeverity>> = {
  1: "error",
  2: "warning",
  3: "info",
  4: "info",
};

export const severityOf = (diagnostic: { severity?: number }) =>
  SEVERITY_OF[diagnostic.severity ?? 1] ?? "info";

export const projectPath = (uri: string) => {
  const scheme = uri.indexOf("://");
  const root = scheme < 0 ? -1 : uri.indexOf("/", scheme + 3);
  return root < 0 ? uri : uri.slice(root + 1);
};

export const splitMessage = (text: string) => {
  const lines = text.trim().split(/\r?\n/);
  return {
    title: lines[0]!.trim(),
    message: lines.slice(1).join("\n").trim(),
  };
};

export const entryFromRuntimeError = (params: {
  message: string;
  type: number;
  location?: { uri: string; range: { start: { line: number } } };
}): ConsoleEntry => ({
  severity: severityOf({ severity: params.type }),
  ...splitMessage(params.message),
  ...(params.location
    ? {
        path: projectPath(params.location.uri),
        line: params.location.range.start.line + 1,
      }
    : {}),
});

export const entryFromPrint = (
  params: Omit<Parameters<typeof entryFromRuntimeError>[0], "type">,
): ConsoleEntry => entryFromRuntimeError({ ...params, type: 3 });

const pad = (value: number) => String(value).padStart(2, "0");

export const formatConsoleTime = (time: number) => {
  const date = new Date(time);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export const consoleLocation = (entry: { path?: string; line?: number }) =>
  entry.path ? (entry.line != null ? `${entry.path}:${entry.line}` : entry.path) : "";

export const formatConsoleStamp = (time: number) =>
  new Date(time).toISOString();

export const formatConsoleEntry = (entry: ConsoleEntry) =>
  [
    `${entry.time != null ? `[${formatConsoleStamp(entry.time)}] ` : ""}${entry.severity.toUpperCase()} · ${entry.title ?? entry.message}`,
    entry.title ? entry.message : "",
    consoleLocation(entry),
  ]
    .filter(Boolean)
    .join("\n");

export const formatConsoleLog = (entries: readonly ConsoleEntry[]) =>
  entries.length ? `${entries.map(formatConsoleEntry).join("\n\n")}\n` : "";

export const countBySeverity = (entries: readonly { severity: ConsoleSeverity }[]) => {
  const counts: Record<ConsoleSeverity, number> = { error: 0, warning: 0, info: 0 };
  for (const entry of entries) {
    counts[entry.severity] += 1;
  }
  return counts;
};
