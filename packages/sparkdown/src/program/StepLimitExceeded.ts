export class StepLimitExceeded extends Error {
  constructor() {
    super("Step limit exceeded");
    this.name = "StepLimitExceeded";
  }
}
