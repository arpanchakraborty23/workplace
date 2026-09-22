const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('http://localhost:8080/auth');
  await page.fill('input[type="email"]', 'admin@markom.dev');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button:has-text("Sign In")');
  await page.waitForURL('**/home');
  
  await page.goto('http://localhost:8080/meetings');
  console.log("At meetings page");
  await page.waitForTimeout(2000);
  
  const joinBtns = await page.$$('button:has-text("Join")');
  if (joinBtns.length > 0) {
    await joinBtns[0].click();
    console.log("Clicked join");
    await page.waitForTimeout(2000);
    const hasOverlay = await page.$('.fixed.inset-0.z-40');
    console.log("Has overlay:", !!hasOverlay);
    
    await page.evaluate(() => {
        window.history.pushState({}, '', '/tasks');
        window.dispatchEvent(new Event('popstate'));
    });
    console.log("Navigated to /tasks via history API");
    await page.waitForTimeout(2000);
    
    const hasWidget = await page.$('.fixed.bottom-4.right-4');
    console.log("Has MiniWidget:", !!hasWidget);
  } else {
    console.log("No join buttons found");
  }
  
  await browser.close();
})();
