export const tableKeyId = (key: unknown): string => (typeof key === "string" ? key : JSON.stringify(key));
