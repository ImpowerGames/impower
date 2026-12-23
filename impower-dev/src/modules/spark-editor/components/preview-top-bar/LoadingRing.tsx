export function LoadingRing() {
  return (
    <svg
      data-loading-ring
      aria-hidden="true"
      viewBox="0 0 20.6 20.6"
      fill="none"
      stroke="currentColor"
      class="pointer-events-none absolute -inset-[3.75px] size-[51.5px] text-accent motion-safe:animate-[fade-in_150ms_300ms_linear_both,loading-turn_1s_linear_infinite] motion-reduce:animate-[fade-in_150ms_300ms_linear_both]"
    >
      <circle cx="10.3" cy="10.3" r="9.8" class="opacity-25" />
      <circle
        cx="10.3"
        cy="10.3"
        r="9.8"
        pathLength="4"
        stroke-dasharray="1 3"
      />
    </svg>
  );
}
