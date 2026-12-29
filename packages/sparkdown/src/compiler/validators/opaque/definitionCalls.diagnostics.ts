import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "wrong-argument-count": {
    severity: "warning",
    text: "`{{called}}` requires {{needed}} arguments, but this call gives {{given}}.",
  },
  "wrong-argument-count-one": {
    severity: "warning",
    text: "`{{called}}` requires 1 argument, but this call gives {{given}}.",
  },
  "wrong-argument-count-range": {
    severity: "warning",
    text: "`{{called}}` requires {{needed_min}} to {{needed_max}} arguments, but this call gives {{given}}.",
  },
  "too-few-arguments": {
    severity: "warning",
    text: "`{{called}}` requires at least {{needed}} arguments, but this call gives {{given}}.",
  },
  "too-few-arguments-one": {
    severity: "warning",
    text: "`{{called}}` requires at least 1 argument, but this call gives {{given}}.",
  },
  "wrong-argument-count-self": {
    severity: "warning",
    text: "`{{called}}` requires {{needed}} arguments, `self` first, but this call gives {{given}}.",
  },
  "wrong-argument-count-self-one": {
    severity: "warning",
    text: "`{{called}}` requires 1 argument, `self`, but this call gives {{given}}.",
  },
  "wrong-argument-count-self-range": {
    severity: "warning",
    text: "`{{called}}` requires {{needed_min}} to {{needed_max}} arguments, `self` first, but this call gives {{given}}.",
  },
  "missing-self": {
    severity: "warning",
    text: "`{{called}}` requires {{needed}} arguments, `self` first, but this call gives {{given}}. Write `:` instead of `.` to pass `self`.",
  },
  "missing-self-one": {
    severity: "warning",
    text: "`{{called}}` requires 1 argument, `self`, but this call gives {{given}}. Write `:` instead of `.` to pass `self`.",
  },
  "missing-self-range": {
    severity: "warning",
    text: "`{{called}}` requires {{needed_min}} to {{needed_max}} arguments, `self` first, but this call gives {{given}}. Write `:` instead of `.` to pass `self`.",
  },
  "too-few-arguments-colon": {
    severity: "warning",
    text: "`{{called}}` requires {{needed}} arguments, but this call gives {{given}}, because `:` passes the value before it as the first one.",
  },
  "too-few-arguments-colon-range": {
    severity: "warning",
    text: "`{{called}}` requires {{needed_min}} to {{needed_max}} arguments, but this call gives {{given}}, because `:` passes the value before it as the first one.",
  },
  "too-many-arguments-colon": {
    severity: "warning",
    text: "`{{called}}` requires {{needed}} arguments, but this call gives {{given}}, because `:` passes the value before it as the first one. Write `.` instead of `:` to leave it out.",
  },
  "too-many-arguments-colon-one": {
    severity: "warning",
    text: "`{{called}}` requires 1 argument, but this call gives {{given}}, because `:` passes the value before it as the first one. Write `.` instead of `:` to leave it out.",
  },
  "too-many-arguments-colon-range": {
    severity: "warning",
    text: "`{{called}}` requires {{needed_min}} to {{needed_max}} arguments, but this call gives {{given}}, because `:` passes the value before it as the first one. Write `.` instead of `:` to leave it out.",
  },
});
