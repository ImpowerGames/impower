export interface AnalysisModule {
  ccall(name: string, returnType: string | null, argumentTypes: string[], values: unknown[]): unknown;
  writeArrayToMemory(bytes: Uint8Array | number[], pointer: number): void;
}
export function handleAnalysisRequest(message: unknown, initialize: () => Promise<AnalysisModule>): Promise<unknown>;
