
import { test, expect } from '@playwright/test';

test('PiP auto-minimize on navigation', async ({ page }) => {
  // We need to bypass auth for the test or just use the local UI
  await page.goto('http://localhost:8080/auth');
  await page.fill('input[type=email]', 'admin@markom.dev');
  await page.fill('input[type=password]', 'admin123');
  await page.click('button:has-text(Sign In)');
  await page.waitForURL('http://localhost:8080/home');
  
  // Go to chat
  await page.click('a[href=/chat]');
  await page.waitForURL('http://localhost:8080/chat');

  // We can just manually start a meeting by going to /meetings
  await page.click('a[href=/meetings]');
  await page.waitForURL('http://localhost:8080/meetings');
  
  // Start a new meeting
  await page.click('button:has-text(New Meeting)'); // Adjust selector as needed
});
