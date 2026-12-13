"use client";

import lottie, { type AnimationItem } from "lottie-web/build/player/lottie_light";
import { useEffect, useRef } from "react";

/**
 * The TV's pre-made motion pieces: Lottie files made in EffectCraft (designs/motion/bkc-tv-motion.ecproj),
 * exported to public/motion. Graphics only: every word and number on top stays HTML in the TV font.
 */
export const MOTION_PIECES = ["countdown", "pause", "podium", "logo"] as const;
export type MotionPiece = (typeof MOTION_PIECES)[number];

const loaded = new Map<MotionPiece, Promise<object | null>>();

/** The piece's animation data, fetched once (the service worker keeps public/motion for offline). */
function load(piece: MotionPiece): Promise<object | null> {
  let p = loaded.get(piece);
  if (!p) {
    p = fetch(`/motion/${piece}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<object>) : null))
      .catch(() => null);
    loaded.set(piece, p);
  }
  return p;
}

/** Fetches every piece ahead, so none has to load the moment it plays. */
export function usePreloadMotion() {
  useEffect(() => {
    for (const piece of MOTION_PIECES) void load(piece);
  }, []);
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Plays a piece in step with the clock: the frame on screen is the time since `startAt` (ms), so the
 * motion lines up with the sounds and with what the operator started, also on a TV that opens halfway.
 * Before `startAt` nothing shows; after the end the last frame stays, or with `loop` it starts over.
 * Fills its box (the piece's own aspect ratio, centred). Nothing at all with reduced motion.
 */
export function Motion({ piece, startAt, loop = false, className = "" }: { piece: MotionPiece; startAt: number; loop?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || reducedMotion()) return;
    let anim: AnimationItem | null = null;
    let raf = 0;
    let gone = false;
    void load(piece).then((data) => {
      if (gone || !data) return;
      // lottie-web writes into the data it plays: every player gets its own copy.
      anim = lottie.loadAnimation({ container: el, renderer: "svg", loop: false, autoplay: false, animationData: structuredClone(data) });
      const last = anim.totalFrames - 1;
      const step = () => {
        const frame = ((Date.now() - startAt) / 1000) * anim!.frameRate;
        el.style.visibility = frame < 0 ? "hidden" : "";
        anim!.goToAndStop(loop ? Math.max(0, frame) % anim!.totalFrames : Math.min(Math.max(0, frame), last), true);
        if (loop || frame < last) raf = requestAnimationFrame(step);
      };
      step();
    });
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      anim?.destroy();
    };
  }, [piece, startAt, loop]);
  return <div ref={box} aria-hidden className={`pointer-events-none motion-reduce:hidden ${className}`} />;
}
