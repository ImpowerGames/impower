import type { PlainText, Worded } from "@impower/sparkdown/src/compiler/types";
import type { MorphDiagnosticPlace } from "@impower/sparkdown/src/morph/types";
import type { Diagnostic } from "../../types";
import type { NotificationMessage } from "../../types/base/NotificationMessage";
import { MessageProtocolNotificationType } from "../MessageProtocolNotificationType";

export type RuntimeDiagnosticsMethod = typeof RuntimeDiagnosticsMessage.method;

export type RuntimeMorphBakeDiagnostic = Omit<MorphDiagnosticPlace, "uri"> &
  Worded<{ code: string; severity: "warning" | "error"; message: PlainText }>;

export interface RuntimeMorphBake {
  image: string;
  layered?: true;
  source?: string;
  variant: string;
  diagnostics: RuntimeMorphBakeDiagnostic[];
}

export interface RuntimeDiagnosticsParams {
  program: { uri: string; scripts: Record<string, number> };
  diagnostics: Record<string, Diagnostic[]>;
  morphBakes?: RuntimeMorphBake[];
}

export class RuntimeDiagnosticsMessage {
  static readonly method = "sparkdown/runtimeDiagnostics";
  static readonly type = new MessageProtocolNotificationType<
    RuntimeDiagnosticsMethod,
    RuntimeDiagnosticsParams
  >(RuntimeDiagnosticsMessage.method);
}

export namespace RuntimeDiagnosticsMessage {
  export interface Notification extends NotificationMessage<
    RuntimeDiagnosticsMethod,
    RuntimeDiagnosticsParams
  > {}
}
