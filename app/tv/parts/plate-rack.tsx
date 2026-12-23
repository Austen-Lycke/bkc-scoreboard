import { useEffect, useRef } from "react";

/**
 * The mark of the waiting screens: B, V and R on three round plates on a rail. A stone knocks them down
 * one by one, then they swing back up in yellow and settle to ink. Slow enough to have on for half an
 * hour. Everything is sized in cqh (the height of the rack), so it shrinks along when a title needs the
 * room. With reduced motion the plates just stand.
 */
const PLATES = ["B", "V", "R"] as const;

/** One round of the loop (ms). It opens with the plates coming up, so the screen starts with that. */
const LOOP = 12_000;
const RISE = [150, 290, 430];
/** The stone comes from the right: C first. */
const HIT = [9_900, 8_250, 6_600];
const FLIGHT = 540;

const UP = "perspective(420cqh) rotateX(0deg)";
const tilt = (deg: number) => `perspective(420cqh) rotateX(${deg}deg)`;
const DOWN = tilt(89);

type Frame = [ms: number, frame: Keyframe];
const loop = (el: Element | null, frames: Frame[]) =>
  el?.animate(
    frames.map(([ms, frame]) => ({ ...frame, offset: ms / LOOP })),
    { duration: LOOP, iterations: Infinity },
  );

/** Hinged at its foot: up with a wobble, down with a bounce. */
const plateFrames = (rise: number, hit: number): Frame[] => [
  [0, { transform: DOWN }],
  [rise, { transform: DOWN, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" }],
  [rise + 280, { transform: tilt(-13), easing: "ease-in-out" }],
  [rise + 440, { transform: tilt(7), easing: "ease-in-out" }],
  [rise + 590, { transform: tilt(-3), easing: "ease-in-out" }],
  [rise + 720, { transform: UP }],
  [hit, { transform: UP, easing: "cubic-bezier(0.45, 0, 0.9, 0.6)" }],
  [hit + 270, { transform: DOWN, easing: "ease-out" }],
  [hit + 360, { transform: tilt(78), easing: "ease-in" }],
  [hit + 450, { transform: DOWN }],
  [LOOP, { transform: DOWN }],
];

/** The yellow face: from the hit until a while after it stands again, when it closes to its middle. */
const yellowFrames = (rise: number, hit: number): Frame[] => [
  [0, { opacity: 1, clipPath: "circle(51%)" }],
  [rise + 1500, { opacity: 1, clipPath: "circle(51%)", easing: "cubic-bezier(0.6, 0, 0.3, 1)" }],
  [rise + 2000, { opacity: 1, clipPath: "circle(0%)" }],
  [hit, { opacity: 1, clipPath: "circle(0%)" }],
  [hit + 30, { opacity: 1, clipPath: "circle(51%)" }],
  [LOOP, { opacity: 1, clipPath: "circle(51%)" }],
];

/** In from the right in a flat arc, then it drops off the plate. */
const stoneFrames = (hit: number): Frame[] => [
  [0, { transform: "translate(110rem, 0)", opacity: 0 }],
  [hit - FLIGHT - 1, { transform: "translate(110rem, 0)", opacity: 0 }],
  [hit - FLIGHT, { transform: "translate(110rem, 0)", opacity: 1 }],
  [hit - FLIGHT / 2, { transform: "translate(55rem, -14cqh)", opacity: 1 }],
  [hit, { transform: "translate(0, 0)", opacity: 1, easing: "cubic-bezier(0.3, 0, 0.8, 0.6)" }],
  [hit + 340, { transform: "translate(32cqh, 42cqh)", opacity: 1 }],
  [hit + 460, { transform: "translate(42cqh, 35cqh)", opacity: 1 }],
  [hit + 600, { transform: "translate(54cqh, 42cqh)", opacity: 0 }],
  [LOOP, { transform: "translate(54cqh, 42cqh)", opacity: 0 }],
];

/** Only during the flight. */
const trailFrames = (hit: number): Frame[] => [
  [0, { opacity: 1 }],
  [hit - 40, { opacity: 1 }],
  [hit, { opacity: 0 }],
  [LOOP, { opacity: 0 }],
];

/** Up and to the sides: what is under the rack stays readable. */
const CHIPS = Array.from({ length: 9 }, (_, i) => ({ angle: 170 + i * 25, far: 62 + (i % 3) * 13 }));

const chipFrames = (hit: number, { angle, far }: (typeof CHIPS)[number]): Frame[] => {
  const at = (distance: number, scale: number) => `rotate(${angle}deg) translateX(${distance}cqh) scaleX(${scale})`;
  return [
    [0, { transform: at(30, 0), opacity: 0 }],
    [hit - 1, { transform: at(30, 0), opacity: 0 }],
    [hit, { transform: at(34, 1), opacity: 1, easing: "cubic-bezier(0.1, 0.7, 0.3, 1)" }],
    [hit + 420, { transform: at(far, 0.15), opacity: 1 }],
    [hit + 430, { transform: at(far, 0), opacity: 0 }],
    [LOOP, { transform: at(far, 0), opacity: 0 }],
  ];
};

export function PlateRack() {
  const rack = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rack.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const running = PLATES.flatMap((_, i) => {
      const cell = root.querySelectorAll("[data-plate]")[i];
      const part = (name: string) => cell.querySelector(`[data-part=${name}]`);
      return [
        loop(part("disc"), plateFrames(RISE[i], HIT[i])),
        loop(part("yellow"), yellowFrames(RISE[i], HIT[i])),
        loop(part("stone"), stoneFrames(HIT[i])),
        loop(part("trail"), trailFrames(HIT[i])),
        ...[...cell.querySelectorAll("[data-part=chip]")].map((chip, c) => loop(chip, chipFrames(HIT[i], CHIPS[c]))),
      ];
    });
    return () => running.forEach((a) => a?.cancel());
  }, []);

  const face = "absolute inset-0 grid place-items-center rounded-full text-[52cqh] font-bold leading-none";
  return (
    // As high as the text above it leaves room for, on the bottom line.
    <div ref={rack} role="img" aria-label={PLATES.join("")} className="mt-auto max-h-[20rem] min-h-0 flex-1 [container-type:size]">
      <div aria-hidden className="relative mx-auto flex h-full w-[284cqh] gap-[7cqh]">
        {PLATES.map((letter) => (
          <div key={letter} data-plate className="relative h-full w-[90cqh]">
            <div data-part="disc" className="absolute left-0 top-0 size-[90cqh] origin-bottom">
              <span className={`${face} bg-ink text-white`}>{letter}</span>
              <span data-part="yellow" className={`${face} bg-yellow text-ink opacity-0`}>
                {letter}
              </span>
            </div>
            <div className="absolute inset-x-[22cqh] bottom-[4cqh] h-[7cqh] rounded-t-[3cqh] bg-ink" />
            <div className="absolute left-1/2 top-[45cqh]">
              {CHIPS.map((_, c) => (
                <span key={c} data-part="chip" className="absolute -top-[1.25cqh] left-0 h-[2.5cqh] w-[12cqh] origin-left rounded-full bg-yellow opacity-0" />
              ))}
              <span data-part="stone" className="absolute -left-[6cqh] -top-[6cqh] size-[12cqh] opacity-0">
                <span data-part="trail" className="absolute left-1/2 top-[1cqh] h-[10cqh] w-[110cqh] rounded-r-full bg-linear-to-r from-yellow to-transparent" />
                <span className="absolute inset-0 rounded-full bg-ink" />
              </span>
            </div>
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 h-[4.5cqh] rounded-full bg-ink" />
      </div>
    </div>
  );
}
