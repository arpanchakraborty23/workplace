import { chromium } from "playwright";
import fs from "fs";
import path from "path";
import { execSync } from "child_process";

const BASE_URL = "https://workplace.markom.co.in";
const OUTPUT_DIR = path.resolve("../demo-videos");

if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

// Stored authentication session from active user session
const AUTH_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmNTRiYjBhZi1jODQ3LTQzNzctYjkzMi03NzNhZjRmMDc1Y2IiLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE3OTAxNjk3MTd9.W3nif6azcBglq_1SuU0LkTyU76UzGLxyAonECqIGg1Y";
const AUTH_USER = JSON.stringify({
  user: {
    id: "f54bb0af-c847-4377-b932-773af4f075cb",
    email: "Arpan.Chakraborty@markom.co.in",
    full_name: "Arpan Chakraborty",
    emp_no: "EMP-A1C3",
    job_title: "Ai Engineer",
    department: "Engineering",
    designation: "AI Engineer",
    employment_type: "full-time",
    join_date: "2026-07-01",
    phone: "6290438432",
    avatar_url: null,
    manager_id: null
  },
  roles: ["admin"]
});

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Helper to simulate smooth mouse movements to element
async function smoothMoveTo(page, selectorOrPoint, steps = 15) {
  try {
    let targetX, targetY;
    if (typeof selectorOrPoint === "string") {
      const loc = page.locator(selectorOrPoint).first();
      const box = await loc.boundingBox();
      if (!box) return;
      targetX = box.x + box.width / 2;
      targetY = box.y + box.height / 2;
    } else {
      targetX = selectorOrPoint.x;
      targetY = selectorOrPoint.y;
    }
    await page.mouse.move(targetX, targetY, { steps });
    await sleep(200);
  } catch (e) {
    // Non-critical if move fails
  }
}

async function smoothClick(page, selector) {
  try {
    await smoothMoveTo(page, selector, 15);
    const loc = page.locator(selector).first();
    await loc.click();
    await sleep(400);
  } catch (e) {
    console.warn(`Click warning on ${selector}:`, e.message);
  }
}

// Injects an elegant custom cursor visualizer for video presentations
async function injectCursorVisualizer(page) {
  await page.evaluate(() => {
    if (document.getElementById("playwright-demo-cursor")) return;
    const cursor = document.createElement("div");
    cursor.id = "playwright-demo-cursor";
    cursor.style.position = "fixed";
    cursor.style.top = "0";
    cursor.style.left = "0";
    cursor.style.width = "20px";
    cursor.style.height = "20px";
    cursor.style.borderRadius = "50%";
    cursor.style.border = "2px solid #3b82f6";
    cursor.style.backgroundColor = "rgba(59, 130, 246, 0.35)";
    cursor.style.pointerEvents = "none";
    cursor.style.zIndex = "999999";
    cursor.style.transition = "transform 0.08s ease, width 0.15s ease, height 0.15s ease, background-color 0.15s ease";
    cursor.style.transform = "translate(-100px, -100px)";
    document.body.appendChild(cursor);

    window.addEventListener("mousemove", (e) => {
      cursor.style.transform = `translate(${e.clientX - 10}px, ${e.clientY - 10}px)`;
    });

    window.addEventListener("mousedown", () => {
      cursor.style.width = "14px";
      cursor.style.height = "14px";
      cursor.style.backgroundColor = "rgba(239, 68, 68, 0.7)";
      cursor.style.borderColor = "#ef4444";
    });

    window.addEventListener("mouseup", () => {
      cursor.style.width = "20px";
      cursor.style.height = "20px";
      cursor.style.backgroundColor = "rgba(59, 130, 246, 0.35)";
      cursor.style.borderColor = "#3b82f6";
    });
  });
}

