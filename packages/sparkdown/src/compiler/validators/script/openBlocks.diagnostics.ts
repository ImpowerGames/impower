import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "end-in-story-text": {
    severity: "warning",
    text: "The text after this `end`, `{{line_rest}}`, is read as a line of story text, not as code. If this `end` is a word in that line, the `{{keyword}}` block above it has no closing `end` keyword of its own.",
  },
  "end-in-story-text-after-loop": {
    severity: "warning",
    text: "The text after this `end`, `{{line_rest}}`, is read as a line of story text, not as code. If this `end` is a word in that line, the `{{keyword}}` loop above it has no closing `end` keyword of its own.",
  },
  "end-in-story-text-after-function": {
    severity: "warning",
    text: "The text after this `end`, `{{line_rest}}`, is read as a line of story text, not as code. If this `end` is a word in that line, the {{keyword}} above it has no closing `end` keyword of its own.",
  },
});
