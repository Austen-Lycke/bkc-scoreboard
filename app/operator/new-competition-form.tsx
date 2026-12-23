"use client";

import { useActionState, useState } from "react";
import { createCompetition, type CreateCompetitionState } from "./actions";

const field =
  "rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:border-ink";

/** Filled in from the latest competition, so a regular club day only needs a name and a date. */
export interface CompetitionDefaults {
  from: string;
  location: string;
  setupId?: string;
  countsForSeason: boolean;
  kind?: "spanish" | "wsa";
  /** WSA: shooters on the line at once, and whether the semi-final and final are shot. */
  lanes?: number;
  semifinal?: boolean;
  final?: boolean;
}

export function NewCompetitionForm({ setups, defaults }: { setups: { id: string; name: string }[]; defaults?: CompetitionDefaults }) {
  const [state, action, pending] = useActionState<CreateCompetitionState, FormData>(createCompetition, {});
  const [kind, setKind] = useState(defaults?.kind ?? "spanish");
  const spanishSetups = setups.filter((s) => !s.id.startsWith("wsa_"));
  return (
    <form action={action} className="mt-3 flex flex-col gap-4 rounded-xl border border-border bg-surface p-5">
      {defaults && (
        <p className="text-sm text-muted">
          Locatie en formaat komen van <span className="font-medium text-ink">{defaults.from}</span>. Pas aan waar nodig.
        </p>
      )}
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Naam
        <input name="name" required placeholder="Clubwedstrijd november" className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Datum
        <input name="date" type="date" required className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Locatie <span className="font-normal text-muted">(optioneel)</span>
        <input name="location" placeholder="Clublokaal" defaultValue={defaults?.location} className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Formaat
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as "spanish" | "wsa")} className={field}>
          <option value="spanish">Spaanse knockdown · per twee, wisselen</option>
          <option value="wsa">WSA knockdown · tot 15 tegelijk, per reeks</option>
        </select>
      </label>
      {kind === "spanish" ? (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Opstelling
          <select name="setupId" defaultValue={defaults?.setupId ?? "spanish_knockdown"} className={field}>
            {spanishSetups.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-3.5">
          <p className="text-sm text-muted">
            Volgens het WSA-reglement, junior en volwassenen apart. Ronde 1: iedereen 4 reeksen op variant 1 (groot naar klein), telkens 2 na elkaar en dan de volgende groep. Ronde 2: de volwassenen 2 reeksen op variant 2 (allemaal klein). 2:30 per reeks.
          </p>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Schutters tegelijk aan de lijn
            <input name="lanes" type="number" min={1} max={30} inputMode="numeric" defaultValue={defaults?.lanes ?? 15} className={field} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input name="semifinal" type="checkbox" defaultChecked={defaults?.semifinal ?? true} className="size-4 accent-[var(--ink)]" />
            Halve finale (beste helft van de volwassenen, variant 2)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input name="final" type="checkbox" defaultChecked={defaults?.final ?? true} className="size-4 accent-[var(--ink)]" />
            Finale (volgens WSA: elke reeks vallen er af, tot een duel om de winst)
          </label>
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input name="countsForSeason" type="checkbox" defaultChecked={defaults?.countsForSeason ?? true} className="size-4 accent-[var(--ink)]" />
        Telt mee voor het seizoensklassement
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-red-600">
          {state.error}
        </p>
      )}
      <button
        disabled={pending}
        className="rounded-lg bg-navy px-4 py-2.5 font-medium text-white hover:opacity-90 disabled:opacity-60 dark:bg-gold dark:text-navy"
      >
        {pending ? "Aanmaken…" : "Wedstrijd aanmaken"}
      </button>
    </form>
  );
}
