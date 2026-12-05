import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, expect, type Locator, type Page } from "@playwright/test";

const endpoint = /\/api\/v1\/me\/web-attendance(?:\?|$)/;
type Credentials = { email: string; password: string };

async function checkSurface(page: Page, card: Locator, width: number) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"])
    .include(".worker-web-attendance").analyze();
  assert.deepEqual(violations, []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  assert.equal(await card.evaluate(node => node.querySelectorAll(".worker-shift-primary").length), 1);
  const primary = await card.locator(".worker-shift-primary").boundingBox();
  assert.ok(primary && primary.height >= 44);
  if (width <= 390) {
    const row = await card.locator(".worker-shift-actions").boundingBox();
    assert.ok(row && Math.abs(primary.width - row.width) <= 1, "full-width mobile action");
  }
}

async function startWithKeyboard(page: Page, primary: Locator, status: Locator) {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let posts = 0;
  await page.route(endpoint, async route => {
    if (route.request().method() === "POST") {
      posts += 1;
      await waiting;
    }
    await route.continue();
  });
  await status.evaluate(node => { node.setAttribute("data-probe-mounted", "true"); });
  await primary.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(primary).toBeFocused();
  try {
    assert.ok(await primary.evaluate(node => getComputedStyle(node).outlineStyle !== "none"));
    await page.keyboard.press("Enter");
    await expect(status).toContainText("Čeka se potvrda dolaska.");
    await expect(status).toHaveAttribute("data-probe-mounted", "true");
    await expect(status).toBeFocused();
    await expect(page.getByRole("button", { name: "Čeka se potvrda…" })).toBeDisabled();
    await page.keyboard.press("Enter");
    assert.equal(posts, 1);
  } finally {
    release();
  }
  await expect(status).toContainText("Dolazak je evidentiran u 08:00");
  await expect(status).toBeFocused();
  await page.unroute(endpoint);
}

async function recoverInSameTab(page: Page, arrival: Locator, status: Locator, last: Locator) {
  const context = page.context();
  const postKeys: string[] = [];
  const checkedKeys: string[] = [];
  await page.route(endpoint, async route => {
    if (route.request().method() === "GET") {
      const key = new URL(route.request().url()).searchParams.get("requestKey");
      if (key) checkedKeys.push(key);
      await route.continue();
      return;
    }
    postKeys.push(route.request().headers()["idempotency-key"]!);
    if (postKeys.length === 2) {
      const saved = await route.fetch();
      assert.equal(saved.status(), 200, await saved.text());
    }
    await route.abort();
  });
  await context.setOffline(true);
  await expect(status).toContainText("Bez internetske veze");
  await expect(arrival).toBeDisabled();
  await arrival.press("Enter");
  assert.deepEqual(postKeys, []);
  await expect(last).toContainText("Odlazak · 10. 3. 2026. u 16:00");
  await context.setOffline(false);
  await expect(arrival).toBeEnabled();

  const verify = page.getByRole("button", { name: "Provjeri zapis" });
  await arrival.click();
  await expect(status).toContainText("Potvrda dolaska još se čeka");
  await expect(last).toContainText("Odlazak · 10. 3. 2026. u 16:00");
  await verify.focus();
  await page.keyboard.press("Enter");
  await expect(status).toContainText("BSS još nema potvrdu za prethodni zahtjev");
  await expect(status).toBeFocused();
  assert.deepEqual(checkedKeys, [postKeys[0]]);

  await arrival.evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click(); });
  await expect(status).toContainText("Potvrda dolaska još se čeka");
  assert.equal(postKeys.length, 2, "two rapid clicks started one request");
  await expect(last).toContainText("Odlazak · 10. 3. 2026. u 16:00");
  await page.reload();
  await expect(status).toContainText("Potvrđeno. Dolazak je evidentiran u 08:00.");
  await expect(arrival).toHaveCount(0);
  await expect(last).toContainText("Dolazak · u 08:00");
  assert.deepEqual(checkedKeys, postKeys);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("bss-web-attendance-attempt")), null);
  await page.unroute(endpoint);
}

