import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useClubClock } from "@/components/use-now";
import { useSoundUnlocked, useTvSoundBeacon } from "@/components/sound";
import { Motion } from "./motion";

/** The canvas in rem: 1920×1080 at the default 16px root size. */
const W = 120;
const H = 67.5;

/** A fixed 120×67.5rem canvas (1920×1080 at the default root size), scaled to fit any screen; cursor hidden when idle; one-click fullscreen. */
export function Stage({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(0.5);
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const sound = useSoundUnlocked();
  useTvSoundBeacon(sound);

  useEffect(() => {
    const fit = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setScale(Math.min(window.innerWidth / (W * rem), window.innerHeight / (H * rem)));
    };
    fit();
    window.addEventListener("resize", fit);
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), 2500);
    };
    wake();
    window.addEventListener("mousemove", wake);
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("mousemove", wake);
      document.removeEventListener("fullscreenchange", onFs);
      clearTimeout(timer);
    };
  }, []);

  return (
    <div
      className={`fixed inset-0 overflow-hidden bg-[#e9e9e4] text-ink ${idle ? "cursor-none" : ""}`}
      onDoubleClick={() => document.documentElement.requestFullscreen?.()}
    >
      <div
        style={{ width: `${W}rem`, height: `${H}rem`, transform: `translate(-50%, -50%) scale(${scale})` }}
        className="absolute left-1/2 top-1/2 box-border flex origin-center flex-col gap-8 bg-background px-20 pb-14 pt-12"
      >
        {children}
      </div>
      {/* Browsers only play sound after a click on the page: the start signal needs one. */}
      {!sound && (
        <span className="absolute left-4 top-4 rounded-full bg-yellow px-4 py-2 text-sm font-semibold text-ink">Klik op het scherm voor geluid</span>
      )}
      {!fullscreen && !idle && (
        <button
          type="button"
          onClick={() => document.documentElement.requestFullscreen?.()}
          className="absolute right-4 top-4 cursor-pointer rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-black"
        >
          Volledig scherm
        </button>
      )}
    </div>
  );
}

export function TopBar({ name, phase, progress }: { name: string; phase?: string | null; progress?: ReactNode }) {
  const time = useClubClock();

  return (
    <header className="flex flex-none items-center gap-12">
      <span className="text-[2rem] font-bold tracking-[0.2em]">BKC</span>
      <span className="truncate text-[2rem] text-muted">{name}</span>
      <div className="flex-1" />
      {phase && <span className="text-[2rem] font-semibold">{phase}</span>}
      {progress}
      <span className="ml-6 text-[2rem] tabular-nums text-muted">{time}</span>
    </header>
  );
}

export function Gap({ text }: { text?: string }) {
  return (
    <div className="flex items-center gap-6 pl-0.5 text-[1.75rem] leading-none tracking-[0.3em] text-plate">
      ···{text && <span className="text-[1.375rem] tracking-normal text-muted">{text}</span>}
    </div>
  );
}

/**
 * A list that fits stays put. One that doesn't shows a page of whole rows, rests long enough to read
 * it, fades to the next page and loops: no row is ever shown cut in half, also when rows differ in
 * height (the winner larger). The pause and the final standings use it.
 */
