import { announce } from "@impower/impower-ui/components";
import { useEffect, useRef } from "preact/hooks";

const STARTING_DELAY_MS = 300;
const STARTING_ANNOUNCEMENT = "Starting the game…";
const STARTED_ANNOUNCEMENT = "The game has started.";

export function useStartAnnouncements(starting: boolean, running: boolean) {
  const announced = useRef(false);
  useEffect(() => {
    if (!starting) {
      if (announced.current) {
        announced.current = false;
        if (running) {
          announce(STARTED_ANNOUNCEMENT);
        }
      }
      return;
    }
    const timer = setTimeout(() => {
      announced.current = true;
      announce(STARTING_ANNOUNCEMENT);
    }, STARTING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [starting, running]);
}
