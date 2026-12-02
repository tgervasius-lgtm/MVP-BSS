import assert from "node:assert/strict";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, expect } from "@playwright/test";

const endpoint = "**/api/v1/me/web-attendance";

export async function proveWebAttendanceInChromium(
  executablePath: string,
  origin: string,
  worker: { email: string; password: string },
  nightWorker: { email: string; password: string },
  advanceServerClock: (time: string) => void
) {
  const browser = await chromium.launch({ executablePath });
  try {
    const cases = [
      { width: 1366, height: 768, day: "2026-03-10", overnight: false },
      { width: 390, height: 844, day: "2026-03-11", overnight: false },
      { width: 390, height: 844, day: "2026-12-31", overnight: true }
    ];
    for (const { width, height, day, overnight } of cases) {
      const account = overnight ? nightWorker : worker;
      const morning = `${day}T${overnight ? "21" : "07"}:00:00Z`;
      advanceServerClock(morning);
      const phone = width === 390;
      const context = await browser.newContext({
        viewport: { width, height }, hasTouch: phone, isMobile: phone, timezoneId: "Europe/Zagreb",
        serviceWorkers: "block", baseURL: origin, reducedMotion: "reduce"
      });
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.clock.setFixedTime(new Date(morning));
        await page.goto("/");
        await page.locator("#loginEmail").fill(account.email);
        await page.locator("#loginPassword").fill(account.password);
        await page.getByRole("button", { name: "Prijavi se" }).click();
        const arrival = page.getByRole("button", { name: "Evidentiraj dolazak" });
        const departure = page.getByRole("button", { name: "Evidentiraj odlazak" });
        const status = page.locator("#web-attendance-status");
        await expect(arrival).toBeVisible();

        if (phone && !overnight) {
          let intercepted = 0;
          await page.route(endpoint, async (route) => {
            if (route.request().method() !== "POST") return route.continue();
            intercepted += 1;
            if (intercepted === 2) {
              const stored = await route.fetch();
              assert.equal(stored.status(), 200, await stored.text());
            }
            await route.abort();
          });
          const verify = page.getByRole("button", { name: "Provjeri upis" });
          await arrival.click();
          await expect(status).toContainText("Upis nije potvrđen");
          await verify.click();
          await expect(status).toContainText("BSS još nema potvrdu");
          await arrival.click();
          await expect(status).toContainText("Upis nije potvrđen");
          await verify.click();
          assert.equal(intercepted, 2);
          await page.unroute(endpoint);
        } else {
          await arrival.click();
        }
        await expect(status).toContainText(`Dolazak je evidentiran u ${overnight ? "22:00" : "08:00"}`);
        await expect(departure).toBeVisible();
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"])
          .include(".worker-web-attendance").analyze();
        assert.deepEqual(violations, []);
        for (const viewport of phone ? [390, 360] : [1366]) {
          await page.setViewportSize({ width: viewport, height });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
        }

        const evening = overnight ? "2027-01-01T05:15:00Z" : `${day}T15:00:00Z`;
        advanceServerClock(evening);
        await page.clock.setFixedTime(new Date(evening));
        await departure.click();
        await expect(status).toContainText(`Odlazak je evidentiran u ${overnight ? "06:15" : "16:00"}`);
        await page.getByRole("button", { name: /Moji sati.*Mjesečna evidencija/ }).click();
        await expect(page.locator("#content")).toContainText("Moji sati");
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
