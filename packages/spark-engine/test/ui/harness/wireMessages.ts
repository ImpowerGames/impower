export const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/beat" || m?.method === "ui/batch") && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

export const seconds = (value: unknown): number =>
  typeof value === "number" ? value : parseFloat(String(value ?? "0")) / (String(value).endsWith("ms") ? 1000 : 1);
