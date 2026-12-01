// Run against an already started local workstation. SMOKE_REPORT enables the deep-evidence path.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const url = process.env.SMOKE_URL || "http://localhost:3000";
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
try {
  page.setDefaultTimeout(30000);
  const evidenceRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => { if (new URL(request.url()).port === "43121") evidenceRequests.push(request.url()); });
  await page.goto(url);
  await page.getByRole("button", { name: /cb_intraday_rank_t0/i }).click();
  await page.locator(".strategy-file").filter({ hasText: /14笔/ }).waitFor();
  await page.locator('input[type="file"]').setInputFiles({
    name: "browser-import.csv", mimeType: "text/csv",
    buffer: await readFile(new URL("../public/sample/account_trade.csv", import.meta.url)),
  });
  await page.locator(".strategy-file").filter({ hasText: "browser-import.csv" }).waitFor();
  const openPaths = async () => {
    await page.getByRole("button", { name: /路径实验/ }).first().click();
    const cohorts = page.locator(".path-cohort-grid button");
    await cohorts.first().waitFor();
    assert.equal(await cohorts.count(), 5);
    await page.getByRole("button", { name: /查看单次建仓.*T3/ }).click();
  };
  await openPaths();
  await page.locator(".path-table-wrap tbody tr").first().click();
  const drawer = page.locator(".episode-drawer");
  await drawer.waitFor();
  assert.equal(await drawer.locator(".episode-fill").count(), 2);
  assert.match(await drawer.innerText(), /证据边界/);
  if (process.env.SMOKE_SCREENSHOTS) {
    // Only the deterministic CSV drawer; never capture a user report/path.
    await mkdir(process.env.SMOKE_SCREENSHOTS, { recursive: true });
    await drawer.screenshot({ path: path.join(process.env.SMOKE_SCREENSHOTS, "synthetic-episode.png"), animations: "disabled" });
  }
  await drawer.locator("header button").click();
  assert.deepEqual(evidenceRequests, [], "CSV-only mode must not require a local evidence service");
  console.log("PASS sample → import CSV → five paths → T3 Episode and two fills (no evidence requests)");

  if (process.env.SMOKE_REPORT) {
    await page.locator(".strategy-report-loader input").fill(path.resolve(process.env.SMOKE_REPORT));
    await page.getByRole("button", { name: "识别并打开" }).click();
    await page.locator(".report-mode.complete").waitFor();
    await page.getByRole("button", { name: /路径实验/ }).first().click();
    const t3 = page.getByRole("button", { name: /查看单次建仓.*T3/ });
    if (await t3.getAttribute("aria-pressed") !== "true") await t3.click();
    await page.locator(".single-t3-ready").waitFor();
    assert.match(await page.locator(".single-t3-ready").innerText(), /证据覆盖与缺口/);
    const matched = page.locator(".single-t3-ready .strategy-table tbody tr").filter({ hasText:"999991" });
    await matched.first().waitFor();
    const rowText = await matched.first().innerText();
    assert.match(rowText, /13:01/);
    assert.match(rowText, /13:03/);
    const cells = await matched.first().locator("td").allTextContents();
    assert.equal(cells[4].trim(), "-1.0%");
    assert.equal(cells[5].trim(), "1.0%");
    console.log("PASS report import → structural diagnostics → reconciled T3 and market evidence");
  }
  assert.deepEqual(errors, []);
} catch (error) {
  console.error("Browser state:", (await page.locator("body").innerText()).slice(0, 1200), errors);
  throw error;
} finally {
  await browser.close();
}
