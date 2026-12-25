import { nextTask } from "../workspace/utils/timing/nextTask";

const TASKS_TO_DELIVER_A_MESSAGE = 2;

export async function waitingMessages(received: () => number): Promise<void> {
  let before: number;
  do {
    before = received();
    for (let task = 0; task < TASKS_TO_DELIVER_A_MESSAGE; task++) await new Promise<void>(nextTask);
  } while (received() !== before);
}
