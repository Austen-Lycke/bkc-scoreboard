"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  cardsDay,
  competitionProgress,
  competitionSchedule,
  isDemoId,
  onTheLine,
  openHeats,
  pendingShootoffs,
  type CompetitionState,
  type CompetitionStatus,
} from "@/lib/competition";
import { downloadSnapshot } from "@/lib/offline/api";
import { ACTIVE_COMPETITION_KEY, setMeta } from "@/lib/offline/db";
import { resetDemo, saveSnapshot, updateLive, useLocalCompetition } from "@/lib/offline/store";
import { liveSyncKey, syncNow, useSyncLoop, useSyncStatus, type SyncStatus } from "@/lib/offline/sync";
import { openTvWindow } from "@/lib/offline/tv-window";
import { useQueryParam } from "@/lib/offline/url";
import { CompetitionContext, NavContext, useComp, useNav, type Tab } from "./context";
import { BREAK_MINUTES, setPhase } from "./phase";
import { useTvSoundOff } from "@/components/sound";
import { ScrollRow } from "@/components/scroll-row";
import { Pill } from "@/components/ui";
import { formatClock, useClubClock, useNow } from "@/components/use-now";
import { CheckInView } from "./views/check-in";
import { CardsView } from "./views/cards";
import { CloseView } from "./views/close";
import { OrderView } from "./views/order";
import { PrepareView } from "./views/prepare";
import { ScoringView } from "./views/scoring";
import { ShootoffView } from "./views/shootoff";
import { StandingsView } from "./views/standings";
import { CLUB_TIME_ZONE } from "@/components/public/format";

