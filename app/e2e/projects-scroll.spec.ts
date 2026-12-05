import { expect, test } from '@playwright/test'

test('project queue uses full width and guides an eligible row without an Action needed panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 738 })
  await page.goto('/p/billing-engine-v2')
  const queue = page.getByRole('table', { name: 'Work item queue' })
  await expect(queue).toBeVisible()
  await expect(page.getByRole('region', { name: 'Action needed' })).toHaveCount(0)
  expect((await page.getByRole('region', { name: 'Queue' }).boundingBox())!.width).toBeGreaterThan(1200)
  await expect(page.getByRole('switch', { name: /^Action needed \(\d+\)$/ })).toBeVisible()
  const guide = queue.getByRole('button', { name: /^Guide me CB-/ }).first()
  await expect(guide).toBeVisible()
  const key = (await guide.getAttribute('aria-label'))!.replace('Guide me ', '')
  await guide.click()
  await expect(page).toHaveURL(new RegExp(`/p/billing-engine-v2/items/${key}$`))
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('a pending item can be archived and unarchived from the project queue', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 738 })
  await page.goto('/p/billing-engine-v2?status=pending')
  const queue = page.getByRole('table', { name: 'Work item queue' })
  const first = queue.locator('tr[data-key]').first()
  await expect(first).toBeVisible()
  const key = await first.getAttribute('data-key')
  await first.getByRole('button', { name: `More actions for ${key}` }).click()
  await page.getByRole('menuitem', { name: 'Archive' }).click()
  await expect(queue.locator(`tr[data-key="${key}"]`)).toHaveCount(0)
  await page.getByRole('button', { name: /^Archived/ }).click()
  const archived = queue.locator(`tr[data-key="${key}"]`)
  await expect(archived.getByRole('button', { name: `Unarchive ${key}` })).toBeVisible()
  await expect(archived.getByText('Was Pending')).toBeVisible()
  await archived.getByRole('button', { name: `Unarchive ${key}` }).click()
  await expect(archived.getByRole('button', { name: `Unarchive ${key}` })).toHaveCount(0)
  await expect(archived).toBeVisible()
})

test('Projects only scrolls the card list when it overflows the desktop window', async ({ page }) => {
  let expectedProjectCount = 0
  await page.route((url) => url.pathname.endsWith('/repos'), async (route) => {
    const response = await route.fetch()
    const repos = (await response.json()) as Array<{ id: string; [key: string]: unknown }>
    const duplicates = Array.from({ length: 8 }, (_, index) => ({
      ...repos[0],
      id: `${repos[0].id}-scroll-${index}`,
    }))
    expectedProjectCount = repos.length + duplicates.length
    await route.fulfill({ response, json: [...repos, ...duplicates] })
  })
  await page.goto('/')
  if (await page.getByLabel('Server URL').count()) {
    await page.getByLabel('Server URL').fill(`http://127.0.0.1:${process.env.E2E_API_PORT ?? '8767'}`)
    await page.getByRole('button', { name: 'Connect' }).click()
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Projects' }).locator(':scope > li')).toHaveCount(expectedProjectCount)

  const scrollState = await page.evaluate(() => {
    const main = document.querySelector('#main')!
    const documentScroller = document.scrollingElement!
    return {
      mainOverflowY: getComputedStyle(main).overflowY,
      documentClientHeight: documentScroller.clientHeight,
      documentScrollHeight: documentScroller.scrollHeight,
      innerScrollers: Array.from(main.querySelectorAll('*'))
        .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
        .map((element) => ({
          tag: element.tagName,
          className: typeof element.className === 'string' ? element.className : '',
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
        })),
    }
  })
  console.log('Projects main scroll state:', scrollState)
  expect(scrollState.mainOverflowY).toBe('hidden')
  expect(scrollState.documentScrollHeight).toBeLessThanOrEqual(scrollState.documentClientHeight)
  expect(scrollState.innerScrollers).toHaveLength(1)
  expect(scrollState.innerScrollers[0].tag).toBe('UL')
  expect(scrollState.innerScrollers[0].scrollHeight).toBeGreaterThan(scrollState.innerScrollers[0].clientHeight)
})

test('project settings lets the page scroll to the bottom of the form', async ({ page }) => {
  await page.setViewportSize({ width: 1270, height: 738 })
  await page.goto('/p/billing-engine-v2/settings?tab=settings')

  const save = page.getByRole('button', { name: 'Save' })
  await expect(save).toBeVisible()
  const initialBox = await save.boundingBox()
  expect(initialBox).toBeTruthy()
  expect(initialBox!.y + initialBox!.height).toBeGreaterThan(738)

  const pageContent = page.locator('main > div').first()
  const scrollBefore = await pageContent.evaluate((element) => element.scrollTop)
  await pageContent.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const scrollAfter = await pageContent.evaluate((element) => element.scrollTop)
  expect(scrollAfter).toBeGreaterThan(scrollBefore)

  const finalBox = await save.boundingBox()
  expect(finalBox).toBeTruthy()
  expect(finalBox!.y + finalBox!.height).toBeLessThanOrEqual(738)

  await page.setViewportSize({ width: 1270, height: 1100 })
  const fitsWithoutScrolling = await pageContent.evaluate((element) => element.scrollHeight <= element.clientHeight)
  expect(fitsWithoutScrolling).toBe(true)
})

test('project setup can scroll to the launch action in a short desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1270, height: 738 })
  await page.goto('/p/billing-engine-v2/setup')

  const launch = page.getByRole('button', { name: /Launch (Project Factory|without importing)/ })
  await expect(launch).toBeVisible()
  expect((await launch.boundingBox())!.y).toBeGreaterThan(738)

  const content = page.locator('main > div').first()
  await content.evaluate((element) => { element.scrollTop = element.scrollHeight })
  expect(await content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  expect((await launch.boundingBox())!.y + (await launch.boundingBox())!.height).toBeLessThanOrEqual(738)
})

test('server settings can scroll when the desktop window is short', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 640 })
  await page.goto('/settings')

  const roles = page.getByText('Each role includes the ones below it.')
  await expect(roles).toBeVisible()
  const content = page.locator('main > div').first()
  await content.evaluate((element) => { element.scrollTop = element.scrollHeight })
  expect(await content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  expect((await roles.boundingBox())!.y + (await roles.boundingBox())!.height).toBeLessThanOrEqual(640)
})

