/**
 * The columns of a WSA line: frame, name, one per series (`--series`), total. On a phone 4 series leave
 * no room for the name, so it gets a row of its own above its scores.
 */
export function rosterClasses(series: number) {
  const stacked = series > 2;
  return {
    grid: `grid items-center gap-x-1.5 sm:gap-x-2 sm:grid-cols-[2.75rem_minmax(0,1fr)_repeat(var(--series),4.25rem)_3.25rem] ${
      stacked ? "grid-cols-[1.5rem_repeat(var(--series),minmax(0,1fr))_2.5rem] max-sm:gap-y-1" : "grid-cols-[1.5rem_minmax(0,1fr)_repeat(var(--series),3.5rem)_2.5rem]"
    }`,
    name: stacked ? "max-sm:col-[2/-1]" : "",
    /** The first series, back under the name. */
    first: stacked ? "max-sm:col-start-2" : "",
  };
}
