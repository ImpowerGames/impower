export interface Done {
  readonly ok: true;
}

export interface Failed<Failure> {
  readonly ok: false;
  readonly failure: Failure;
}
