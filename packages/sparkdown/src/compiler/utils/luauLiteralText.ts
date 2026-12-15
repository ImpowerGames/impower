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

export const luauNumberText = (n: number) =>
  Number.isNaN(n)
    ? "0/0"
    : n === Infinity
      ? "math.huge"
      : n === -Infinity
        ? "-math.huge"
        : Object.is(n, -0)
          ? "-0"
          : String(n);
