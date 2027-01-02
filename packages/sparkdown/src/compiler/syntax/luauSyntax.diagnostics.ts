import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "invalid-at-in-name": {
    severity: "error",
    text: "`{{name}}` is not a name: a name may hold an `@` only between two letters, digits or `_`.",
  },
  "invalid-at-before-name": {
    severity: "error",
    text: "{{luau_error}}: a name may hold an `@` only between two letters, digits or `_`.",
  },
  "miswritten-story-text": {
    severity: "error",
    text: "Story text is written `` @`...` ``, with its backtick right after the `@`.",
  },
  "unclosed-story-text": {
    severity: "error",
    text: "Malformed story text; its closing backtick is missing.",
  },
  "member-name-on-later-line": {
    severity: "error",
    text: "Expected identifier after `.` on the same line.",
    example: "t.a.b",
  },
});
