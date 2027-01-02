import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "low-tag-level": {
    severity: "warning",
    text: "`<{{tag}}>` takes a number of at least {{least}}, not `{{value}}`; the player uses {{fallback}}.",
  },
  "zero-tag-level": {
    severity: "warning",
    text: "`<{{tag}}>` takes a number greater than {{least}}, not `{{value}}`; the player uses {{fallback}}.",
  },
  "unclosed-block-comment": {
    severity: "error",
    text: "This comment is missing its closing `*/`. Without it, the rest of the script is read as part of this comment.",
  },
  "unclosed-front-matter": {
    severity: "error",
    text: "This front matter is missing its closing `---`. Without it, the rest of the script is read as part of this front matter.",
  },
  "text-after-header": {
    severity: "error",
    text: "Unexpected text after the {{keyword}}'s header: `{{text}}`. Only tags (`# name`) and a `--` comment can follow a {{keyword}}'s name and parameters on its line.",
  },
});
