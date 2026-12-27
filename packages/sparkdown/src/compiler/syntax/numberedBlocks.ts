export interface NumberedKey {
  value: number;
  from: number;
  to: number;
}

export interface NumberedBlock {
  listed: number;
  keys: NumberedKey[];
}
