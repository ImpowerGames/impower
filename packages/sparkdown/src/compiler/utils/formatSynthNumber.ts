function decimals(value: number): number {
  const text = String(value);
  const exponent = text.match(/e-(\d+)$/);
  if (exponent) return Number(exponent[1]) + (text.split("e")[0]!.split(".")[1]?.length ?? 0);
  return text.split(".")[1]?.length ?? 0;
}

export function formatSynthNumber(value: number, step?: number, previous?: string): string {
  const stepDigits = step ? decimals(step) : decimals(+value.toPrecision(12));
  const previousDigits = previous?.match(/\.(\d+)/)?.[1]?.length ?? 0;
  let text = value.toFixed(Math.min(20, Math.max(stepDigits, previousDigits)));
  if (text.includes(".")) {
    const [whole, fraction = ""] = text.split(".");
    let trimmed = fraction;
    while (trimmed.length > previousDigits && trimmed.endsWith("0")) trimmed = trimmed.slice(0, -1);
    text = trimmed ? `${whole}.${trimmed}` : whole!;
  }
  return text === "-0" ? "0" : text;
}

export function nudgeSynthNumber(
  value: number,
  direction: number,
  [step, min, max]: readonly [number, number, number],
): number {
  const next = Math.min(max, Math.max(min, value + direction * step));
  return +next.toFixed(Math.min(20, decimals(step) + Math.max(0, decimals(value))));
}
