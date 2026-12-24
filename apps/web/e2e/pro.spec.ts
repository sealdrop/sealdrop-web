import { expect, test } from "@playwright/test";

test("Pro validation page explains the offer and accepts pilot interest", async ({ page }) => {
  await page.route("**/api/pro/waitlist", async (route) => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    const body = request.postDataJSON() as Record<string, unknown>;
    expect(body).toMatchObject({
      email: "ucetni@example.cz",
      role: "accountant",
      frequency: "monthly",
      contact_consent: true,
    });
    await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ accepted: true }) });
  });

  await page.goto("/pro");
  await expect(page.getByRole("heading", { name: "Zero-account encryption. Pick the limit you need." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "One permanent encrypted portal for every client document." })).toBeVisible();
  await expect(page.getByText("€12 / month", { exact: true })).toBeVisible();

  await page.getByLabel("Work email").fill("ucetni@example.cz");
  await page.getByLabel("Your industry / role").selectOption("accountant");
  await page.getByLabel("How often do clients send you files?").selectOption("monthly");
  await page.getByLabel(/SealDrop may contact me/).check();
  await page.getByRole("button", { name: "Request early access" }).click();

  await expect(page.getByRole("status")).toContainText(/early-access list/i);
});

test("primary Pro action stays above the fold on a laptop viewport", async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 960 });
  await page.goto("/pricing");

  const action = page.locator(".l-pro-tiers").getByRole("link", { name: "Request early access" });
  await expect(action).toBeVisible();
  const box = await action.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(960);
});

test("Pro portal follows pointer tilt like the landing preview", async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 960 });
  await page.goto("/pro");
  const portal = page.locator(".l-pro-portal");
  await portal.scrollIntoViewIfNeeded();
  await expect(portal).toBeVisible();
  const box = await portal.boundingBox();
  expect(box).not.toBeNull();

  await page.mouse.move(box!.x + 12, box!.y + 12);
  await page.waitForTimeout(150);
  const leftTransform = await portal.evaluate((element) => (element as HTMLElement).style.transform);
  await page.mouse.move(box!.x + box!.width - 12, box!.y + box!.height - 12);
  await page.waitForTimeout(150);
  const rightTransform = await portal.evaluate((element) => (element as HTMLElement).style.transform);

  expect(leftTransform).toContain("perspective(900px)");
  expect(rightTransform).toContain("perspective(900px)");
  expect(rightTransform).not.toBe(leftTransform);
});
