const ULLONG_MAX = (1n << 64n) - 1n;

export function integerLiteralOverflows(text: string): boolean {
  const prefix = text.slice(0, 2).toLowerCase();
  if (prefix !== "0b" && prefix !== "0x") return false;
  const digits = text.slice(2);
  const valid = prefix === "0b" ? /^[01]+$/ : /^[0-9a-fA-F]+$/;
  return valid.test(digits) && BigInt(`${prefix}${digits}`) > ULLONG_MAX;
}

export function numberLiteralValue(text: string): number {
  const prefix = text.slice(0, 2).toLowerCase();
  if (integerLiteralOverflows(text)) return Number(ULLONG_MAX);
  if (prefix === "0b") {
    const digits = text.slice(2);
    const binary =
      digits.length > 0 && [...digits].every((d) => d === "0" || d === "1");
    if (binary) return parseInt(digits, 2);
  }
  return Number(text);
}
