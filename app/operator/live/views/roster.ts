/**
 * The columns of a WSA line: frame, name, one per series (`--series`), total, and on the Lijn screen the
 * place. With more than 2 series the columns get narrower before the name does; on a phone they leave no
 * room for the name, so it gets a row of its own above its scores.
 */
export function rosterClasses(series: number, view: "line" | "cards") {
  const stacked = series > 2;
  const columns = {
    line: stacked
      ? "grid-cols-[1.75rem_repeat(var(--series),minmax(0,1fr))_3rem_2.5rem] sm:grid-cols-[2.5rem_minmax(9rem,1fr)_repeat(var(--series),minmax(2.75rem,5rem))_3.5rem_3rem]"
      : "grid-cols-[1.75rem_minmax(0,1fr)_repeat(var(--series),3rem)_3rem_2.5rem] sm:grid-cols-[2.5rem_minmax(0,1fr)_repeat(var(--series),5rem)_4.5rem_4rem]",
    cards: stacked
      ? "grid-cols-[1.75rem_repeat(var(--series),minmax(0,1fr))_2.75rem] sm:grid-cols-[2.5rem_minmax(8.5rem,1fr)_repeat(var(--series),minmax(3.25rem,5.5rem))_3.5rem]"
      : "grid-cols-[1.75rem_minmax(0,1fr)_repeat(var(--series),3.75rem)_2.75rem] sm:grid-cols-[2.5rem_minmax(0,1fr)_repeat(var(--series),5.5rem)_4.5rem]",
  };
  return {
    grid: `grid items-center gap-x-2 ${stacked ? "max-sm:gap-y-1" : "sm:gap-x-3"} ${columns[view]}`,
    name: stacked ? "max-sm:col-[2/-1]" : "",
    /** The first series, back under the name. */
    first: stacked ? "max-sm:col-start-2" : "",
  };
}