test('Foundation stacked workspace keeps the design summary reachable', async ({ page }) => {
  for (const { width, height } of [{ width: 1270, height: 738 }, { width: 1280, height: 640 }]) {
    await page.setViewportSize({ width, height })
    await page.goto('/p/billing-engine-v2/foundation')
    const summary = page.getByRole('heading', { name: 'Design summary' })
    await expect(summary).toBeVisible()
    await page.locator('main > div').first().evaluate((element) => { element.scrollTop = element.scrollHeight })
    expect((await summary.boundingBox())!.y).toBeGreaterThanOrEqual(0)
    expect((await summary.boundingBox())!.y + (await summary.boundingBox())!.height).toBeLessThanOrEqual(height)
  }
})

test('mobile overview, server settings and Foundation do not widen the page', async ({ page }) => {
  for (const viewportWidth of [390, 320]) {
    await page.setViewportSize({ width: viewportWidth, height: 740 })
    for (const route of ['/', '/settings', '/p/billing-engine-v2/foundation']) {
      await page.goto(route)
      await expect(page.locator('main h1')).toBeVisible()
      if (route === '/') await expect(page.getByRole('table', { name: 'Features and bugs created over time' })).toBeAttached()
      if (route === '/settings') await expect(page.getByText('off — every request acts as local')).toBeVisible()
      if (route.includes('foundation')) await expect(page.getByRole('region', { name: 'Project documents' })).toBeVisible()
      const width = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(width, `${route} at ${viewportWidth}px`).toBeLessThanOrEqual(viewportWidth)
    }
  }
})

test('editing a pending work item can reach Save changes in a short desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 })
  await page.goto('/p/billing-engine-v2?status=pending')
  const key = await page.getByRole('table', { name: 'Work item queue' }).locator('tr[data-key]').first().getAttribute('data-key')
  expect(key).toBeTruthy()
  await page.goto(`/p/billing-engine-v2/items/${key}/edit`)

  const save = page.getByRole('button', { name: 'Save changes' })
  await expect(save).toBeVisible()
  const content = page.locator('main > div').first()
  await content.evaluate((element) => { element.scrollTop = element.scrollHeight })
  expect(await content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  expect((await save.boundingBox())!.y + (await save.boundingBox())!.height).toBeLessThanOrEqual(640)
})
