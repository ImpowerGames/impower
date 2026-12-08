function decimals(value: number): number {
  const text = String(value);
  const exponent = text.match(/e-(\d+)$/);
  if (exponent) return Number(exponent[1]) + (text.split("e")[0]!.split(".")[1]?.length ?? 0);
  return text.split(".")[1]?.length ?? 0;
}

const significant = (value: number) => +value.toPrecision(12);

export function formatSynthNumber(value: number, step?: number, previous?: string): string {
  const digits = Math.max(step ? decimals(step) : 0, decimals(significant(value)));
  const previousDigits = previous?.match(/\.(\d+)/)?.[1]?.length ?? 0;
  let text = significant(value).toFixed(Math.min(20, Math.max(digits, previousDigits)));
  if (text.includes(".")) {
    const [whole, fraction = ""] = text.split(".");
    let trimmed = fraction;
    while (trimmed.length > previousDigits && trimmed.endsWith("0")) trimmed = trimmed.slice(0, -1);
    text = trimmed ? `${whole}.${trimmed}` : whole!;
  }
  if (Number(text) === 0 && significant(value) !== 0) return String(significant(value));
  return text === "-0" ? "0" : text;
}

export function nudgeSynthNumber(
  value: number,
  direction: number,
  [step, min, max]: readonly [number, number, number],
): number {
  return significant(Math.min(max, Math.max(min, value + direction * step)));
}
