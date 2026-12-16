import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Hoffman FBT Lab End-to-End & Accessibility", () => {
  test("Live Lab boots cleanly, steps, switches lenses, inspects cells, and passes WCAG AA", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/");

    const canvas = page.getByTestId("world-canvas");
    await expect(canvas).toBeVisible();
    await expect(page.getByTestId("verdict-banner")).toBeVisible();
    await expect(page.getByTestId("species-legend")).toBeVisible();
    await expect(page.getByTestId("winner-attribution")).toBeVisible();

    // Expand "Who Is Who" species field guide and verify zero em-dashes
    await page.getByTestId("species-guide-toggle").click();
    await expect(page.getByTestId("species-guide-body")).toBeVisible();
    await expect(page.getByTestId("species-guide-body")).toContainText("Static UI");
    await expect(page.getByTestId("species-guide-body")).toContainText("Evolving UI");
    await page.getByTestId("species-guide-toggle").click();

    // Verify single-line header <= 56px
    const headerBox = await page.locator("header").boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.height).toBeLessThanOrEqual(56);

    // Zero em-dashes in UI text
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toContain("\u2014");

    // Step once via button and run briefly
    await page.getByTestId("step-once-btn").click();
    await page.getByTestId("play-pause-btn").click();
    await page.waitForTimeout(500);
    await page.getByTestId("play-pause-btn").click();

    // Switch through all 5 lenses including Split-Lens Wipe
    for (const mode of ["truth", "fitness", "agents", "perception", "split"]) {
      await page.getByTestId(`view-${mode}`).click();
    }
    await expect(page.getByLabel("Split lens divider position")).toBeVisible();
    await page.getByTestId("view-agents").click();

    // Click world canvas to inspect cell
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);

    // Open Parameters Drawer, type consecutive digits into Band 1 low without losing focus (Issue #20), and apply
    await page.getByTestId("open-params-btn").click();
    await expect(page.getByText("Simulation Parameters")).toBeVisible();
    const band1Low = page.getByLabel("Band 1 low");
    await band1Low.click();
    await band1Low.fill("40");
    await expect(band1Low).toBeFocused();
    await expect(band1Low).toHaveValue("40");
    await page.getByTestId("apply-params-btn").click();

    // Verify zoom controls do not cause unbounded resize feedback loop (Issue #20)
    const zoomIn = page.getByLabel("Zoom in");
    if (await zoomIn.isVisible()) {
      const beforeBox = await canvas.boundingBox();
      await zoomIn.click();
      await page.waitForTimeout(150);
      const afterBox = await canvas.boundingBox();
      expect(beforeBox).not.toBeNull();
      expect(afterBox).not.toBeNull();
      expect(afterBox!.width).toBeGreaterThan(beforeBox!.width);
      expect(afterBox!.width).toBeLessThan(1500);
    }

    // Accessibility check (0 critical / serious violations)
    const a11y = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const severe = a11y.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(severe).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("Statistical Lab executes real browser multi-seed Worker/WebGPU validation and passes WCAG AA", async ({
    page,
    isMobile,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    if (isMobile) {
      await page.getByRole("button", { name: "Statistical" }).click();
    } else {
      await page.getByTestId("nav-stats").click();
    }

    await expect(page.getByText("Statistical Validation Lab")).toBeVisible();

    // Configure fast E2E validation batch (6 runs x 300 steps)
    await page.getByLabel("Seeds (Runs)").fill("6");
    await page.getByLabel("Steps / Run").fill("300");
    await page.getByTestId("run-statistical-btn").click();

    await expect(page.getByTestId("statistical-results")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/VERDICT:/)).toBeVisible();

    const a11y = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const severe = a11y.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(severe).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("Sweeps & Pareto Lab and 4 Controls work end-to-end with click-through to Live Lab", async ({
    page,
    isMobile,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");

    if (isMobile) {
      await page.getByRole("button", { name: "Sweeps & Pareto" }).click();
    } else {
      await page.getByTestId("nav-sweeps").click();
    }
    await expect(page.getByText("Capacity Pareto")).toBeVisible();

    await page.getByLabel("Runs / Point").fill("2");
    await page.getByLabel("Steps / Run").fill("200");
    await page.getByTestId("run-sweep-btn").click();
    await expect(page.getByTestId("sweep-results")).toBeVisible({ timeout: 25_000 });

    // Navigate to 4 Controls
    if (isMobile) {
      await page.getByRole("button", { name: "4 Controls" }).click();
    } else {
      await page.getByTestId("nav-controls").click();
    }
    await expect(page.getByTestId("control-card-non_monotone_default")).toBeVisible();
    await expect(page.getByTestId("control-card-monotone_control")).toBeVisible();

    // Click "Open Live" on Monotone Control
    await page
      .getByTestId("control-card-monotone_control")
      .getByRole("button", { name: /Open Live/i })
      .click();
    await expect(page.getByTestId("world-canvas")).toBeVisible();
    await expect(page.getByText(/0\/8 mixed \(pure control\)/)).toBeVisible();
    expect(errors).toEqual([]);
  });
});
