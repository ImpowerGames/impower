export interface NumberedKey {
  value: number;
  from: number;
  to: number;
}

export interface NumberedBlock {
  from: number;
  to: number;
  listed: number;
  keys: NumberedKey[];
}
