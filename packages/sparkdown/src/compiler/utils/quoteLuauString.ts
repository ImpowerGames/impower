export const quoteLuauString = (s: string) =>
  `"${s.replace(/[\\"\n\r\t\u0000-\u001f]/g, (c) =>
    c === "\\"
      ? "\\\\"
      : c === '"'
        ? '\\"'
        : c === "\n"
          ? "\\n"
          : c === "\r"
            ? "\\r"
            : c === "\t"
              ? "\\t"
              : `\\${String(c.charCodeAt(0)).padStart(3, "0")}`,
  )}"`;