// Injects a sleek presentation overlay pill at top-right
async function showSectionBadge(page, title, subtitle) {
  await page.evaluate(({ title, subtitle }) => {
    let pill = document.getElementById("demo-presentation-pill");
    if (!pill) {
      pill = document.createElement("div");
      pill.id = "demo-presentation-pill";
      pill.style.position = "fixed";
      pill.style.bottom = "24px";
      pill.style.right = "24px";
      pill.style.zIndex = "99999";
      pill.style.background = "linear-gradient(135deg, rgba(15, 23, 42, 0.95), rgba(30, 41, 59, 0.95))";
      pill.style.border = "1px solid rgba(59, 130, 246, 0.4)";
      pill.style.boxShadow = "0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 0 15px rgba(59, 130, 246, 0.2)";
      pill.style.borderRadius = "12px";
      pill.style.padding = "10px 18px";
      pill.style.backdropFilter = "blur(8px)";
      pill.style.fontFamily = "system-ui, -apple-system, sans-serif";
      pill.style.transition = "opacity 0.4s ease, transform 0.4s ease";
      pill.style.pointerEvents = "none";
      document.body.appendChild(pill);
    }
    pill.style.opacity = "1";
    pill.style.transform = "translateY(0)";
    pill.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px;">
        <span style="display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #3b82f6; box-shadow: 0 0 8px #3b82f6;"></span>
        <div style="font-weight: 700; font-size: 13px; color: #f8fafc; letter-spacing: 0.02em;">${title}</div>
      </div>
      <div style="font-size: 11px; color: #94a3b8; margin-top: 3px; margin-left: 16px;">${subtitle}</div>
    `;
  }, { title, subtitle });
}

async function runDemoRecording() {
  console.log("🎬 Launching Playwright Chromium in 1080p Recording Mode...");

  const browser = await chromium.launch({
    headless: true, // Run in headless mode for stable background recording
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--window-size=1920,1080"
    ]
  });

  const tempVideoDir = path.join(OUTPUT_DIR, "temp_recording_" + Date.now());
  fs.mkdirSync(tempVideoDir, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    recordVideo: {
      dir: tempVideoDir,
      size: { width: 1920, height: 1080 }
    },
    deviceScaleFactor: 1
  });

  const page = await context.newPage();

  console.log("🔑 Authenticating session...");
  await page.goto(`${BASE_URL}/auth`, { waitUntil: "networkidle" });
  await page.evaluate(({ token, user }) => {
    localStorage.setItem("mk_token", token);
    localStorage.setItem("mk_user", user);
  }, { token: AUTH_TOKEN, user: AUTH_USER });

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 1: Home Dashboard & Executive Overview
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("📊 Scene 1: Executive Dashboard...");
  await page.goto(`${BASE_URL}/home`, { waitUntil: "networkidle" });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "Executive Dashboard", "Realtime Workplace Overview & Productivity KPIs");
  await sleep(1800);

  // Smooth mouse exploration across KPIs
  await smoothMoveTo(page, "text=TASKS DUE TODAY");
  await sleep(800);
  await smoothMoveTo(page, "text=ATTENDANCE");
  await sleep(800);
  await smoothMoveTo(page, "text=LEAVE BALANCE");
  await sleep(800);

  // Smooth scroll down to attendance analytics
  await page.evaluate(() => window.scrollBy({ top: 320, behavior: "smooth" }));
  await sleep(1600);
  await smoothMoveTo(page, "text=Meeting Recordings");
  await sleep(1200);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await sleep(1000);

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 2: Enterprise AI Studio (Vertex AI, Gemini, Imagen 3, Veo 2)
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("🤖 Scene 2: Enterprise AI Studio & Vertex AI Models...");
  await smoothClick(page, 'aside a[href="/ai"]');
  await page.waitForURL("**/ai*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "Enterprise AI Studio", "Powered by Google Cloud Vertex AI & Gemini Models");
  await sleep(1500);

  // Check if we are on a clean chat screen, click "New Chat" if needed
  const newChatBtn = page.locator('button:has-text("New Chat")');
  if (await newChatBtn.count() > 0) {
    await smoothClick(page, 'button:has-text("New Chat")');
    await sleep(800);
  }

  // Showcase model mode tabs
  console.log("   -> Highlighting Gemini 3.6 Flash...");
  await smoothClick(page, 'button:has-text("Gemini 3.6")');
  await sleep(1200);

  console.log("   -> Highlighting Gemini 2.5 Flash (Vertex AI)...");
  await smoothClick(page, 'button:has-text("Gemini 2.5")');
  await showSectionBadge(page, "Gemini 2.5 Flash (Vertex AI)", "High-Throughput Enterprise Model with Google Cloud SLA");
  await sleep(2000);

  console.log("   -> Highlighting Imagen 3 Studio (Image Generation)...");
  await smoothClick(page, 'button:has-text("Imagen 3")');
  await showSectionBadge(page, "Imagen 3 Studio", "Photorealistic Enterprise Asset & Graphic Generation");
  await sleep(2200);

  console.log("   -> Highlighting Veo 2 Video Studio (Video Generation)...");
  await smoothClick(page, 'button:has-text("Veo 2")');
  await showSectionBadge(page, "Veo 2 Video Studio", "Cinematic AI Motion Video Sequences & Commercial Prompts");
  await sleep(2400);

  // Switch back to Gemini 3.6 Flash for quick live generation
  console.log("   -> Running live Gemini Prompt...");
  await smoothClick(page, 'button:has-text("Gemini 3.6")');
  await showSectionBadge(page, "Next-Gen Reasoning Agent", "Instant Multimodal Workplace Assistant");
  await sleep(1000);

  const textarea = page.locator("textarea").first();
  await smoothMoveTo(page, "textarea");
  await textarea.fill("Summarize the key advantages of MarKom Workplace for modern enterprise teams.");
  await sleep(600);

  const sendBtn = page.locator('button:has(svg.lucide-arrow-up), button[type="submit"]').last();
  await smoothClick(page, 'button:has(svg.lucide-arrow-up), button[type="submit"]');
  console.log("   -> Waiting for Gemini streamed reply...");
  await sleep(4500);

  // Highlight actions on the generated AI response
  await smoothMoveTo(page, "text=Download", 20).catch(() => {});
  await sleep(1000);

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 3: Enterprise Settings & Live Vertex AI Cost Tracing
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("⚙️ Scene 3: Enterprise AI Governance & Cost Tracing...");
  await smoothClick(page, 'aside a[href="/settings"]');
  await page.waitForURL("**/settings*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "AI Governance & Cost Tracing", "Active Provider: Google Cloud Vertex AI · Live ₹ Tracking");
  await sleep(1200);

  await smoothClick(page, "text=AI Usage & Cost");
  await sleep(1500);

  await smoothMoveTo(page, "text=Google Cloud Storage Bucket");
  await sleep(1200);
  await smoothMoveTo(page, "text=ESTIMATED COST");
  await sleep(1000);

  // Scroll down to examine model rate card in INR
  await page.evaluate(() => window.scrollBy({ top: 300, behavior: "smooth" }));
  await sleep(2000);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await sleep(800);

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 4: Modern Task Management & Planner Hub
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("📋 Scene 4: Interactive Tasks & Kanban Planner...");
  await smoothClick(page, 'aside a[href="/tasks"]');
  await page.waitForURL("**/tasks*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "Tasks & Planner Hub", "Multi-view Kanban, Grid Spreadsheet, List & Workload Charts");
  await sleep(1600);

  // Switch to All tasks
  const filterBtn = page.locator('button:has-text("My tasks")');
  if (await filterBtn.count() > 0) {
    await smoothClick(page, 'button:has-text("My tasks")');
    await sleep(400);
    const allOption = page.locator('[role="option"]:has-text("All tasks"), div:has-text("All tasks")').last();
    if (await allOption.count() > 0) {
      await allOption.click();
      await sleep(1000);
    }
  }

  // Smoothly hover across Kanban columns
  await smoothMoveTo(page, "text=To Do");
  await sleep(700);
  await smoothMoveTo(page, "text=In Progress");
  await sleep(700);
  await smoothMoveTo(page, "text=Completed");
  await sleep(700);

  // Switch views: Grid -> List -> Charts
  console.log("   -> Switching to Grid View...");
  await smoothClick(page, 'button:has-text("Grid")');
  await sleep(1500);

  console.log("   -> Switching to List View...");
  await smoothClick(page, 'button:has-text("List")');
  await sleep(1500);

  console.log("   -> Switching to Charts View...");
  await smoothClick(page, 'button:has-text("Charts")');
  await sleep(2000);

  console.log("   -> Back to Kanban Board...");
  await smoothClick(page, 'button:has-text("Board")');
  await sleep(1200);

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 5: Analytics & Intelligence
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("📈 Scene 5: Analytics & Intelligence...");
  await smoothClick(page, 'aside a[href="/analytics"]');
  await page.waitForURL("**/analytics*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "Analytics & Business Intelligence", "Velocity Metrics, Completion Trends & Issue Distribution");
  await sleep(2000);

  await page.evaluate(() => window.scrollBy({ top: 280, behavior: "smooth" }));
  await sleep(1800);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await sleep(1000);

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 6: Projects & Deliverables
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("📁 Scene 6: Projects Portfolio...");
  await smoothClick(page, 'aside a[href="/projects"]');
  await page.waitForURL("**/projects*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "Project Portfolio", "Milestone Tracking & Cross-Functional Delivery");
  await sleep(2000);

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 7: Unified Team Collaboration (Chat & Meetings)
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("💬 Scene 7: Collaboration Chat...");
  await smoothClick(page, 'aside a[href="/chat"]');
  await page.waitForURL("**/chat*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "Unified Collaboration Hub", "Realtime Team Channels & 1-Click Instant Calling");
  await sleep(2000);

  console.log("📹 Scene 7b: LiveKit HD Video Meetings...");
  await smoothClick(page, 'aside a[href="/meetings"]');
  await page.waitForURL("**/meetings*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "LiveKit HD Video Conferencing", "WebRTC Calling, Screen Sharing & Room Management");
  await sleep(2200);

  // ─────────────────────────────────────────────────────────────────────────────
  // SCENE 8: People & HRMS Suite
  // ─────────────────────────────────────────────────────────────────────────────
  console.log("👥 Scene 8: People & Organization...");
  await smoothClick(page, 'aside a[href="/team"]');
  await page.waitForURL("**/team*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "People & Organization Roster", "Employee Directory, Designations & Hierarchy");
  await sleep(2200);

  // Outro: return to Home
  await smoothClick(page, 'aside a[href="/home"]');
  await page.waitForURL("**/home*", { timeout: 15000 });
  await injectCursorVisualizer(page);
  await showSectionBadge(page, "MarKom Workplace", "The Unified Enterprise Operating System");
  await sleep(2500);

  console.log("🏁 Walkthrough complete. Finalizing video context...");
  await context.close();
  await browser.close();

  // Find generated video in temp folder
  const files = fs.readdirSync(tempVideoDir);
  const webmFile = files.find((f) => f.endsWith(".webm"));
  if (!webmFile) {
    throw new Error("No webm video was generated by Playwright.");
  }

  const rawWebmPath = path.join(tempVideoDir, webmFile);
  const finalMp4Path = path.join(OUTPUT_DIR, "markom-workplace-client-presentation.mp4");
  const finalWebmPath = path.join(OUTPUT_DIR, "markom-workplace-client-presentation.webm");

  fs.copyFileSync(rawWebmPath, finalWebmPath);
  console.log(`✅ Raw WebM saved: ${finalWebmPath}`);

  console.log("🎞️ Converting to ultra-compatible 1080p MP4 with FFmpeg...");
  try {
    execSync(
      `ffmpeg -y -i "${rawWebmPath}" -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -movflags +faststart "${finalMp4Path}"`,
      { stdio: "inherit" }
    );
    console.log(`🎉 Final MP4 Video Created: ${finalMp4Path}`);
  } catch (err) {
    console.warn("FFmpeg conversion error:", err.message);
  }

  // Cleanup temp recording dir
  fs.rmSync(tempVideoDir, { recursive: true, force: true });
  console.log("✨ All done! Demo video is ready for client presentations.");
}

runDemoRecording().catch((err) => {
  console.error("❌ Recording failed:", err);
  process.exit(1);
});