export async function proveWebAttendanceInChromium(
  executablePath: string,
  origin: string,
  worker: Credentials,
  nightWorker: Credentials,
  advanceServerClock: (time: string) => void
) {
  const browser = await chromium.launch({ executablePath });
  const output = process.env.BSS_WEB_ATTENDANCE_PROOF_DIR;
  if (output) await mkdir(output, { recursive: true });
  try {
    const cases = [
      { width: 1366, height: 768, day: "2026-03-10", overnight: false },
      { width: 390, height: 844, day: "2026-03-11", overnight: false },
      { width: 360, height: 800, day: "2026-12-31", overnight: true }
    ];
    for (const { width, height, day, overnight } of cases) {
      const account = overnight ? nightWorker : worker;
      const morning = `${day}T${overnight ? "21" : "07"}:00:00Z`;
      advanceServerClock(morning);
      const phone = width <= 390;
      const context = await browser.newContext({
        viewport: { width, height }, hasTouch: phone, isMobile: phone, timezoneId: "Europe/Zagreb",
        serviceWorkers: "block", baseURL: origin, reducedMotion: "reduce"
      });
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.clock.setFixedTime(new Date(Date.parse(morning) - 5 * 60_000));
        await page.goto("/");
        await page.locator("#loginEmail").fill(account.email);
        await page.locator("#loginPassword").fill(account.password);
        await page.getByRole("button", { name: "Prijavi se" }).click();
        const card = page.getByRole("region", { name: "Današnja smjena" });
        const arrival = card.getByRole("button", { name: "Evidentiraj dolazak" });
        const departure = card.getByRole("button", { name: "Evidentiraj odlazak" });
        const status = card.getByRole("status");
        const last = card.locator("dl > div").filter({ hasText: "Zadnji potvrđeni zapis" });
        await expect(arrival).toBeVisible();
        await expect(card).toContainText("Prije smjene");
        if (!phone) await expect(last).toContainText("Odlazak · 10. 2. 2026. u 16:00");
        await expect(card.getByRole("button", { name: /Otvori.+zapis/ })).toHaveCount(0);
        await checkSurface(page, card, width);
        if (output) await card.screenshot({ path: join(output, `${width}-prije.png`) });
        await page.clock.setFixedTime(new Date(morning));

        if (width === 390) await recoverInSameTab(page, arrival, status, last);
        else if (!phone) await startWithKeyboard(page, arrival, status);
        else await arrival.tap();

        await expect(status).toContainText(`Dolazak je evidentiran u ${overnight ? "22:00" : "08:00"}`);
        await expect(departure).toBeVisible();
        await expect(card).toContainText("Smjena u tijeku");
        const detail = card.getByRole("button", { name: "Otvori današnji zapis" });
        await expect(detail).toBeVisible();
        await checkSurface(page, card, width);
        if (output) await card.screenshot({ path: join(output, `${width}-aktivna.png`) });

        if (!phone) {
          await page.keyboard.press("Tab");
          await expect(departure).toBeFocused();
          await page.keyboard.press("Tab");
          await expect(detail).toBeFocused();
          await page.keyboard.press("Enter");
          await expect(page.locator("#modal")).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(detail).toBeFocused();
        }

        const evening = overnight ? "2027-01-01T05:15:00Z" : `${day}T15:00:00Z`;
        advanceServerClock(evening);
        await page.clock.setFixedTime(new Date(evening));
        if (overnight) {
          await page.reload();
          await expect(card).toContainText("Radni dan 31. 12. 2026.");
          await expect(last).toContainText("Dolazak · 31. 12. 2026. u 22:00");
          await expect(departure).toBeVisible();
        }
        await departure.focus();
        await page.keyboard.press("Space");
        await expect(status).toContainText(overnight
          ? "Odlazak je evidentiran 1. 1. 2027. u 06:15"
          : "Odlazak je evidentiran u 16:00");
        await expect(status).toBeFocused();
        if (overnight) {
          await expect(last).toContainText("Odlazak · 1. 1. 2027. u 06:15");
          await expect(card).toContainText("Smjena završena");
          await expect(card.locator(".worker-shift-primary")).toHaveCount(0);
          await expect(card.getByRole("button", { name: "Otvori zapis smjene" })).toBeVisible();
        } else {
          await expect(last).toContainText("Odlazak · u 16:00");
          await expect(card).toContainText("Smjena završena");
          await expect(card.locator(".worker-shift-primary")).toHaveCount(0);
          await page.keyboard.press("Tab");
          await expect(detail).toBeFocused();
        }
        if (output) await card.screenshot({ path: join(output, `${width}-zavrsena.png`) });
        await card.locator(".worker-shift-detail").click();
        await expect(page.locator(".record-source b")).toHaveText("Web evidencija");
        await page.locator(".attendance-record-modal .close-btn").click();
        await page.getByRole("button", { name: /Moji sati.*Mjesečna evidencija/ }).click();
        await expect(page.locator("#content")).toContainText("Moji sati");
        if (overnight) {
          const year = page.getByRole("spinbutton", { name: "Mjesec — godina" });
          await year.fill("2026");
          await year.press("Tab");
          await page.getByRole("combobox", { name: "Mjesec — mjesec" }).selectOption("12");
          await expect(page.locator("#content")).toContainText("7:45 h");
        }
        await expect(page.locator("#content")).toContainText(overnight ? "22:00" : "08:00");
        await expect(page.locator("#content")).toContainText(overnight ? "06:15" : "16:00");
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
