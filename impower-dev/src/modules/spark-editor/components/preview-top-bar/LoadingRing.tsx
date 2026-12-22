export function LoadingRing() {
  return (
    <svg
      data-loading-ring
      aria-hidden="true"
      viewBox="0 0 51.5 51.5"
      fill="none"
      stroke="currentColor"
      stroke-width="2.5"
      class="pointer-events-none absolute -inset-[3.75px] size-[51.5px] text-accent motion-safe:animate-[fade-in_150ms_300ms_linear_both,loading-turn_1s_linear_infinite] motion-reduce:animate-[fade-in_150ms_300ms_linear_both]"
    >
      <circle cx="25.75" cy="25.75" r="24.5" class="opacity-25" />
      <circle
        cx="25.75"
        cy="25.75"
        r="24.5"
        pathLength="4"
        stroke-dasharray="1 3"
      />
    </svg>
  );
}
