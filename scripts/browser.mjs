import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { config } from 'dotenv';
config({ quiet: true });
const base = process.env.BASE_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 3000);
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? 'chrome',
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url() + ' ' + r.status());
  });
  await page.goto(base);
  await page.waitForSelector('li.current:has-text("Out for delivery")', { timeout: 15000 });
  const id = await page.locator('#number').textContent();
  await page.click('#toggle');
  assert.equal((await page.locator('#toggle').innerText()).trim(), 'Resume');
  await page.getByText('Where is my order?', { exact: true }).click();
  await page.waitForSelector('#answer:has-text("picked up")');
  await page.fill('input', 'Why is my delivery late?');
  await page.press('input', 'Enter');
  await page.waitForSelector('#answer:has-text("delay")');
  await page.click('#events');
  await page.locator('summary').first().click();
  assert.match(await page.locator('details[open] pre').innerText(), /tool_calls/);
  await page.click('#close');
  const view = () => page.locator('#map svg').first().getAttribute('viewBox');
  const original = await view();
  await page.click('#plus');
  assert.notEqual(await view(), original);
  await page.click('#center');
  assert.equal(await view(), original);
  for (const width of [320, 390, 760, 820, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.waitForTimeout(150);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'Horizontal overflow at ' + width,
    );
  }
  await page.click('#speed');
  await page.click('#speed');
  await page.click('#toggle');
  await page.waitForSelector('#toggle:has-text("Replay")', { timeout: 25000 });
  assert.equal(await page.locator('#rider').textContent(), 'Delivery complete');
  assert.equal(await page.locator('li.done').count(), 6);
  await page.click('#toggle');
  await page.waitForSelector('li.current:has-text("Out for delivery")', { timeout: 10000 });
  assert.notEqual(await page.locator('#number').textContent(), id);
  await page.goto(new URL('/docs', base).href);
  await page.waitForSelector('.swagger-ui .opblock', { timeout: 10000 });
  assert.deepEqual(errors, []);
  console.log(
    'Browser passed: payment through delivery, SSE, support, event details, zoom, five widths, replay and Swagger UI.',
  );
} finally {
  await browser.close();
}
