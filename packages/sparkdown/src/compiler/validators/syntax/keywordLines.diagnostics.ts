import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "comment-after-keyword": {
    severity: "error",
    text: "Only a `//` comment can follow `{{header}}` on its line. Write it as {{comment}}.",
  },
  "comment-over-lines-after-keyword": {
    severity: "error",
    text: "Only a `//` comment can follow `{{header}}` on its line. Write it on a line of its own.",
  },
  "comment-after-keyword-part": {
    severity: "error",
    text: "Only a `//` comment can follow the `{{part}}` of this `{{keyword}}` on its line. Write it as {{comment}}.",
  },
  "comment-over-lines-after-keyword-part": {
    severity: "error",
    text: "Only a `//` comment can follow the `{{part}}` of this `{{keyword}}` on its line. Write it on a line of its own.",
  },
  "block-after-keyword": {
    severity: "error",
    text: "Nothing can follow `{{header}}` on its line. Put each part of the block on a line of its own.",
  },
  "block-after-keyword-part": {
    severity: "error",
    text: "Nothing can follow the `{{part}}` of this `{{keyword}}` on its line. Put each part of the block on a line of its own.",
  },
  "block-after-keyword-value": {
    severity: "error",
    text: "Nothing can follow the value of `{{keyword}}` on its line. Put each part of the block on a line of its own.",
  },
  "symbols-after-keyword": {
    severity: "error",
    text: "Nothing can follow `{{header}}` on its line. Remove {{text}}.",
  },
  "symbols-after-keyword-part": {
    severity: "error",
    text: "Nothing can follow the `{{part}}` of this `{{keyword}}` on its line. Remove {{text}}.",
  },
  "symbols-after-keyword-condition": {
    severity: "error",
    text: "Nothing can follow the condition of `{{keyword}}` on its line. Remove {{text}}.",
  },
  "symbols-after-keyword-value": {
    severity: "error",
    text: "Nothing can follow the value of `{{keyword}}` on its line. Remove {{text}}.",
  },
  "text-after-keyword": {
    severity: "error",
    text: "Nothing can follow `{{header}}` on its line. Write {{text}} on the next line.",
  },
  "text-after-keyword-part": {
    severity: "error",
    text: "Nothing can follow the `{{part}}` of this `{{keyword}}` on its line. Write {{text}} on the next line.",
  },
  "text-after-keyword-condition": {
    severity: "error",
    text: "Nothing can follow the condition of `{{keyword}}` on its line. Write {{text}} on the next line.",
  },
  "text-after-alternator": {
    severity: "error",
    text: "Nothing can follow `{{header}}` on its line. Write each arm on a line of its own, as `| ...`.",
  },
  "text-after-alternator-value": {
    severity: "error",
    text: "Nothing can follow the value of `{{keyword}}` on its line. Write each arm on a line of its own, as `| ...`.",
  },
  "text-after-flow-end": {
    severity: "error",
    text: "Nothing can follow `{{header}}` on its line. Write {{text}} on a line of its own.",
  },
  "if-after-else": {
    severity: "error",
    text: "Nothing can follow `else` on its line. Write `elseif`, as one word, to test another condition.",
  },
  "text-arm-after-code": {
    severity: "error",
    text: "A `{{alternator}}` after other code on its line can only hold code in its arms. To show an arm as text, start the `{{alternator}}` on a line of its own.",
  },
  "scene-on-arm-line": {
    severity: "error",
    text: "`scene` opens a scene, and a scene can't start on an arm's line. To show this line as text, write {{escaped}}.",
  },
  "branch-on-arm-line": {
    severity: "error",
    text: "`branch` opens a branch, and a branch can't start on an arm's line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-scene": {
    severity: "error",
    text: "`scene` opens a scene here, and only a name, parameters and tags can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-branch": {
    severity: "error",
    text: "`branch` opens a branch here, and only a name, parameters and tags can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-choose": {
    severity: "error",
    text: "`choose` opens a menu here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-then": {
    severity: "error",
    text: "`then` opens the last part of a menu here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-if": {
    severity: "error",
    text: "`if` opens a block here, and only a condition and `then` can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-elseif": {
    severity: "error",
    text: "`elseif` opens the next part of a block here, and only a condition and `then` can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-else": {
    severity: "error",
    text: "`else` opens the last part of a block here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-for": {
    severity: "error",
    text: "`for` opens a loop here, and only a loop's values and `do` can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-while": {
    severity: "error",
    text: "`while` opens a loop here, and only a condition and `do` can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-repeat": {
    severity: "error",
    text: "`repeat` opens a loop here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-until": {
    severity: "error",
    text: "`until` closes a loop here, and only a condition can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-end": {
    severity: "error",
    text: "`end` closes a block here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-block-keyword": {
    severity: "error",
    text: "`{{keyword}}` opens a block here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-value-keyword": {
    severity: "error",
    text: "`{{keyword}}` opens a block here, and only a value can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-label": {
    severity: "error",
    text: "`label` names a place here, and only a name can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-done": {
    severity: "error",
    text: "`done` ends the flow here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
  "text-starts-with-fin": {
    severity: "error",
    text: "`fin` ends the story here, and nothing can follow it on its line. To show this line as text, write {{escaped}}.",
  },
});
