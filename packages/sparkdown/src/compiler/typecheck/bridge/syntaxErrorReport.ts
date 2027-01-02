import { inPlainText, reportUpstream } from "../../diagnostics/defineDiagnostics.ts";
import { SYNTAX_ERROR_CODE, type Reported } from "../../types/diagnosticTypes";
import type { LuauSyntaxError } from "./luauReadTypes";

export const syntaxErrorReport = ({ report, message }: Pick<LuauSyntaxError, "report" | "message">): Reported =>
  report ?? inPlainText(reportUpstream(SYNTAX_ERROR_CODE, "error", message));
