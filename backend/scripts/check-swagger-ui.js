/* eslint-disable no-console */
/**
 * Drive the Swagger UI in a real browser.
 *
 * The specification is generated, so the question is not whether it is
 * well formed but whether the page that shows it works: whether the
 * operations are listed, whether the Authorize button offers the bearer
 * scheme, and whether expanding an operation shows the request and the
 * responses.
 */
const path = require('path');

/**
 * The Playwright that can actually run a browser.
 *
 * Playwright is not a dependency of the project: it is a development
 * tool, and it is wherever the machine happens to keep it. The package
 * is looked for in the project first and then in the places npm keeps a
 * package it was run through without saving it.
 *
 * A copy that resolves is not the same as a copy that can launch: each
 * Playwright wants the build of the browser it was published with, and
 * the machine may have another build. So each copy is asked to open a
 * browser, and the first one that can is the one used.
 */
async function usablePlaywright() {
  const candidates = [
    'playwright',
    'playwright-core',
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'npm-cache/_npx/705bc6b22212b352/node_modules/playwright',
    ),
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright',
    ),
  ];

  for (const candidate of candidates) {
    let playwright;

    try {
      playwright = require(candidate);
    } catch {
      continue;
    }

    try {
      const browser = await playwright.chromium.launch();
      await browser.close();
      return playwright;
    } catch {
      // This copy cannot open a browser. The next one.
    }
  }

  return undefined;
}

const BASE = process.env.SWAGGER_URL ?? 'http://localhost:3000/api/docs';

(async () => {
  const playwright = await usablePlaywright();

  if (!playwright) {
    console.log(
      'No Playwright on this machine can open a browser, so the Swagger UI cannot be checked.',
    );
    process.exit(0);
  }

  const { chromium } = playwright;

  const browser = await chromium.launch();
  const page = await browser.newPage();

  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  await page.goto(BASE, { waitUntil: 'networkidle' });

  // The title of the page, which Swagger UI sets from the document.
  const title = await page.title();

  // The operation blocks on the page.
  await page.waitForSelector('.opblock', { timeout: 15000 });
  const operationCount = await page.locator('.opblock').count();

  // The tags: Swagger UI renders one section per tag.
  const tagCount = await page.locator('.opblock-tag').count();

  // The Authorize button and the schemes it offers.
  const authorizeButton = page.locator('button.authorize');
  const hasAuthorize = (await authorizeButton.count()) > 0;
  await authorizeButton.click();
  await page.waitForSelector('.auth-container', { timeout: 10000 });

  // The dialog holds two panels: the list of the schemes on offer, and
  // the form for the one that is open. The names are in both.
  const schemeNames = [
    ...new Set(
      (await page.locator('.auth-container h4 code').allTextContents()).map((n) => n.trim()),
    ),
  ];
  await page.keyboard.press('Escape');

  // Expand one operation and read what it shows.
  await page.locator('.opblock-summary').first().click();
  await page.waitForSelector('.opblock-body', { timeout: 10000 });
  const firstOperation = await page.locator('.opblock-summary-path').first().textContent();
  const hasResponses = (await page.locator('.opblock-body .responses-table').count()) > 0;

  // Expand an operation that has a request body, and check that the body
  // and its schema are shown.
  const writeOperation = page.locator('.opblock.opblock-post').nth(0);
  await writeOperation.locator('.opblock-summary').click();
  await writeOperation.locator('.opblock-body').waitFor({ timeout: 10000 });
  const writePath = (await writeOperation.locator('.opblock-summary-path').textContent())?.trim();
  const bodyCount = await writeOperation.locator('.opblock-section-request-body').count();
  const bodyText = bodyCount
    ? (await writeOperation.locator('.opblock-section-request-body').innerText()).replace(/\s+/g, ' ')
    : '';
  const responseCodes = await writeOperation
    .locator('.responses-table tr td.response-col_status')
    .allTextContents();

  await page.screenshot({ path: path.join(require('os').tmpdir(), 'iqz-swagger-ui.png'), fullPage: false });

  console.log('The Swagger UI');
  console.log(`  title:              ${title}`);
  console.log(`  operations:         ${operationCount}`);
  console.log(`  tag sections:       ${tagCount}`);
  console.log(`  authorize button:   ${hasAuthorize}`);
  console.log(`  auth schemes:       ${schemeNames.join(', ')}`);
  console.log(`  first operation:    ${firstOperation}`);
  console.log(`  responses rendered: ${hasResponses}`);
  console.log(`  request bodies:     ${bodyCount} (${writePath})`);
  console.log(`  body schema:         ${bodyText.slice(0, 160)}`);
  console.log(`  response codes:     ${responseCodes.map((c) => c.trim()).join(', ')}`);
  console.log(`  browser errors:     ${errors.length}`);
  for (const error of errors) console.log(`    - ${error}`);

  await browser.close();

  const failed =
    operationCount === 0 ||
    !hasAuthorize ||
    !schemeNames.includes('bearer') ||
    !schemeNames.includes('session') ||
    bodyCount === 0 ||
    errors.length > 0;

  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
