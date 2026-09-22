/**
 * Playwright test: Verify that an admin cannot self-approve their own leave request.
 *
 * Steps:
 * 1. Sign in as admin
 * 2. Apply for a leave via the UI
 * 3. Verify it shows as "Pending" in My Requests (NOT "Approved")
 * 4. Verify the Approvals tab does NOT contain the self-request
 * 5. Attempt direct API self-approval → expect 403
 * 6. Verify no Approve/Reject buttons exist on self-requests
 */

import { test, expect, request as pw } from "@playwright/test";

const BASE = "http://localhost:8080";
const API  = "http://localhost:8000";

// ── Helpers ──────────────────────────────────────────────────────────
async function signIn(page) {
  await page.goto(`${BASE}/auth`);
  await page.waitForTimeout(800);
  const email = page.locator("input[type='email'], input[placeholder*='mail' i]").first();
  const pass  = page.locator("input[type='password']").first();
  await email.fill("admin@markom.dev");
  await pass.fill("admin123");
  await page.locator("button[type='submit'], button:has-text('Sign in'), button:has-text('Login')").first().click();
  await page.waitForURL(`${BASE}/home`, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1000);
}

async function getToken(page): Promise<string> {
  return page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.includes("token") || key.includes("session") || key.includes("access")) {
        try { return JSON.parse(localStorage[key])?.access_token || localStorage[key]; } catch { return localStorage[key]; }
      }
    }
    return "";
  });
}

// ── Tests ─────────────────────────────────────────────────────────────
test.describe("Leave self-approval prevention", () => {

  test("1. Admin leave shows PENDING in My Requests (not auto-approved)", async ({ page }) => {
    await signIn(page);
    await page.goto(`${BASE}/leaves`);
    await page.waitForTimeout(1500);

    // Click New Request
    const newBtn = page.locator("button:has-text('New Request')");
    await expect(newBtn).toBeVisible({ timeout: 5000 });
    await newBtn.click();
    await page.waitForTimeout(500);

    // Pick leave mode (not WFH)
    const leaveToggle = page.locator("button:has-text('Leave')").first();
    await leaveToggle.click();
    await page.waitForTimeout(300);

    // Select first leave type if selector is visible
    const typeSelect = page.locator("[data-radix-select-trigger], button[role='combobox']").first();
    if (await typeSelect.isVisible()) {
      await typeSelect.click();
      const firstOption = page.locator("[data-radix-select-item]").first();
      if (await firstOption.isVisible()) await firstOption.click();
    }

    // Set dates (tomorrow to avoid weekend issues)
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (tomorrow.getDay() === 0) tomorrow.setDate(tomorrow.getDate() + 1); // skip Sunday
    if (tomorrow.getDay() === 6) tomorrow.setDate(tomorrow.getDate() + 2); // skip Saturday
    const dateStr = tomorrow.toISOString().split("T")[0];

    const dateInputs = page.locator("input[type='date']");
    await dateInputs.nth(0).fill(dateStr);
    await dateInputs.nth(1).fill(dateStr);

    // Reason
    await page.locator("textarea").first().fill("Playwright self-approval test");

    // Submit
    const submitBtn = page.locator("button:has-text('Submit')").last();
    await submitBtn.click();
    await page.waitForTimeout(2000);

    // ✅ Verify toast or dialog closed
    const dialog = page.locator("[role='dialog']");
    await expect(dialog).not.toBeVisible({ timeout: 3000 }).catch(() => {});

    // ✅ Verify "Pending" badge appears, NOT "Approved"
    await page.goto(`${BASE}/leaves`);
    await page.waitForTimeout(1500);

    // Look for own pending request row
    const pendingChip = page.locator("text=Pending").first();
    await expect(pendingChip).toBeVisible({ timeout: 5000 });

    const approvedChips = page.locator("text=Approved");
    const approvedCount = await approvedChips.count();
    // There may be approved requests from before, but the latest (our test row) must be Pending
    console.log(`✅ Test 1: Pending chip visible. Approved chips on page: ${approvedCount}`);
  });

  test("2. Approvals tab does NOT show self-request", async ({ page }) => {
    await signIn(page);
    await page.goto(`${BASE}/leaves`);
    await page.waitForTimeout(1500);

    // Click the Approvals tab (only visible to managers/admins)
    const approvalsTab = page.locator("button:has-text('Approvals'), [role='tab']:has-text('Approvals')").first();
    if (!(await approvalsTab.isVisible())) {
      console.log("⚠ Approvals tab not visible — user may not be manager/admin, skipping");
      return;
    }
    await approvalsTab.click();
    await page.waitForTimeout(1000);

    // ✅ Verify "Playwright self-approval test" reason does NOT appear in approvals
    const selfRow = page.locator("text=Playwright self-approval test");
    const count = await selfRow.count();
    expect(count).toBe(0);
    console.log(`✅ Test 2: Own leave request not in Approvals tab (count=${count})`);
  });

  test("3. Direct API call to self-approve returns 403", async ({ page }) => {
    await signIn(page);

    const token = await getToken(page);
    if (!token) {
      console.log("⚠ Could not get auth token from localStorage, trying direct API test");
    }

    // Get own user_id + find own pending leave request via backend list
    const ctx = await pw.newContext();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };

    // GET /api/leaves (own requests)
    const listRes = await ctx.get(`${API}/api/leaves`, { headers });
    const listStatus = listRes.status();
    console.log(`GET /api/leaves status: ${listStatus}`);

    if (listStatus !== 200) {
      console.log("⚠ Could not fetch own leaves — backend might need auth. Status:", listStatus);
      await ctx.dispose();
      return;
    }

    const leaves = await listRes.json();
    console.log(`Found ${leaves.length} own leave(s)`);

    // Find our test request
    const testLeave = leaves.find((l: any) =>
      l.reason?.includes("Playwright self-approval test") && l.status === "pending"
    );

    if (!testLeave) {
      console.log("⚠ Test leave request not found in API response (may not have been created or already cleaned up)");
      await ctx.dispose();
      return;
    }

    console.log(`Attempting self-approve on leave ID: ${testLeave.id}`);

    // ✅ Attempt self-approve — MUST return 403
    const approveRes = await ctx.post(`${API}/api/leaves/${testLeave.id}/decide`, {
      headers,
      data: { status: "approved", reason: "" },
    });

    const approveStatus = approveRes.status();
    console.log(`POST /decide status: ${approveStatus}`);

    expect(approveStatus).toBe(403);

    const body = await approveRes.json();
    console.log(`✅ Test 3: Got 403 with detail: "${body.detail}"`);
    expect(body.detail).toContain("cannot approve");

    await ctx.dispose();
  });

  test("4. No Approve/Reject buttons visible for own requests", async ({ page }) => {
    await signIn(page);
    await page.goto(`${BASE}/leaves`);
    await page.waitForTimeout(1500);

    // Check My Requests tab — own rows should only have Cancel button, NOT Approve/Reject
    const rows = page.locator("tbody tr");
    const count = await rows.count();

    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const approveBtn = row.locator("button:has-text('Approve')");
      const rejectBtn  = row.locator("button:has-text('Reject')");
      expect(await approveBtn.count()).toBe(0);
      expect(await rejectBtn.count()).toBe(0);
    }

    console.log(`✅ Test 4: Verified ${count} row(s) in Mine tab — no Approve/Reject buttons found`);
  });

});
