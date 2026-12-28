import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "missing-argument": {
    severity: "warning",
    text: "Function call to `{{called}}` requires 1 argument, but there weren't any passed to it.",
  },
  "missing-arguments": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments, but there weren't any passed to it.",
  },
  "too-few-arguments": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments, but only got {{given}}.",
  },
  "too-many-arguments-for-one": {
    severity: "warning",
    text: "Function call to `{{called}}` requires 1 argument, but got {{given}}.",
  },
  "too-many-arguments": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments, but got {{given}}.",
  },
  "missing-argument-at-least": {
    severity: "warning",
    text: "Function call to `{{called}}` requires at least 1 argument, but there weren't any passed to it.",
  },
  "missing-arguments-at-least": {
    severity: "warning",
    text: "Function call to `{{called}}` requires at least {{needed}} arguments, but there weren't any passed to it.",
  },
  "too-few-arguments-at-least": {
    severity: "warning",
    text: "Function call to `{{called}}` requires at least {{needed}} arguments, but only got {{given}}.",
  },
  "missing-self": {
    severity: "warning",
    text: "Function call to `{{called}}` requires `self` as its argument, but there weren't any passed to it. Did you mean `:` instead of `.`?",
  },
  "missing-self-and-arguments": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments with `self` first, but there weren't any passed to it. Did you mean `:` instead of `.`?",
  },
  "too-few-arguments-without-self": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments with `self` first, but only got {{given}}. Did you mean `:` instead of `.`?",
  },
  "too-few-arguments-with-self": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments with `self` first, but only got {{given}}.",
  },
  "too-many-arguments-for-self": {
    severity: "warning",
    text: "Function call to `{{called}}` requires only `self` as its argument, but got {{given}}.",
  },
  "too-many-arguments-with-self": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments with `self` first, but got {{given}}.",
  },
  "too-few-arguments-after-colon": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments, but only got {{given}}, because `:` passes the value before it as the first argument.",
  },
  "too-many-arguments-after-colon-for-one": {
    severity: "warning",
    text: "Function call to `{{called}}` requires 1 argument, but got {{given}}, because `:` passes the value before it as the first argument. Did you mean `.` instead of `:`?",
  },
  "too-many-arguments-after-colon": {
    severity: "warning",
    text: "Function call to `{{called}}` requires {{needed}} arguments, but got {{given}}, because `:` passes the value before it as the first argument. Did you mean `.` instead of `:`?",
  },
});
