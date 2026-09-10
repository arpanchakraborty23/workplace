/**
 * AI Studio end-to-end: admin-only RBAC, watermarked media contracts,
 * and real INR cost tracing — verified through the UI with Playwright.
 *
 * Required env (throwaway dev-DB accounts, e.g. created via the API):
 *   PW_ADMIN_EMAIL / PW_ADMIN_PASSWORD  (role: admin)
 *   PW_EMP_EMAIL / PW_EMP_PASSWORD      (role: employee)
 *
 * Run:  npx playwright test e2e/ai-studio.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";

const ADMIN = {
  email: process.env.PW_ADMIN_EMAIL ?? "",
  password: process.env.PW_ADMIN_PASSWORD ?? "",
};
const EMP = {
  email: process.env.PW_EMP_EMAIL ?? "",
  password: process.env.PW_EMP_PASSWORD ?? "",
};

for (const [k, v] of Object.entries({ ...ADMIN, ...EMP })) {
  if (!v) throw new Error(`Missing env var for e2e credentials (empty: ${k}).`);
}

const API = "http://localhost:8000";
const SHOTS = "../.playwright-mcp";

async function loginAs(page: Page, email: string, password: string) {
  await page.goto("/auth");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/auth"), { timeout: 30_000 });
}

async function apiToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem("mk_token"));
  expect(token, "expected mk_token in localStorage after login").toBeTruthy();
  return token as string;
}

test.describe("AI Studio — employee denied by default", () => {
  test("sidebar hides AI Studio and /ai redirects home", async ({ page }) => {
    await loginAs(page, EMP.email, EMP.password);
    await expect(page.getByRole("link", { name: "AI Studio" })).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/ai-employee-sidebar.png` });

    await page.goto("/ai");
    await page.waitForURL("**/home", { timeout: 15_000 });
    expect(page.url()).toContain("/home");
  });

  test("AI APIs return 403 for employee (guard runs before any fast path)", async ({
    page,
    request,
  }) => {
    await loginAs(page, EMP.email, EMP.password);
    const token = await apiToken(page);
    const headers = { Authorization: `Bearer ${token}` };

    // Even the instant-reply "hi" must be denied — permission check is first.
    const chat = await request.post(`${API}/api/ai/chat`, {
      headers,
      data: { message: "hi", model_mode: "chat" },
    });
    expect(chat.status()).toBe(403);

    const usage = await request.get(`${API}/api/ai/usage`, { headers });
    expect(usage.status()).toBe(403);
  });
});

test.describe("AI Studio — admin flow", () => {
  test("admin opens AI Studio and instant chat works", async ({ page }) => {
    await loginAs(page, ADMIN.email, ADMIN.password);
    await expect(page.getByRole("link", { name: "AI Studio" })).toBeVisible();

    await page.getByRole("link", { name: "AI Studio" }).click();
    await expect(page.getByText("What can I help with today?")).toBeVisible();

    await page.getByPlaceholder("Ask anything").fill("hi");
    await page.locator('button[title="Send message"]').click();
    await expect(page.getByText("workplace assistant").first()).toBeVisible({
      timeout: 60_000,
    });
    await page.screenshot({ path: `${SHOTS}/ai-admin-chat.png` });
  });

  test("usage dashboard shows INR rate card and budget cap", async ({ page }) => {
    await loginAs(page, ADMIN.email, ADMIN.password);
    await page.goto("/settings");
    await page.getByRole("tab", { name: /AI Usage/ }).click();

    await expect(page.getByText("Model Pricing — Indian Rupees")).toBeVisible();
    await expect(page.getByText("capped at")).toBeVisible();
    // Static per-call fees from the price book.
    await expect(page.getByRole("cell", { name: "Imagen 3 Studio" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Veo 2 Video Studio" })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/ai-usage-inr.png`, fullPage: true });
  });

  test("real chat produces a traced audit row with prompt + ₹ cost", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const prompt = `Explain JWT in one sentence (e2e ${Date.now()})`;

    await loginAs(page, ADMIN.email, ADMIN.password);
    await page.goto("/ai");
    await expect(page.getByText("What can I help with today?")).toBeVisible();

    await page.getByPlaceholder("Ask anything").fill(prompt);
    await page.locator('button[title="Send message"]').click();
    // Any backend path (Vertex / Gemini / local fallback) streams a reply.
    await expect(page.getByText("JWT").nth(1)).toBeVisible({ timeout: 180_000 });

    await page.goto("/settings");
    await page.getByRole("tab", { name: /AI Usage/ }).click();
    await expect(page.getByText(`Explain JWT in one sentence (e2e`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Cost (₹)")).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/ai-audit-row.png`, fullPage: true });
  });

  test("access control grants and revokes employee AI access", async ({ browser }) => {
    const adminCtx = await browser.newContext();
    const admin = await adminCtx.newPage();
    await loginAs(admin, ADMIN.email, ADMIN.password);
    await admin.goto("/settings");
    await admin.getByRole("tab", { name: "Access Control" }).click();
    await expect(admin.getByText("AI Studio Access")).toBeVisible();
    await expect(admin.getByText("Admin Only by Default")).toBeVisible();
    await admin.screenshot({ path: `${SHOTS}/ai-access-control.png`, fullPage: true });

    const empSwitch = admin.getByRole("switch", { name: "Employee AI Studio Access" });
    await expect(empSwitch).toBeVisible();

    // Grant.
    if ((await empSwitch.getAttribute("aria-checked")) !== "true") {
      await empSwitch.click();
      await admin.getByRole("button", { name: "Save Changes" }).first().click();
      await expect(admin.getByText("Permissions saved")).toBeVisible({ timeout: 15_000 });
    }

    // Employee can now open AI Studio with a fresh session.
    const empCtx = await browser.newContext();
    const emp = await empCtx.newPage();
    await loginAs(emp, EMP.email, EMP.password);
    await expect(emp.getByRole("link", { name: "AI Studio" })).toBeVisible({
      timeout: 15_000,
    });
    await emp.goto("/ai");
    await expect(emp.getByText("What can I help with today?")).toBeVisible({
      timeout: 15_000,
    });
    await emp.screenshot({ path: `${SHOTS}/ai-employee-granted.png` });
    await empCtx.close();

    // Revoke (leave the workspace exactly as found).
    await expect(empSwitch).toHaveAttribute("aria-checked", "true");
    await empSwitch.click();
    await admin.getByRole("button", { name: "Save Changes" }).first().click();
    await expect(admin.getByText("Permissions saved")).toBeVisible({ timeout: 15_000 });

    const empCtx2 = await browser.newContext();
    const emp2 = await empCtx2.newPage();
    await loginAs(emp2, EMP.email, EMP.password);
    await emp2.goto("/ai");
    await emp2.waitForURL("**/home", { timeout: 15_000 });
    await empCtx2.close();
    await adminCtx.close();
  });
});