export function Marquee({ children, className = "flex-1", gap = "gap-1" }: { children: ReactNode; className?: string; gap?: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const window_ = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const vp = viewport.current;
    const tr = track.current;
    if (!vp || !tr) return;
    const measure = () => setOverflow(tr.offsetHeight > vp.clientHeight + 2);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(vp);
    ro.observe(tr);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const vp = viewport.current;
    const win = window_.current;
    const tr = track.current;
    if (!vp || !win || !tr) return;
    const reset = () => {
      tr.style.transform = "";
      win.style.height = "";
      win.style.marginBottom = "";
      win.style.opacity = "";
    };
    if (!overflow) return reset();
    // Measured on the page, so in px: where each row starts and ends in the list. Layout offsets, not
    // screen boxes: the TV canvas is scaled as a whole, and heights are set in unscaled px.
    const rows = () => [...tr.children].map((r) => ({ top: (r as HTMLElement).offsetTop, bottom: (r as HTMLElement).offsetTop + (r as HTMLElement).offsetHeight }));
    /** Shows the whole rows that fit from row `first` on; returns the row after them. */
    const show = (first: number) => {
      const all = rows();
      const top = all[first]?.top ?? 0;
      let last = first;
      while (last + 1 < all.length && all[last + 1].bottom - top <= vp.clientHeight + 1) last++;
      tr.style.transform = `translateY(${-top}px)`;
      win.style.height = `${all[last].bottom - top}px`;
      return { next: last + 1 < all.length ? last + 1 : 0, count: last - first + 1 };
    };
    // A page keeps its top edge in one place, also in a centred box.
    win.style.marginBottom = "auto";
    win.style.transition = "opacity 450ms ease";
    let page = show(0);
    let timer: ReturnType<typeof setTimeout>;
    // About two seconds a name, at least four seconds a page.
    const rest = (count: number) => Math.max(4000, 2000 * count);
    const flip = () => {
      win.style.opacity = "0";
      timer = setTimeout(() => {
        page = show(page.next);
        win.style.opacity = "1";
        timer = setTimeout(flip, rest(page.count));
      }, 450);
    };
    timer = setTimeout(flip, rest(page.count));
    return () => {
      clearTimeout(timer);
      reset();
    };
  }, [overflow]);

  return (
    <div ref={viewport} className={`min-h-0 overflow-hidden ${className}`}>
      <div ref={window_} className="overflow-hidden">
        <div ref={track} className={`relative flex flex-col ${gap}`}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Who shoots first: the shooters by frame (a WSA line), or the names of a pair on one line. */
export interface FirstUp {
  names: string;
  /** A line of more than two: everyone, in the order of the frames. */
  list: { lane: number; name: string; short: string }[] | null;
  meta: string;
}

/** The names of a whole line, column by column, with their frame in front; smaller as there are more. */
export function FirstUpNames({ list, columns, short = false }: { list: NonNullable<FirstUp["list"]>; columns: number; short?: boolean }) {
  const rows = Math.ceil(list.length / columns);
  const size = rows === 1 ? "text-[3.75rem]" : rows <= 3 ? "text-[3.125rem]" : "text-[2.5rem]";
  return (
    <div
      className={`${COND} grid grid-flow-col gap-x-10 gap-y-2 font-bold leading-[1.1] ${size}`}
      style={{ gridTemplateRows: `repeat(${rows}, auto)`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {list.map((s) => (
        <span key={s.lane} className="flex min-w-0 items-baseline gap-4">
          <span className="w-[1.35em] flex-none text-right text-yellow tabular-nums">{s.lane}</span>
          <span className="truncate">{short ? s.short : s.name}</span>
        </span>
      ))}
    </div>
  );
}

/** "Als eerste" along the bottom of a screen: who has to be ready. */
export function FirstUpBar({ first, label = "Als eerste" }: { first: FirstUp; label?: string }) {
  const { list } = first;
  if (list) {
    return (
      <div className="flex flex-none flex-col gap-6 rounded-[2.75rem] bg-ink px-14 py-9 text-white">
        <div className="flex items-center gap-8">
          <span className="whitespace-nowrap rounded-full bg-yellow px-[1.625rem] py-2 text-[2.125rem] font-bold text-ink">{label}</span>
          <span className="text-[2.25rem] text-white/75">
            {first.meta} · {list.length} schutters
          </span>
        </div>
        <FirstUpNames list={list} columns={list.length > 4 ? 3 : list.length} />
      </div>
    );
  }
  return (
    <div className="flex flex-none items-center gap-14 rounded-[2.75rem] bg-ink px-16 py-11 text-white">
      <span className="whitespace-nowrap rounded-full bg-yellow px-[1.625rem] py-2 text-[2.125rem] font-bold text-ink">{label}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <span className="text-balance text-[4.25rem] font-semibold leading-[1.05] tracking-[-0.03em]">{first.names}</span>
        <span className="text-[2.25rem] text-white/75">{first.meta}</span>
      </div>
    </div>
  );
}

/**
 * The BKC mark of the waiting screens: the letters, and beside them a stone that knocks a plate down,
 * which then swings back up, on a loop (the "logo" motion piece). With reduced motion the plate just stands.
 */
export function LogoLoop() {
  return (
    <div className="flex items-end">
      <span className="text-[7rem] font-bold leading-[0.8] tracking-[0.2em]">BKC</span>
      {/* The piece is 960×480 (here 1 rem = 30 of its px): the bottom of the plate's base is 62 px above its foot. */}
      <div className="relative -mb-[2.0625rem] h-[16rem] w-[32rem]">
        <Motion piece="logo" startAt={0} loop className="absolute inset-0" />
        <span aria-hidden className="absolute bottom-[2.0625rem] left-[25.625rem] hidden h-[0.625rem] w-[5.625rem] -translate-x-1/2 rounded-full bg-ink motion-reduce:block" />
        <span aria-hidden className="absolute bottom-[2.625rem] left-[25.625rem] hidden h-[5rem] w-[4rem] -translate-x-1/2 rounded-[0.375rem] bg-ink motion-reduce:block" />
      </div>
    </div>
  );
}

export function Centered({
  kicker,
  title,
  sub,
  first,
  label,
  mark = false,
}: {
  kicker?: string;
  title: string;
  sub?: string;
  first?: FirstUp | null;
  /** What the bar with `first` says: "Als eerste", unless given. */
  label?: string;
  /** The BKC mark with its loop above it all: for the screens that wait for the day to start. */
  mark?: boolean;
}) {
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-7 px-5">
        {mark && (
          <div className="mb-6">
            <LogoLoop />
          </div>
        )}
        {kicker &&<span className="self-start rounded-full bg-yellow px-[1.625rem] py-2 text-[2.125rem] font-bold">{kicker}</span>}
        <span className="text-balance text-[10.625rem] font-semibold leading-[0.95] tracking-[-0.04em] tabular-nums">{title}</span>
        {sub && <span className="max-w-[87.5rem] text-pretty text-[2.75rem] text-muted">{sub}</span>}
      </div>
      {first && <FirstUpBar first={first} label={label} />}
    </>
  );
}

/** A thin dotted line from a name to its points, so the eye keeps to the row across an empty stretch. */
export function Leader({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`min-w-4 flex-1 self-center border-b-[0.1875rem] border-dotted border-current opacity-30 ${className}`} />;
}

/** Bricolage at its narrowest width: the condensed type of the WSA board. Needs `condensed` from ../fonts. */
export const COND = "font-[family-name:var(--font-tv-cond)] [font-variation-settings:'wdth'_75]";

/** The same letters, really narrow: for a long name next to a big number. */
export const NARROW = "font-[family-name:var(--font-tv-cond)] [font-stretch:75%]";

/** Slanted edges, like the bars of a broadcast graphic: the right or the left edge cut by `cut`. */
export const slantRight = (cut = "2rem"): CSSProperties => ({ clipPath: `polygon(0 0, 100% 0, calc(100% - ${cut}) 100%, 0 100%)` });
export const slantLeft = (cut = "2rem"): CSSProperties => ({ clipPath: `polygon(${cut} 0, 100% 0, 100% 100%, 0 100%)` });

/**
 * One line that scrolls sideways, on and on, once it no longer fits: a second copy follows the
 * first after a |, so the loop never jumps and it's clear where the list starts over. Fits it, it
 * stands still.
 */
export function Ticker({ children, className = "" }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState(false);

  useEffect(() => {
    const b = box.current;
    const f = first.current;
    if (!b || !f) return;
    // Once it moves, the | in the first copy adds to its width, so it doesn't flip back and forth.
    const ro = new ResizeObserver(() => setOver(f.scrollWidth > b.clientWidth + 1));
    ro.observe(b);
    ro.observe(f);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const tr = track.current;
    if (!over || !tr) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // Half the track is one copy; about 6rem a second reads comfortably from the line.
    const seconds = tr.scrollWidth / 2 / (6 * rem);
    const run = tr.animate([{ transform: "translateX(0)" }, { transform: "translateX(-50%)" }], { duration: seconds * 1000, iterations: Infinity });
    return () => run.cancel();
  }, [over]);

  return (
    <div
      ref={box}
      className={`min-w-0 overflow-hidden ${className}`}
      style={over ? { maskImage: "linear-gradient(90deg, transparent, black 2.5rem, black calc(100% - 2.5rem), transparent)" } : undefined}
    >
      <div ref={track} className="flex w-max">
        <span ref={first} className="whitespace-nowrap">
          {children}
          {over && <LoopMark />}
        </span>
        {over && (
          <span aria-hidden className="whitespace-nowrap">
            {children}
            <LoopMark />
          </span>
        )}
      </div>
    </div>
  );
}

/** Where a scrolling list starts over. */
function LoopMark() {
  return <span className="px-10 font-bold text-yellow">|</span>;
}
