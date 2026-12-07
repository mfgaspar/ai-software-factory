import { expect, test, type Page } from '@playwright/test'

/*
 * Smoke tests against the seeded demo server (`demo_server.py --idle`) and a production build
 * of the web app; playwright.config.ts starts both. The demo server has no sign-in: every
 * request acts as `local`, an Admin. The tests run in order: the audit test looks for the gate
 * decision the approval test makes.
 */

const REPO = 'billing-engine-v2'
const STATUSES = ['pending', 'started', 'stopped', 'needs_attention', 'completed', 'buggy'] as const

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBe(innerWidth)
}

test.describe.configure({ mode: 'serial' })

let approvedKey: string | undefined
const NOTE = `e2e: plan looks fine ${Date.now()}`

test('dashboard: six status cards with counts and a queue of items', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(new RegExp(`/p/${REPO}`))
  await expect(page.getByRole('heading', { level: 1, name: REPO })).toBeVisible()

  const cards = page.getByRole('radiogroup', { name: 'Work items by status' }).getByRole('radio')
  await expect(cards).toHaveCount(6)
  for (const status of STATUSES) {
    const count = page.getByTestId(`kpi-${status}`)
    await expect(count).toHaveText(/^\d+$/)
    expect(Number(await count.textContent()), `${status} count`).toBeGreaterThan(0)
  }

  const rows = page.getByRole('table', { name: 'Work item queue' }).locator('tr[data-key]')
  await expect(rows.first()).toBeVisible()
  expect(await rows.count()).toBeGreaterThan(5)
  await noHorizontalScroll(page)
})

test('new work item actions fit a desktop-height viewport without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1365, height: 768 })
  await page.goto(`/p/${REPO}/new`)

  const createAction = page.getByRole('button', { name: 'Create & Queue' })
  await expect(createAction).toBeVisible()
  const createBox = await createAction.boundingBox()
  expect(createBox).toBeTruthy()
  expect(createBox!.y + createBox!.height).toBeLessThanOrEqual(768)

  await page.getByRole('tab', { name: 'Import from upstream' }).click()
  const importAction = page.getByRole('button', { name: /Import Selected/ })
  await expect(importAction).toBeVisible()
  const importBox = await importAction.boundingBox()
  expect(importBox).toBeTruthy()
  expect(importBox!.y + importBox!.height).toBeLessThanOrEqual(768)

  await page.getByRole('tab', { name: 'Create' }).click()
  await page.getByRole('textbox', { name: /Specification/ }).evaluate((el) => {
    const textarea = el as HTMLTextAreaElement
    textarea.style.height = '600px'
  })
  const expandedBox = await createAction.boundingBox()
  expect(expandedBox).toBeTruthy()
  expect(expandedBox!.y + expandedBox!.height).toBeGreaterThan(768)

  const pageContent = page.locator('main > div').first()
  const scrollBefore = await pageContent.evaluate((el) => el.scrollTop)
  await createAction.scrollIntoViewIfNeeded()
  const scrollAfter = await pageContent.evaluate((el) => el.scrollTop)
  expect(scrollAfter).toBeGreaterThan(scrollBefore)
  const scrolledBox = await createAction.boundingBox()
  expect(scrolledBox).toBeTruthy()
  expect(scrolledBox!.y + scrolledBox!.height).toBeLessThanOrEqual(768)
})

test('new project wizard scrolls its content instead of clipping the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1365, height: 768 })
  await page.goto('/new-project')

  const pageContent = page.locator('main > div').first()
  const saveAndExit = page.getByRole('button', { name: 'Save & Exit' })
  await expect(saveAndExit).toBeVisible()

  const initialBox = await saveAndExit.boundingBox()
  expect(initialBox).toBeTruthy()
  expect(initialBox!.y + initialBox!.height).toBeGreaterThan(768)

  await saveAndExit.scrollIntoViewIfNeeded()
  const scrollTop = await pageContent.evaluate((el) => el.scrollTop)
  expect(scrollTop).toBeGreaterThan(0)
  const finalBox = await saveAndExit.boundingBox()
  expect(finalBox).toBeTruthy()
  expect(finalBox!.y + finalBox!.height).toBeLessThanOrEqual(768)
})

