import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unclosed-function": {
    severity: "error",
    text: "This {{keyword}} is missing its closing `end` keyword. Without it, the lines below it are read as part of this {{keyword}}, up to the next `scene`, `branch` or the end of the file.",
  },
  "unclosed-statement-block": {
    severity: "error",
    text: "This `{{keyword}}` block is missing its closing `end` keyword. Without it, the lines below it are read as part of this `{{keyword}}` block, up to the next `scene`, `branch` or the end of the file.",
  },
  "unclosed-loop": {
    severity: "error",
    text: "This `{{keyword}}` loop is missing its closing `end` keyword. Without it, the lines below it are read as part of this `{{keyword}}` loop, up to the next `scene`, `branch` or the end of the file.",
  },
  "unclosed-one-line-alternator": {
    severity: "error",
    text: "This one-line alternator is missing its closing `end` keyword. Without it, the lines below it are read as part of this one-line alternator, up to the next `scene`, `branch` or the end of the file.",
  },
  "unclosed-repeat-loop": {
    severity: "error",
    text: "This `repeat` loop is missing its closing `until`. Without it, the lines below it are read as part of this loop, up to the next `scene`, `branch` or the end of the file.",
  },
  "unclosed-one-line-conditional": {
    severity: "error",
    text: "This one-line `{{keyword}}` is missing its closing `end` keyword at the end of its line.",
  },
  "unclosed-block-on-line": {
    severity: "error",
    text: "This `{{keyword}}` block is missing its closing `end` keyword on this `&` line. The following line remains story text.",
  },
  "unclosed-loop-on-line": {
    severity: "error",
    text: "This `{{keyword}}` loop is missing its closing `end` keyword on this `&` line. The following line remains story text.",
  },
  "unclosed-repeat-loop-on-line": {
    severity: "error",
    text: "This `repeat` loop is missing its closing `until` keyword on this `&` line. The following line remains story text.",
  },
  "unclosed-block-on-story-line": {
    severity: "error",
    text: "This `{{keyword}}` block is missing its closing `end` keyword on this line. The following line is not read as part of this `{{keyword}}` block.",
  },
  "unclosed-loop-on-story-line": {
    severity: "error",
    text: "This `{{keyword}}` loop is missing its closing `end` keyword on this line. The following line is not read as part of this `{{keyword}}` loop.",
  },
  "unclosed-repeat-loop-on-story-line": {
    severity: "error",
    text: "This `repeat` loop is missing its closing `until` keyword on this line. The following line is not read as part of this loop.",
  },
});
