import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const OUT_DIR = join(process.cwd(), "docs", "images");
mkdirSync(OUT_DIR, { recursive: true });

const BASE_URL = process.env.PREVIEW_URL || "http://127.0.0.1:4179";

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.getByTestId("world-canvas").waitFor({ state: "visible" });

  // Advance simulation ~100 steps so the verdict, chart, and population divergence look vivid
  await page.getByTestId("play-pause-btn").click();
  await page.waitForTimeout(700);
  await page.getByTestId("play-pause-btn").click();

  // Click an agent-rich area on the canvas so Causal Inspector is populated
  const box = await page.getByTestId("world-canvas").boundingBox();
  if (box) {
    await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.45);
  }
  await page.waitForTimeout(150);

  await page.screenshot({ path: join(OUT_DIR, "live_lab_agents.png") });

  // Split-Lens Wipe view
  await page.getByTestId("view-split").click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(OUT_DIR, "live_lab_split_lens.png") });

  // Statistical Lab screenshot
  await page.getByTestId("nav-stats").click();
  await page.getByLabel("Seeds (Runs)").fill("12");
  await page.getByLabel("Steps / Run").fill("600");
  await page.getByTestId("run-statistical-btn").click();
  await page.getByTestId("statistical-results").waitFor({ state: "visible", timeout: 25_000 });
  await page.screenshot({ path: join(OUT_DIR, "statistical_lab.png") });

  // Sweeps & Capacity Pareto screenshot
  await page.getByTestId("nav-sweeps").click();
  await page.getByLabel("Runs / Point").fill("4");
  await page.getByLabel("Steps / Run").fill("500");
  await page.getByTestId("run-sweep-btn").click();
  await page.getByTestId("sweep-results").waitFor({ state: "visible", timeout: 25_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(OUT_DIR, "capacity_pareto_lab.png") });

  // 4 Controls screenshot
  await page.getByTestId("nav-controls").click();
  await page.getByTestId("run-all-controls-btn").click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(OUT_DIR, "four_controls_lab.png") });

  await browser.close();
  console.log("Captured fresh documentation screenshots into docs/images/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