test('foundation: a Brainstorming started on the new project screen continues on the Brainstorming page', async ({ page }) => {
  await page.goto(`/new-project?repo=${REPO}`)
  const composer = page.getByRole('textbox', { name: 'Message Compose' })
  await expect(composer).toBeEnabled()
  await composer.fill('A billing engine for invoices')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const thread = page.getByRole('log', { name: 'Session thread' })
  await expect(thread.getByText(/Playing it back/)).toBeVisible()
  await page.getByRole('button', { name: 'Save & Exit' }).click()

  await page.getByRole('link', { name: 'Brainstorming' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Brainstorming' })).toBeVisible()
  await expect(page.getByRole('log', { name: 'Session thread' }).getByText('A billing engine for invoices', { exact: true })).toBeVisible()
  await expect(page.getByRole('log', { name: 'Session thread' }).getByText(/Playing it back/)).toBeVisible()
  await noHorizontalScroll(page)
})

test('approve a clarify gate from the quick review; the item moves on', async ({ page }) => {
  await page.goto(`/p/${REPO}`)
  await page.locator('[data-status="needs_attention"]').first().click()
  await expect(page).toHaveURL(/status=needs_attention/)

  const queue = page.getByRole('table', { name: 'Work item queue' })
  const row = queue
    .locator('tr[data-key]')
    .filter({ has: page.getByRole('button', { name: 'Review Plan' }) })
    .first()
  await expect(row).toBeVisible()
  const key = await row.getAttribute('data-key')
  expect(key).toBeTruthy()
  approvedKey = key!

  await row.getByRole('button', { name: 'Review Plan' }).click()
  const dialog = page.getByRole('dialog', { name: `Review plan · ${key}` })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('clarify-gate', { exact: true })).toBeVisible()
  await dialog.getByLabel('Note (optional)').fill(NOTE)
  await dialog.getByRole('button', { name: 'Approve & Plan' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(`${key} approved`).first()).toBeVisible()

  // It continues to the later steps: off Needs Attention (started, then completed).
  await page.goto(`/p/${REPO}/items/${key}`)
  const status = page.locator('main span[data-status]').first()
  await expect(status).toBeVisible()
  await expect(status).not.toHaveAttribute('data-status', 'needs_attention', { timeout: 30_000 })
  await expect(page.getByText('HITL Gate Passed')).toBeVisible()
})

test('a completed item shows current change evidence without made-up scores', async ({ page }) => {
  await page.goto(`/p/${REPO}?status=completed`)
  const row = page.getByRole('table', { name: 'Work item queue' }).locator('tr[data-key]').first()
  await expect(row).toBeVisible()
  await row.getByRole('link').first().click()
  await expect(page).toHaveURL(new RegExp(`/p/${REPO}/items/`))
  await expect(page.locator('main span[data-status]').first()).toHaveAttribute('data-status', 'completed')
  await expect(page.getByRole('heading', { name: 'Test execution matrix' })).toHaveCount(0)
  await expect(page.getByLabel(/^Placeholder:/)).toHaveCount(0)
  const assessment = page.getByRole('region', { name: 'Current branch assessment' })
  await expect(assessment).toBeVisible()
  await expect(assessment).toContainText('Blast radius: Unknown')
  await expect(assessment).toContainText('Production disruption: Unknown')
})

test('the audit trail lists the gate decision', async ({ page }) => {
  test.skip(!approvedKey, 'needs the approval test')
  await page.goto(`/audit?action=work_item_gate&work_item=${approvedKey}`)
  const table = page.getByRole('table', { name: 'Audit entries' })
  const entry = table.locator('tbody').filter({ hasText: 'Decided a work item gate' }).filter({ hasText: approvedKey! })
  await expect(entry).toHaveCount(1)
  await entry.getByRole('button', { name: 'Details of Decided a work item gate' }).click()
  await expect(entry.getByText(NOTE, { exact: false })).toBeVisible()
})

test.describe('phone (390 × 844)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('dashboard: 3 × 2 status grid, item cards, no sideways scroll', async ({ page }) => {
    await page.goto(`/p/${REPO}`)
    const cards = page.getByRole('radiogroup', { name: 'Work items by status' }).getByRole('radio')
    await expect(cards).toHaveCount(6)
    await expect(page.getByTestId('kpi-pending')).toHaveText(/^\d+$/)
    const boxes = await cards.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.x, r.y]))
    const xs = new Set(boxes.map(([x]) => Math.round(x)))
    const ys = new Set(boxes.map(([, y]) => Math.round(y)))
    expect(xs.size).toBe(3)
    expect(ys.size).toBe(2)

    const items = page.getByRole('list', { name: 'Work items' }).getByRole('listitem')
    await expect(items.first()).toBeVisible()
    expect(await items.count()).toBeGreaterThan(5)
    await expect(page.getByRole('table', { name: 'Work item queue' })).toHaveCount(0)
    await noHorizontalScroll(page)
  })
})
