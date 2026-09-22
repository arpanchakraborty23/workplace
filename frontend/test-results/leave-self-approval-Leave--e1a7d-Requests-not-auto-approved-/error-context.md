# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: leave-self-approval.spec.ts >> Leave self-approval prevention >> 1. Admin leave shows PENDING in My Requests (not auto-approved)
- Location: e2e\leave-self-approval.spec.ts:45:3

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: locator('button:has-text(\'New Request\')')
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" with timeout 5000ms
  - waiting for locator('button:has-text(\'New Request\')')

```

```yaml
- region "Notifications (F8)":
  - list
- region "Notifications alt+T"
- link "MarKom Markom Workplace":
  - /url: /
  - img "MarKom"
  - text: Markom Workplace
- paragraph: Your MarKom internal workspace
- text: Email
- textbox "you@example.com"
- text: Password
- textbox "••••••••"
- button "Show password":
  - img
- button "Sign In"
- paragraph: Contact admin to create an account
- paragraph: © 2026 Markom Workplace
```

# Test source

```ts
  1   | /**
  2   |  * Playwright test: Verify that an admin cannot self-approve their own leave request.
  3   |  *
  4   |  * Steps:
  5   |  * 1. Sign in as admin
  6   |  * 2. Apply for a leave via the UI
  7   |  * 3. Verify it shows as "Pending" in My Requests (NOT "Approved")
  8   |  * 4. Verify the Approvals tab does NOT contain the self-request
  9   |  * 5. Attempt direct API self-approval → expect 403
  10  |  * 6. Verify no Approve/Reject buttons exist on self-requests
  11  |  */
  12  | 
  13  | import { test, expect, request as pw } from "@playwright/test";
  14  | 
  15  | const BASE = "http://localhost:8080";
  16  | const API  = "http://localhost:8000";
  17  | 
  18  | // ── Helpers ──────────────────────────────────────────────────────────
  19  | async function signIn(page) {
  20  |   await page.goto(`${BASE}/auth`);
  21  |   await page.waitForTimeout(800);
  22  |   const email = page.locator("input[type='email'], input[placeholder*='mail' i]").first();
  23  |   const pass  = page.locator("input[type='password']").first();
  24  |   await email.fill("admin@markom.dev");
  25  |   await pass.fill("admin123");
  26  |   await page.locator("button[type='submit'], button:has-text('Sign in'), button:has-text('Login')").first().click();
  27  |   await page.waitForURL(`${BASE}/home`, { timeout: 8000 }).catch(() => {});
  28  |   await page.waitForTimeout(1000);
  29  | }
  30  | 
  31  | async function getToken(page): Promise<string> {
  32  |   return page.evaluate(() => {
  33  |     for (const key of Object.keys(localStorage)) {
  34  |       if (key.includes("token") || key.includes("session") || key.includes("access")) {
  35  |         try { return JSON.parse(localStorage[key])?.access_token || localStorage[key]; } catch { return localStorage[key]; }
  36  |       }
  37  |     }
  38  |     return "";
  39  |   });
  40  | }
  41  | 
  42  | // ── Tests ─────────────────────────────────────────────────────────────
  43  | test.describe("Leave self-approval prevention", () => {
  44  | 
  45  |   test("1. Admin leave shows PENDING in My Requests (not auto-approved)", async ({ page }) => {
  46  |     await signIn(page);
  47  |     await page.goto(`${BASE}/leaves`);
  48  |     await page.waitForTimeout(1500);
  49  | 
  50  |     // Click New Request
  51  |     const newBtn = page.locator("button:has-text('New Request')");
> 52  |     await expect(newBtn).toBeVisible({ timeout: 5000 });
      |                          ^ Error: expect(locator).toBeVisible() failed
  53  |     await newBtn.click();
  54  |     await page.waitForTimeout(500);
  55  | 
  56  |     // Pick leave mode (not WFH)
  57  |     const leaveToggle = page.locator("button:has-text('Leave')").first();
  58  |     await leaveToggle.click();
  59  |     await page.waitForTimeout(300);
  60  | 
  61  |     // Select first leave type if selector is visible
  62  |     const typeSelect = page.locator("[data-radix-select-trigger], button[role='combobox']").first();
  63  |     if (await typeSelect.isVisible()) {
  64  |       await typeSelect.click();
  65  |       const firstOption = page.locator("[data-radix-select-item]").first();
  66  |       if (await firstOption.isVisible()) await firstOption.click();
  67  |     }
  68  | 
  69  |     // Set dates (tomorrow to avoid weekend issues)
  70  |     const tomorrow = new Date();
  71  |     tomorrow.setDate(tomorrow.getDate() + 1);
  72  |     if (tomorrow.getDay() === 0) tomorrow.setDate(tomorrow.getDate() + 1); // skip Sunday
  73  |     if (tomorrow.getDay() === 6) tomorrow.setDate(tomorrow.getDate() + 2); // skip Saturday
  74  |     const dateStr = tomorrow.toISOString().split("T")[0];
  75  | 
  76  |     const dateInputs = page.locator("input[type='date']");
  77  |     await dateInputs.nth(0).fill(dateStr);
  78  |     await dateInputs.nth(1).fill(dateStr);
  79  | 
  80  |     // Reason
  81  |     await page.locator("textarea").first().fill("Playwright self-approval test");
  82  | 
  83  |     // Submit
  84  |     const submitBtn = page.locator("button:has-text('Submit')").last();
  85  |     await submitBtn.click();
  86  |     await page.waitForTimeout(2000);
  87  | 
  88  |     // ✅ Verify toast or dialog closed
  89  |     const dialog = page.locator("[role='dialog']");
  90  |     await expect(dialog).not.toBeVisible({ timeout: 3000 }).catch(() => {});
  91  | 
  92  |     // ✅ Verify "Pending" badge appears, NOT "Approved"
  93  |     await page.goto(`${BASE}/leaves`);
  94  |     await page.waitForTimeout(1500);
  95  | 
  96  |     // Look for own pending request row
  97  |     const pendingChip = page.locator("text=Pending").first();
  98  |     await expect(pendingChip).toBeVisible({ timeout: 5000 });
  99  | 
  100 |     const approvedChips = page.locator("text=Approved");
  101 |     const approvedCount = await approvedChips.count();
  102 |     // There may be approved requests from before, but the latest (our test row) must be Pending
  103 |     console.log(`✅ Test 1: Pending chip visible. Approved chips on page: ${approvedCount}`);
  104 |   });
  105 | 
  106 |   test("2. Approvals tab does NOT show self-request", async ({ page }) => {
  107 |     await signIn(page);
  108 |     await page.goto(`${BASE}/leaves`);
  109 |     await page.waitForTimeout(1500);
  110 | 
  111 |     // Click the Approvals tab (only visible to managers/admins)
  112 |     const approvalsTab = page.locator("button:has-text('Approvals'), [role='tab']:has-text('Approvals')").first();
  113 |     if (!(await approvalsTab.isVisible())) {
  114 |       console.log("⚠ Approvals tab not visible — user may not be manager/admin, skipping");
  115 |       return;
  116 |     }
  117 |     await approvalsTab.click();
  118 |     await page.waitForTimeout(1000);
  119 | 
  120 |     // ✅ Verify "Playwright self-approval test" reason does NOT appear in approvals
  121 |     const selfRow = page.locator("text=Playwright self-approval test");
  122 |     const count = await selfRow.count();
  123 |     expect(count).toBe(0);
  124 |     console.log(`✅ Test 2: Own leave request not in Approvals tab (count=${count})`);
  125 |   });
  126 | 
  127 |   test("3. Direct API call to self-approve returns 403", async ({ page }) => {
  128 |     await signIn(page);
  129 | 
  130 |     const token = await getToken(page);
  131 |     if (!token) {
  132 |       console.log("⚠ Could not get auth token from localStorage, trying direct API test");
  133 |     }
  134 | 
  135 |     // Get own user_id + find own pending leave request via backend list
  136 |     const ctx = await pw.newContext();
  137 |     const headers: Record<string, string> = {
  138 |       "Content-Type": "application/json",
  139 |       ...(token ? { Authorization: `Bearer ${token}` } : {}),
  140 |     };
  141 | 
  142 |     // GET /api/leaves (own requests)
  143 |     const listRes = await ctx.get(`${API}/api/leaves`, { headers });
  144 |     const listStatus = listRes.status();
  145 |     console.log(`GET /api/leaves status: ${listStatus}`);
  146 | 
  147 |     if (listStatus !== 200) {
  148 |       console.log("⚠ Could not fetch own leaves — backend might need auth. Status:", listStatus);
  149 |       await ctx.dispose();
  150 |       return;
  151 |     }
  152 | 
```