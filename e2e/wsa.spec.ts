import { expect, test, type Page } from "@playwright/test";

/**
 * A WSA day on the WSA demo: Junior and Volwassenen on the line, the line running ahead of the
 * scorecards (typed in Kaarten), the series countdown and the warmup on the TV, then the semi-final,
 * the final and the podium.
 */

function watchErrors(page: Page, errors: string[]) {
  page.on("pageerror", (err) => errors.push(`${page.url()}: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`${page.url()}: ${msg.text()}`);
  });
}

/** The beurt on the line (Lijn). */
const heading = (page: Page) => page.locator("main h2").getByText(/ · (ronde \d( · (1ste|2de) helft)?|halve finale|finale · reeks \d) · beurt \d+$/);
/** The beurt whose cards are being typed (Kaarten). */
const cardsTitle = (page: Page) => page.locator("main h2");
const cells = (page: Page) => page.locator("main input[inputmode=numeric]");
const tab = (page: Page, name: string) => page.locator("nav").getByRole("button", { name: new RegExp(`^${name}`) });

/** The phase picker sits in the Menu: open it, then pick. */
async function setPhase(page: Page, label: string) {
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByLabel("Fase").selectOption({ label });
}

async function openWsaInRound1(page: Page) {
  await page.goto("/operator/live?c=demo-wsa");
  await expect(page.getByText("Demowedstrijd WSA · demo")).toBeVisible();
  await setPhase(page, "Ronde 1");
  await tab(page, "Lijn").click();
  await expect(page.getByText("Junior · ronde 1 · 1ste helft · beurt 1")).toBeVisible();
}

/** A part of the day is done (round 1, the qualification, the semi-final): go straight on. */
async function goOnIfAsked(page: Page) {
  const goOn = page.getByRole("button", { name: /^Meteen door met / });
  await expect(heading(page).or(goOn).first()).toBeVisible();
  if (await goOn.isVisible()) {
    await goOn.click();
    await expect(heading(page)).toBeVisible();
  }
}

/**
 * On Kaarten: types every card of the beurt shown with the keyboard (Enter to the next cell, Enter on
 * the last one saves). The first series of the day (2·4·6·8·10) gives every row its own score, so nobody
 * ties; the rest is all 10s. Returns how many cells there were.
 */
async function typeCards(page: Page) {
  const title = await cardsTitle(page).innerText();
  const series = /finale · reeks/.test(title) ? 1 : 2;
  const n = await cells(page).count();
  await cells(page).first().focus();
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / series);
    const value = / 1ste helft /.test(title) && i % series === 0 ? 2 * (row + 1) : 10;
    await page.keyboard.type(String(value));
    await page.keyboard.press("Enter");
  }
  // Read in one step: the title goes once the last open beurt is in.
  await expect.poll(async () => (await cardsTitle(page).allInnerTexts())[0] ?? "done").not.toBe(title);
  return n;
}

/** The beurt on the line shoots, its cards get typed right after it, and the line follows. Returns the number of cells. */
async function shootHeat(page: Page) {
  await goOnIfAsked(page);
  const title = await heading(page).innerText();
  await tab(page, "Kaarten").click();
  await expect(cardsTitle(page)).toHaveText(title);
  const n = await typeCards(page);
  await tab(page, "Lijn").click();
  await expect.poll(async () => (await heading(page).allInnerTexts())[0] ?? "done").not.toBe(title);
  return n;
}

/** A tab, Volgorde (the second part of Inschrijving), or Voorbereiden in the Menu. */
async function openView(page: Page, name: string) {
  if (name === "Voorbereiden") {
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("button", { name }).click();
  } else if (name === "Volgorde") {
    await tab(page, "Inschrijving").click();
    await page.getByRole("tab", { name: "Volgorde" }).click();
  } else await page.getByRole("button", { name, exact: false }).first().click();
}

test("the line runs ahead of the cards; the TV shows saved scores only; a typo is refused; save and undo", async ({ context, page }) => {
  const errors: string[] = [];
  watchErrors(page, errors);
  await openWsaInRound1(page);

  const tv = await context.newPage();
  watchErrors(tv, errors);
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.goto("/tv?c=demo-wsa");
  const line = tv.getByRole("region", { name: "Nu aan de lijn" });
  await expect(line).toContainText("Ronde 1 · Junior");
  // The board: a header row and the three juniors.
  await expect(line.getByRole("row")).toHaveCount(4);

  // The juniors are done shooting: the adults go to their frames before any card is typed.
  await page.getByRole("button", { name: "Volgende beurt →" }).click();
  await expect(page.getByText("Volwassenen · ronde 1 · 1ste helft · beurt 1")).toBeVisible();
  await expect(line).toContainText("Ronde 1 · Volwassenen");
  await expect(page.locator("main")).toContainText("3 kaarten nog in te typen");
  await expect(tab(page, "Kaarten")).toHaveText("Kaarten3");

  // Terug undoes a mis-click, and Volgende beurt puts the adults back.
  await page.getByRole("button", { name: "← Terug naar de vorige beurt" }).click();
  await expect(line).toContainText("Ronde 1 · Junior");
  await page.getByRole("button", { name: "Volgende beurt →" }).click();
  await expect(line).toContainText("Ronde 1 · Volwassenen");

  // Kaarten opens on the oldest open beurt: the juniors.
  await tab(page, "Kaarten").click();
  await expect(cardsTitle(page)).toHaveText("Junior · ronde 1 · 1ste helft · beurt 1");
  await expect(cells(page)).toHaveCount(6);

  // 25 can't be made on 2·4·6·8·10: red, and no saving.
  const first = cells(page).first();
  await first.fill("25");
  await cells(page).nth(1).focus();
  const typo = page.getByRole("alert").filter({ hasText: "kan niet" });
  await expect(typo).toContainText("25 kan niet");
  await expect(page.getByRole("button", { name: /Eerst de rode vakjes/ })).toBeDisabled();

  // All of round 1 is on 2·4·6·8·10: 40 is for the tens of round 2.
  await cells(page).nth(3).fill("40");
  await cells(page).nth(4).focus();
  await expect(typo).toHaveText("KD 1, reeks 1: 25, 40 kan niet op deze platen (2·4·6·8·10).");

  await first.fill("24");
  await cells(page).nth(3).fill("10");
  await expect(typo).toHaveCount(0);
  for (let i = 1; i < 6; i++) await cells(page).nth(i).fill(String(i % 2 ? 10 : i));
  await page.getByRole("button", { name: /^Opslaan/ }).click();
  // On to the beurt on the line; the TV stays on it, the juniors' totals count.
  await expect(cardsTitle(page)).toHaveText("Volwassenen · ronde 1 · 1ste helft · beurt 1");
  await expect(cells(page)).toHaveCount(28);
  await expect(line).toContainText("Ronde 1 · Volwassenen");
  await expect(tab(page, "Kaarten")).toHaveText("Kaarten");

  // Typed but not saved: not on the TV. Saved: the series and the total.
  const shown28 = line.getByRole("cell", { name: "28", exact: true });
  await cells(page).first().fill("28");
  await expect(shown28).toHaveCount(0);
  await page.getByRole("button", { name: /^Opslaan/ }).click();
  await expect(shown28).toHaveCount(2);

  // Undo: the adult card goes back to a draft.
  await page.getByRole("button", { name: /Ongedaan maken/ }).click();
  await expect(cells(page).first()).toHaveValue("28");
  await expect(shown28).toHaveCount(0);

  expect(errors).toEqual([]);
});

test("the series countdown and the warmup run on the TV", async ({ context, page }) => {
  test.setTimeout(60_000);
  await openWsaInRound1(page);
  const tv = await context.newPage();
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.goto("/tv?c=demo-wsa");

  // Series 1 starts after a 3-2-1 on the TV; the series clock starts at "Start!".
  await page.getByRole("button", { name: "Start reeks 1" }).click();
  await expect(page.locator("main")).toContainText("Aftellen op TV");
  await expect(tv.getByRole("timer", { name: "Aftellen" })).toHaveText(/^[321]$/);
  await expect(tv.getByRole("timer", { name: "Reekstimer" })).toHaveText(/^Reeks 1\s*van 4\s*2:30$/);
  await expect(page.locator("main")).toContainText(/Reeks 1 van 4 · loopt op TV\s*2:(30|29|28)/, { timeout: 6000 });
  await expect(tv.getByRole("timer", { name: "Reekstimer" })).toHaveText(/^Reeks 1\s*van 4\s*2:(30|29|28)$/);

  // Pauzeren: the clock stands still on both screens; Hervatten goes on from there after a 3-2-1.
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Pauzeren" }).click();
  await expect(tv.getByRole("status", { name: "Gepauzeerd" })).toContainText(/Reeks 1 · nog 2:2\d/);
  await expect(page.locator("main")).toContainText(/Gepauzeerd · reeks 1\s*2:2\d/);
  const frozen = await tv.getByRole("status", { name: "Gepauzeerd" }).innerText();
  await page.waitForTimeout(1500);
  expect(await tv.getByRole("status", { name: "Gepauzeerd" }).innerText()).toBe(frozen);
  await page.getByRole("button", { name: "Hervatten" }).click();
  await expect(tv.getByRole("status", { name: "Gepauzeerd" })).toHaveCount(0);
  await expect(tv.getByRole("timer", { name: "Aftellen" })).toHaveText(/^[321]$/);
  await expect(page.locator("main")).toContainText(/Reeks 1 van 4 · loopt op TV\s*2:2\d/, { timeout: 6000 });

  // Leaving a beurt with series to go asks first.
  await page.getByRole("button", { name: "Volgende beurt →" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "nog niet gedaan" })).toBeVisible();
  await page.getByRole("button", { name: "Annuleren" }).click();

  // Everyone is ready early: 10 seconds of recovery on the TV, then series 2 for its full time.
  await page.getByRole("button", { name: "Naar reeks 2" }).click();
  await expect(tv.getByRole("timer", { name: "Aftellen" })).toContainText("Herstel · reeks 2 start over");
  await expect(tv.getByRole("timer", { name: "Aftellen" })).toContainText(/(10|9|8)$/);
  await expect(tv.getByRole("timer", { name: "Aftellen" })).toHaveText("Start!", { timeout: 12_000 });
  await expect(tv.getByRole("timer", { name: "Reekstimer" })).toHaveText(/^Reeks 2\s*van 4\s*2:(30|29|28)$/);
  // After 2 of the 4 series the beurt is done: the next group is up.
  await page.getByRole("button", { name: "Reeks beëindigen" }).click();
  await expect(page.locator("main")).toContainText("Reeksen gedaan");
  await expect(tv.getByRole("timer", { name: "Reekstimer" })).toContainText("Klaar");

  // Everyone had their turn: the juniors are back for the second half, series 3 and 4.
  await page.getByRole("button", { name: "Volgende beurt →" }).click();
  await expect(heading(page)).toHaveText("Volwassenen · ronde 1 · 1ste helft · beurt 1");
  await page.getByRole("button", { name: "Volgende beurt →" }).click();
  await expect(heading(page)).toHaveText("Junior · ronde 1 · 2de helft · beurt 1");
  await expect(tv.getByRole("region", { name: "Nu aan de lijn" })).toContainText("2de helft");
  await expect(tv.getByRole("timer", { name: "Reekstimer" })).toHaveText(/^Reeks 3\s*van 4\s*2:30$/);
  await page.getByRole("button", { name: "Start reeks 3" }).click();
  await expect(page.locator("main")).toContainText(/Reeks 3 van 4 · loopt op TV/, { timeout: 6000 });

  await setPhase(page, "Opwarming");
  await expect(page.getByText("Opwarmtimer op TV")).toBeVisible();
  await expect(tv.getByText(/^(5:00|4:59|4:58)$/)).toBeVisible();
});

test("starting series 1 during the warmup moves on to round 1, so the TV shows the countdown", async ({ context, page }) => {
  await page.goto("/operator/live?c=demo-wsa");
  await expect(page.getByText("Demowedstrijd WSA · demo")).toBeVisible();
  await setPhase(page, "Opwarming");
  await page.getByRole("button", { name: "Lijn", exact: true }).click();
  const tv = await context.newPage();
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.goto("/tv?c=demo-wsa");
  await expect(tv.getByText(/^(5:00|4:59|4:58)$/)).toBeVisible();

  await page.getByRole("button", { name: "Start reeks 1" }).click();
  await expect(page.getByLabel("Fase")).toHaveValue("round1");
  // One countdown: the warmup's is gone, the series' is on the TV.
  await expect(page.getByText("Opwarmtimer op TV")).toHaveCount(0);
  await expect(tv.getByRole("timer", { name: "Reekstimer" })).toHaveText(/^Reeks 1\s*van 4\s*2:(30|29|28)$/, { timeout: 6000 });
});

test("one tap on a name enters the shooter, a double tap too, and it can be undone", async ({ page }) => {
  await page.goto("/operator/live?c=demo-wsa");
  await tab(page, "Inschrijving").click();
  await expect(page.getByRole("heading", { name: "17 ingeschreven" })).toBeVisible();
  await page.getByRole("button", { name: /Stijn Debruyne/ }).dblclick();
  await expect(page.getByRole("heading", { name: "18 ingeschreven" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Stijn Debruyne is erbij");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Ongedaan maken" }).click();
  await expect(page.getByRole("heading", { name: "17 ingeschreven" })).toBeVisible();
  // With the keyboard: type a part of the name, Enter.
  await page.getByLabel("Zoek schutter").fill("debruy");
  await page.getByLabel("Zoek schutter").press("Enter");
  await expect(page.getByRole("heading", { name: "18 ingeschreven" })).toBeVisible();
});

test("semi-final and final can be switched off in Voorbereiden", async ({ page }) => {
  await openWsaInRound1(page);
  await expect(page.getByLabel("Fase").locator("option", { hasText: /^Halve finale$/ })).toHaveCount(1);
  await openView(page, "Voorbereiden");
  await page.getByRole("switch", { name: /Halve finale/ }).click();
  await expect(page.getByRole("switch", { name: /Halve finale/ })).toHaveAttribute("aria-checked", "false");
  await expect(page.getByLabel("Fase").locator("option", { hasText: /^Halve finale$/ })).toHaveCount(0);
  await expect(page.getByLabel("Fase").locator("option", { hasText: /^Finale$/ })).toHaveCount(1);
});

test("a whole WSA day: qualification, semi-final, final and podium", async ({ context, page, isMobile }) => {
  test.skip(isMobile, "types every card with the keyboard");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchErrors(page, errors);
  await openWsaInRound1(page);

  // Round 1, in two halves: all four beurten shoot before any card is typed. It's done once the line is on round 2.
  const next = page.getByRole("button", { name: "Volgende beurt →" });
  await next.click();
  await expect(heading(page)).toHaveText("Volwassenen · ronde 1 · 1ste helft · beurt 1");
  await next.click();
  await expect(heading(page)).toHaveText("Junior · ronde 1 · 2de helft · beurt 1");
  await next.click();
  await expect(heading(page)).toHaveText("Volwassenen · ronde 1 · 2de helft · beurt 1");
  await next.click();
  await expect(page.getByText("Ronde 1 is klaar")).toBeVisible();
  await expect(page.locator("main")).toContainText("34 kaarten nog in te typen");
  // The break: the cards of round 1 get typed meanwhile, then round 2 starts on the line.
  await page.getByRole("button", { name: "Pauze starten" }).click();
  await expect(page.getByLabel("Fase")).toHaveValue("break");
  await tab(page, "Kaarten").click();
  // The four beurten of round 1, and the adults already on the line for round 2. The juniors are done.
  await expect(page.getByRole("tab")).toHaveCount(5);
  for (let i = 0; i < 4; i++) await typeCards(page);
  await expect(cardsTitle(page)).toHaveText("Volwassenen · ronde 2 · beurt 1");
  await tab(page, "Lijn").click();
  await expect(heading(page)).toHaveText("Volwassenen · ronde 2 · beurt 1");

  // Round 2: 2 series on the tens, for the adults only.
  expect(await shootHeat(page)).toBe(28);
  await expect(page.getByText("Ronde 2 is klaar")).toBeVisible();
  await goOnIfAsked(page);
  await expect(page.getByLabel("Fase")).toHaveValue("semifinal");
  // Only the adults shoot on, the best half of 14: 7. The final waits for their cards.
  await expect(heading(page)).toHaveText("Volwassenen · halve finale · beurt 1");
  await expect(next).toHaveCount(0);
  await expect(page.locator("main")).toContainText("Typ eerst alle open kaarten in");
  await tab(page, "Kaarten").click();
  expect(await typeCards(page)).toBe(14);
  await tab(page, "Lijn").click();

  // Final: all 7 of them, then fewer after every series, down to a duel.
  await goOnIfAsked(page);
  for (const [i, shooters] of [7, 6, 4, 3, 2].entries()) {
    await expect(heading(page)).toHaveText(`Volwassenen · finale · reeks ${i + 1} · beurt 1`);
    expect(await shootHeat(page)).toBe(shooters);
  }
  await expect(page.getByText("Alle beurten zijn geschoten")).toBeVisible();

  const tv = await context.newPage();
  watchErrors(tv, errors);
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.goto("/tv?c=demo-wsa");
  await expect(tv.getByText("Podium", { exact: true })).toBeVisible();
  await expect(tv.locator("section", { hasText: "Volwassenen" })).toContainText("1");

  // Standings: the podium on top, then the final's, the semi-final's and the qualification's.
  await page.getByRole("button", { name: "Stand", exact: true }).click();
  await page.getByRole("tab", { name: "Volwassenen" }).click();
  // The passes grouped under their part of the day.
  await expect(page.locator("main").getByText("Halve finale", { exact: true })).toBeVisible();
  await expect(page.locator("main").getByText("Finale", { exact: true })).toBeVisible();
  // The juniors were done after the qualification.
  await page.getByRole("tab", { name: "Junior" }).click();
  await expect(page.locator("main").getByText("Ronde 1", { exact: true })).toBeVisible();
  await expect(page.locator("main").getByText("Ronde 2", { exact: true })).toHaveCount(0);
  await expect(page.locator("main").getByText("Halve finale", { exact: true })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test("an afkamping is one extra series: most points wins, no called targets", async ({ context, page }) => {
  const errors: string[] = [];
  watchErrors(page, errors);
  await openWsaInRound1(page);
  const tv = await context.newPage();
  watchErrors(tv, errors);
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.goto("/tv?c=demo-wsa");

  // Two of the three juniors are level after their 4 series.
  await tab(page, "Kaarten").click();
  for (const half of ["1ste", "2de"]) {
    await expect(cardsTitle(page)).toHaveText(`Junior · ronde 1 · ${half} helft · beurt 1`);
    await expect(cells(page)).toHaveCount(6);
    for (let i = 0; i < 6; i++) await cells(page).nth(i).fill(i < 2 ? "30" : "20");
    await page.getByRole("button", { name: /^Opslaan/ }).click();
    if (half === "2de") break;
    // The adults shoot (and get their cards typed) in between.
    await expect(cardsTitle(page)).toHaveText("Volwassenen · ronde 1 · 1ste helft · beurt 1");
    for (let i = 0; i < 28; i++) await cells(page).nth(i).fill("20");
    await page.getByRole("button", { name: /^Opslaan/ }).click();
  }
  await tab(page, "Afkamping").click();
  await page.getByRole("button", { name: "Afkamping starten" }).click();
  await expect(page.locator("main")).toContainText("Extra reeks · WSA variant 1");
  await expect(page.getByText("Welk doel roept de scheidsrechter?")).toHaveCount(0);

  // The series timer runs on the TV like that of a beurt.
  await expect(tv.getByText("Extra reeks", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start reeks" }).click();
  await expect(tv.getByRole("timer", { name: "Aftellen" })).toHaveText(/^[321]$/);
  await expect(tv.getByRole("timer", { name: "Reekstimer" })).toHaveText(/2:(30|29|28)$/, { timeout: 6000 });
  await page.getByRole("button", { name: "Reeks beëindigen" }).click();
  await expect(page.locator("main")).toContainText("Reeks gedaan · typ de punten");

  // A score the plates can't make is refused; level again says so.
  const save = page.getByRole("button", { name: /^(Afkamping opslaan|Opslaan · nog gelijk)/ });
  await cells(page).nth(0).fill("25");
  await cells(page).nth(1).fill("18");
  await expect(page.getByRole("alert").filter({ hasText: "kan niet" })).toHaveText("25 kan niet op deze platen (2·4·6·8·10).");
  await expect(save).toBeDisabled();
  await cells(page).nth(0).fill("18");
  await expect(page.locator("main")).toContainText("Nog gelijk tussen");
  await cells(page).nth(0).fill("24");
  await cells(page).nth(0).press("Enter");
  await cells(page).nth(1).press("Enter");
  await expect(tv.getByText("Wint de afkamping")).toHaveCount(1);
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");

  // Settled, and back to the round: the adults still have to shoot.
  await expect(page.locator("main")).toContainText("Gespeelde afkampingen");
  await expect(page.getByRole("button", { name: "Afkamping starten" })).toHaveCount(0);
  await expect(page.getByLabel("Fase")).toHaveValue("round1");
  await expect(tv.getByRole("region", { name: "Nu aan de lijn" })).toContainText("Ronde 1 · Volwassenen");
  expect(errors).toEqual([]);
});

test("on a touchscreen the WSA controls are at least 44px", async ({ page, isMobile }) => {
  test.skip(!isMobile, "touch layout only");
  await openWsaInRound1(page);
  for (const view of ["Lijn", "Kaarten", "Inschrijving", "Volgorde", "Stand", "Voorbereiden"]) {
    await openView(page, view);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".touch-targets :is(button, a[href], [role=radio], [role=tab], [role=switch], select, input:not([type=checkbox]):not([type=radio]))")]
        .filter((el) => el.offsetParent !== null)
        .map((el) => ({ el: (el.innerText || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 30), r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
        .map(({ el, r }) => `${el} ${Math.round(r.width)}×${Math.round(r.height)}`),
    );
    expect(small, view).toEqual([]);
  }
});