export function OperatorApp() {
  const competitionId = useQueryParam("c");
  const local = useLocalCompetition(competitionId ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // First visit on this device: create the demo, or download the competition.
  useEffect(() => {
    if (!competitionId || local !== null) return;
    if (isDemoId(competitionId)) {
      void resetDemo(competitionId);
      return;
    }
    downloadSnapshot(competitionId).then(
      (snapshot) => saveSnapshot(snapshot),
      (err: Error) => setLoadError(err.message),
    );
  }, [competitionId, local]);

  useEffect(() => {
    if (competitionId && local) void setMeta(ACTIVE_COMPETITION_KEY, competitionId);
  }, [competitionId, local]);

  if (competitionId === null) return <Message title="Geen wedstrijd gekozen">Open een wedstrijd via de wedstrijdleiding.</Message>;
  if (local === null && loadError) return <Message title="Wedstrijd niet geladen">{loadError}</Message>;
  if (!competitionId || !local) return <Message title="Laden…" />;

  return (
    <CompetitionContext.Provider value={{ id: competitionId, ...local }}>
      <Shell />
    </CompetitionContext.Provider>
  );
}

/**
 * The tabs of the day: the line (Scoren on a plates day), the cards (a cards day), the standings and
 * the registration (with the order under it). Afkamping only shows once there's a tie (or one was
 * shot). Voorbereiden, the phase and Afronden are rare: they sit behind Menu.
 */
const TABS: { id: Tab; label: string; also?: Tab[] }[] = [
  { id: "scoring", label: "Scoren" },
  // A cards day (WSA): the scores are typed here, while the line may already be on the next beurt.
  { id: "cards", label: "Kaarten" },
  { id: "standings", label: "Stand" },
  { id: "checkin", label: "Inschrijving", also: ["order"] },
  { id: "shootoff", label: "Afkamping" },
];

function Shell() {
  const { state, unsynced, id, live } = useComp();
  const demo = !!state.snapshot.isDemo;
  useSyncLoop(id, !demo, unsynced, liveSyncKey(live));
  const sync = useSyncStatus(id);
  const schedule = useMemo(() => competitionSchedule(state), [state]);
  const progress = useMemo(() => competitionProgress(state, schedule), [state, schedule]);
  const pending = pendingShootoffs(state).reduce((n, r) => n + r.groups.length, 0);
  const [tab, setTab] = useState<Tab>(() =>
    state.status === "prepared" ? "checkin" : state.status === "finished" ? "close" : "scoring",
  );
  const shootoffTab =
    tab === "shootoff" || pending > 0 || !!live?.shootoff || state.status === "shootoff" || state.shootoffs.length > 0 || state.waivedTies.length > 0;
  const cards = cardsDay(state);
  const tabs = TABS.filter((t) => (t.id !== "shootoff" || shootoffTab) && (t.id !== "cards" || cards));
  const lineIndex = onTheLine(state, schedule, progress, live).heatIndex;
  // Beurten that left the line with cards still to type (the one on the line doesn't count yet).
  const cardsOpen = cards ? openHeats(state, schedule, progress, lineIndex).filter((h) => h.heat !== schedule[lineIndex ?? -1]).reduce((n, h) => n + h.open, 0) : 0;
  const [activeKd, setActiveKd] = useState(1);
  // Afronden's "beëindigen?" question; it closes again when the operator leaves that tab.
  const [askingFinish, setAskingFinish] = useState(false);
  const nav = useMemo(
    () => ({
      goTo: (t: Tab, kd?: number) => {
        setTab(t);
        setAskingFinish(false);
        if (kd) setActiveKd(kd);
      },
      askToFinish: () => {
        setTab("close");
        setAskingFinish(true);
      },
    }),
    [setActiveKd, setAskingFinish],
  );

  const badges: Partial<Record<Tab, number>> = { cards: cardsOpen, shootoff: pending };
  const labelOf = (t: Tab, label: string) => (t === "scoring" && cards ? "Lijn" : label);

  return (
    <NavContext.Provider value={nav}>
      {/*
        From a tablet up the app fills the screen and each view scrolls on its own, so the save
        button stays in view. On a phone the page simply scrolls.
      */}
      <div className="touch-targets flex min-h-dvh flex-col bg-background md:h-dvh md:min-h-[40rem]">
        <header className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 pb-2.5 pt-3 sm:gap-x-6 sm:px-8 md:py-3">
          <div className="min-w-0 flex-1 md:max-w-[17rem] md:flex-none">
            <div className="whitespace-nowrap text-[0.6875rem] font-bold tracking-[0.14em] text-muted">
              BKC{cards ? " · WSA" : ""}
            </div>
            <div className="truncate text-[0.9375rem] font-semibold">
              {state.snapshot.competition.name}
              {demo && " · demo"}
            </div>
          </div>
          {/* Phone: the tabs get a line of their own under the header and scroll sideways. */}
          <ScrollRow
            as="nav"
            aria-label="Onderdelen"
            active={tab}
            className={`order-last flex basis-full gap-1 ${BLEED} md:order-none md:mx-auto md:w-auto md:basis-auto md:justify-center md:px-0`}
          >
            {tabs.map((t) => {
              const on = t.id === tab || !!t.also?.includes(tab);
              const badge = badges[t.id];
              const alarm = t.id === "shootoff" && pending > 0;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => nav.goTo(t.id)}
                  aria-current={on ? "page" : undefined}
                  className={`flex flex-none cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-[0.9375rem] font-semibold transition sm:px-[1.125rem] ${
                    on ? "bg-ink text-white" : alarm ? "bg-error-light text-error hover:brightness-95" : "text-muted hover:bg-hover hover:text-ink"
                  }`}
                >
                  {labelOf(t.id, t.label)}
                  {!!badge && (
                    <span
                      className={`box-border grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[0.75rem] font-bold ${
                        t.id === "shootoff" ? "bg-alert text-white" : on ? "bg-white/20 text-white" : "bg-yellow text-ink"
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </ScrollRow>
          <div className="flex flex-none items-center gap-2 sm:gap-3">
            <SyncBadge sync={sync} unsynced={unsynced} demo={demo} onSync={() => syncNow(id)} />
            <button
              type="button"
              onClick={() => openTvWindow(id)}
              title="Het TV-scherm openen in een nieuw venster"
              className="cursor-pointer whitespace-nowrap rounded-full border-[0.09375rem] border-border px-4 py-2 text-sm font-semibold hover:border-ink"
            >
              TV<span className="max-sm:hidden">-scherm</span>
            </button>
            <Menu current={tab} />
          </div>
        </header>
        <DayTimeline />
        <Notices sync={sync} />
        <main className="flex min-h-0 flex-1 flex-col">
          {tab === "prepare" && <PrepareView />}
          {tab === "checkin" && <CheckInView />}
          {tab === "order" && <OrderView />}
          {tab === "scoring" && <ScoringView activeKd={activeKd} setActiveKd={setActiveKd} />}
          {tab === "cards" && <CardsView />}
          {tab === "standings" && <StandingsView />}
          {tab === "shootoff" && <ShootoffView />}
          {tab === "close" && <CloseView asking={askingFinish} setAsking={setAskingFinish} />}
        </main>
      </div>
    </NavContext.Provider>
  );
}

/** Lease, login and rejected-action messages: rare, but they must be impossible to miss. */
function Notices({ sync }: { sync: SyncStatus }) {
  const { id, state, live } = useComp();
  const tvSoundOff = useTvSoundOff();
  const items = [];
  if (tvSoundOff) {
    items.push(
      <p key="sound" className="rounded-2xl bg-yellow-light px-4 py-2.5 text-sm font-semibold">
        Het TV-scherm speelt geen geluid. Klik één keer op het TV-scherm om het aan te zetten.
      </p>,
    );
  }
  if (sync.state === "lease") {
    items.push(
      <div key="lease" className="flex flex-wrap items-center gap-3 rounded-2xl bg-yellow-light px-4 py-2.5 text-sm font-semibold">
        <span className="flex-1">
          Een ander toestel beheert deze wedstrijd{sync.message ? ` (${sync.message})` : ""}. Wat je hier invoert wordt pas gedeeld als je overneemt.
        </span>
        <Pill
          tone="ink"
          size="sm"
          onClick={() => confirm("Deze wedstrijd overnemen? Het andere toestel kan dan niets meer doorsturen.") && syncNow(id, { takeover: true })}
        >
          Overnemen
        </Pill>
      </div>,
    );
  }
  if (sync.state === "auth") {
    items.push(
      <p key="auth" className="rounded-2xl bg-yellow-light px-4 py-2.5 text-sm font-semibold">
        Je sessie is verlopen: alles blijft lokaal bewaard.{" "}
        <Link href="/login" target="_blank" className="underline underline-offset-2">
          Meld opnieuw aan
        </Link>{" "}
        om weer te synchroniseren.
      </p>,
    );
  }
  if (state.rejected.length > 0) {
    items.push(
      <p key="rejected" className="rounded-2xl bg-error-light px-4 py-2.5 text-sm font-semibold text-error">
        {state.rejected.length} actie(s) konden niet toegepast worden: {state.rejected.at(-1)!.reason}
      </p>,
    );
  }
  if (live?.refused) {
    items.push(
      <div key="refused" className="flex flex-wrap items-center gap-3 rounded-2xl bg-error-light px-4 py-2.5 text-sm font-semibold text-error">
        <span className="flex-1">
          De server weigerde {live.refused.count} actie(s) ({live.refused.reason}). Ze staan op dit toestel, maar niet op de website.
        </span>
        <Pill tone="ink" size="sm" onClick={() => updateLive(id, { refused: null })}>
          Begrepen
        </Pill>
      </div>,
    );
  }
  if (!items.length) return null;
  return <div className="flex flex-none flex-col gap-2 px-4 pb-2.5 sm:px-8">{items}</div>;
}

/** A scrolling line runs to the edges of the screen, past the page padding. */
const BLEED = "-mx-4 w-[calc(100%+2rem)] px-4 sm:-mx-8 sm:w-[calc(100%+4rem)] sm:px-8";

const startPause = (competitionId: string, minutes: number) =>
  updateLive(competitionId, { pauseEndsAt: new Date(Date.now() + minutes * 60_000).toISOString() });

/**
 * The break (or warmup) countdown the TV shows. Kept in the live record, so it never ends up in the
 * results. One start button; a longer break is "+5 min" once it runs.
 */
function PauseTimer() {
  const { id, state, live } = useComp();
  const warmup = state.status === "warmup";
  const end = live?.pauseEndsAt ? Date.parse(live.pauseEndsAt) : null;
  const now = useNow(1000, end !== null);
  const left = end === null ? 0 : Math.max(0, Math.ceil((end - now) / 1000));
  const done = end !== null && left === 0;
  const minutes = warmup ? (state.format.timing ? state.format.timing.warmupSeconds / 60 : 5) : BREAK_MINUTES;

  return (
    <div
      className={`scroll-row flex max-w-full items-center gap-2 rounded-full border-[0.09375rem] border-border py-[0.1875rem] pl-[0.875rem] pr-[0.1875rem] text-xs font-semibold ${
        done ? "bg-yellow" : "bg-surface"
      }`}
    >
      <span className="flex-none font-medium text-faint">
        <span className="max-sm:hidden">{warmup ? "Opwarmtimer op TV" : "Pauzetimer op TV"}</span>
        <span className="sm:hidden">Timer</span>
      </span>
      {end === null ? (
        <button
          type="button"
          onClick={() => startPause(id, minutes)}
          className="cursor-pointer whitespace-nowrap rounded-full border-[0.09375rem] border-ink bg-ink px-2.5 py-[0.3125rem] text-white hover:bg-black"
        >
          ▶ Start {minutes} min
        </button>
      ) : (
        <>
          <span className="px-1 text-sm tabular-nums">{done ? (warmup ? "Opwarming voorbij" : "Pauze voorbij") : formatClock(left)}</span>
          <button
            type="button"
            onClick={() =>
              updateLive(id, (current) => ({
                pauseEndsAt: new Date(Math.max(Date.parse(current.pauseEndsAt ?? ""), Date.now()) + 5 * 60_000).toISOString(),
              }))
            }
            className="cursor-pointer rounded-full border-[0.09375rem] border-border px-2.5 py-[0.3125rem]"
          >
            +5 min
          </button>
          <button type="button" onClick={() => updateLive(id, { pauseEndsAt: null })} className="cursor-pointer rounded-full bg-ink px-2.5 py-[0.3125rem] text-white">
            Stop
          </button>
        </>
      )}
    </div>
  );
}

const STATUSES: { id: CompetitionStatus; label: string }[] = [
  { id: "prepared", label: "Klaar" },
  { id: "warmup", label: "Opwarming" },
  { id: "round1", label: "Ronde 1" },
  { id: "break", label: "Pauze" },
  { id: "round2", label: "Ronde 2" },
  { id: "semifinal", label: "Halve finale" },
  { id: "final", label: "Finale" },
  { id: "shootoff", label: "Afkamping" },
  { id: "finished", label: "Einde" },
];

/** The phases of this day: the semi-final and final only when the format has them switched on. */
function statusesOf(state: CompetitionState) {
  const ko = state.format.knockout;
  return STATUSES.filter((s) => (s.id === "semifinal" ? !!ko?.semifinal : s.id === "final" ? !!ko?.final : true));
}

/** The steps of the day as the timeline shows them: Afkamping and Einde are no steps of their own. */
const STEP_LABEL: Partial<Record<CompetitionStatus, string>> = { prepared: "Inschrijven" };

/**
 * Where the day is, read-only: ✓ done, ● now, the rest to come. It moves by itself with the scoring
 * (changing it by hand is under Menu). On the right the break or warmup timer, else the time.
 */
function DayTimeline() {
  const { state, live } = useComp();
  const steps = statusesOf(state).filter((s) => s.id !== "shootoff" && s.id !== "finished");
  const finished = state.status === "finished";
  const shootoff = state.status === "shootoff";
  // During an afkamping (or after the end) the day stands where it was.
  const at = finished ? steps.length : steps.findIndex((s) => s.id === (shootoff ? (state.previousStatus ?? "round2") : state.status));
  const showTimer = state.status === "break" || state.status === "warmup" || !!live?.pauseEndsAt;
  const clock = useClubClock();

  return (
    <div className="flex flex-none items-center gap-3 px-4 pb-1 pt-3 sm:px-8">
      <ScrollRow active={state.status} aria-label="Verloop van de dag" className={`flex min-w-0 flex-1 items-center gap-1 text-sm ${BLEED} md:mx-0 md:w-auto md:px-0`}>
        <span className="mr-2 flex-none text-[0.6875rem] font-bold tracking-[0.14em] text-muted">DAG</span>
        {steps.map((s, i) => {
          const done = i < at;
          const now = i === at && !shootoff;
          return (
            <span
              key={s.id}
              aria-current={now ? "step" : undefined}
              className={`flex flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 ${
                now ? "bg-yellow font-semibold text-ink" : done ? "text-muted" : "text-faint"
              }`}
            >
              {now ? <span aria-hidden className="size-2 rounded-full bg-ink" /> : done ? <Check /> : null}
              {STEP_LABEL[s.id] ?? s.label}
            </span>
          );
        })}
        {shootoff && (
          <span aria-current="step" className="flex flex-none items-center gap-1.5 rounded-full bg-error-light px-3 py-1 font-semibold text-error">
            <span aria-hidden className="size-2 rounded-full bg-error" />
            Afkamping
          </span>
        )}
        {finished && (
          <span className="flex flex-none items-center gap-1.5 rounded-full bg-ink px-3 py-1 font-semibold text-white">
            <Check /> Einde
          </span>
        )}
      </ScrollRow>
      {showTimer ? <PauseTimer /> : <span className="flex-none text-sm tabular-nums text-muted max-sm:hidden">{clock}</span>}
    </div>
  );
}

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 flex-none text-good" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5 6.5 12 13 4.5" />
    </svg>
  );
}

/**
 * The rare things, out of the way: changing the phase by hand (it moves by itself with the scoring),
 * Voorbereiden, Afronden (ending always goes through its question), and back to the list. Kept in the
 * page while closed, so the phase stays readable for screen readers and tests.
 */
function Menu({ current }: { current: Tab }) {
  const { id, state } = useComp();
  const { goTo, askToFinish } = useNav();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function setStatus(status: CompetitionStatus) {
    setOpen(false);
    if (status === state.status) return;
    if (status === "finished") return askToFinish();
    await setPhase(id, state, status);
  }
  const go = (t: Tab) => (setOpen(false), goTo(t));
  const item = "flex w-full cursor-pointer flex-col items-start rounded-xl px-3 py-2.5 text-left hover:bg-hover";
  const on = current === "prepare" || current === "close";

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        className={`flex cursor-pointer items-center gap-2 rounded-full border-[0.09375rem] px-4 py-2 text-sm font-semibold ${
          on ? "border-ink bg-ink text-white" : "border-border hover:border-ink"
        }`}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
        </svg>
        Menu
      </button>
      <div
        hidden={!open}
        className="absolute right-0 top-[calc(100%+0.5rem)] z-40 w-[min(20rem,calc(100vw-2rem))] rounded-[1.25rem] border border-border bg-surface p-2 shadow-[0_0.75rem_2.5rem_rgba(20,20,20,0.14)]"
      >
        <label className="flex flex-col gap-1.5 rounded-xl px-3 py-2.5">
          <span className="text-sm font-semibold">Fase wijzigen</span>
          <select
            aria-label="Fase"
            value={state.status}
            onChange={(e) => void setStatus(e.target.value as CompetitionStatus)}
            className="cursor-pointer rounded-xl border-[0.09375rem] border-border bg-background px-3 py-2 text-sm font-semibold outline-none hover:border-ink focus-visible:border-ink"
          >
            {statusesOf(state).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted">Gaat vanzelf mee met het scoren. Alleen aanpassen als het niet klopt.</span>
        </label>
        <div className="my-1 border-t border-divider" />
        <button type="button" onClick={() => go("prepare")} aria-current={current === "prepare" ? "page" : undefined} className={item}>
          <span className="text-sm font-semibold">Voorbereiden</span>
          <span className="text-xs text-muted">Dit toestel, zonder internet, halve finale en finale</span>
        </button>
        <button type="button" onClick={() => go("close")} aria-current={current === "close" ? "page" : undefined} className={item}>
          <span className="text-sm font-semibold">Afronden</span>
          <span className="text-xs text-muted">Wedstrijd beëindigen en de uitslag</span>
        </button>
        <div className="my-1 border-t border-divider" />
        <Link href="/operator" className={item} title="De wedstrijd loopt gewoon door.">
          <span className="text-sm font-semibold">← Wedstrijdleiding</span>
          <span className="text-xs text-muted">Terug naar de lijst. De wedstrijd loopt gewoon door.</span>
        </Link>
      </div>
    </div>
  );
}

const timeOnly = new Intl.DateTimeFormat("nl-BE", { hour: "2-digit", minute: "2-digit", timeZone: CLUB_TIME_ZONE });

/**
 * Connection and sharing state, based on the last sync attempt (more reliable than navigator.onLine).
 * Tapping it syncs right away instead of waiting for the next heartbeat.
 */
function SyncBadge({ sync, unsynced, demo, onSync }: { sync: SyncStatus; unsynced: number; demo: boolean; onSync: () => void }) {
  const label: Record<SyncStatus["state"], string> = {
    idle: "Verbinden…",
    syncing: "Synchroniseren…",
    synced: "Online",
    offline: "Offline",
    lease: "Ander toestel actief",
    auth: "Niet aangemeld",
    error: sync.message ?? "Synchronisatie mislukt",
  };
  const dot = demo ? "var(--plate)" : sync.state === "synced" ? "var(--online)" : sync.state === "offline" || sync.state === "error" ? "var(--alert)" : "var(--yellow)";
  const title =
    sync.state === "synced" && sync.lastSyncAt
      ? `Gesynchroniseerd om ${timeOnly.format(new Date(sync.lastSyncAt))}`
      : sync.state === "offline"
        ? "Alles wordt lokaal bewaard en gedeeld zodra er verbinding is."
        : undefined;
  // A long error message is cut off rather than pushing the header wider than a phone.
  const content = (
    <>
      <span className="size-[0.4375rem] flex-none rounded-full" style={{ background: dot }} />
      {/* Phone: only the dot, so the competition's name keeps its room. */}
      <span className="truncate max-sm:sr-only">
        {demo ? "Demo · niet gedeeld" : label[sync.state]}
        {!demo && unsynced > 0 && <span className="text-faint"> · {unsynced} nog te delen</span>}
      </span>
    </>
  );
  if (demo) {
    return <span className="flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-muted">{content}</span>;
  }
  return (
    <button
      type="button"
      onClick={onSync}
      disabled={sync.state === "syncing"}
      aria-live="polite"
      title={title ? `${title} Tik om nu te synchroniseren.` : "Tik om nu te synchroniseren."}
      className="-mx-2.5 flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.8125rem] text-muted hover:bg-hover hover:text-ink disabled:cursor-progress"
    >
      {content}
    </button>
  );
}

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="touch-targets mx-auto flex max-w-lg flex-1 flex-col justify-center gap-3 px-6 py-24">
      <span className="text-[0.8125rem] font-bold tracking-[0.2em]">BKC</span>
      <h1 className="text-[1.75rem] font-semibold tracking-tight">{title}</h1>
      {children && <p className="text-muted">{children}</p>}
      <Link href="/operator" className="font-semibold underline decoration-yellow decoration-2 underline-offset-4">
        Naar de wedstrijdleiding
      </Link>
    </main>
  );
}
