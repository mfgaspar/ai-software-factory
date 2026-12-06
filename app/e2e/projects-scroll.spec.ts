import { expect, test, type Page } from '@playwright/test'

async function installFoundationLayoutTestServer(page: Page) {
  const apiUrl = `http://127.0.0.1:${process.env.E2E_API_PORT ?? '8767'}`
  await page.addInitScript((url) => {
    const server = {
      id: 'foundation-layout-test',
      url,
      name: 'Layout test server',
      version: 'test',
      auth: { enabled: false, issuer: null, client_id: null },
    }
    localStorage.setItem('compose.servers', JSON.stringify([server]))
    localStorage.setItem('compose.activeServer', server.id)
  }, apiUrl)
}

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

test('Foundation desktop workspace has no outer or nested scrollbars', async ({ page }) => {
  await installFoundationLayoutTestServer(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/p/billing-engine-v2/foundation')
  await expect(page.getByRole('heading', { level: 1, name: 'Brainstorm' })).toBeVisible()

  const layout = await page.evaluate(() => {
    const pageContent = document.querySelector('main > div')!
    const activeTab = pageContent.querySelector('[role="tabpanel"][data-state="active"]')!
    const workspace = activeTab.querySelector('.grid')!
    const panes = ['Brainstorm', 'Fidelity documents'].map((name) =>
      pageContent.querySelector(`[aria-label="${name}"]`)!,
    )
    const scrollers = (root: Element) =>
      [root, ...Array.from(root.querySelectorAll('*'))].filter((element) => {
        const overflowY = getComputedStyle(element).overflowY
        return ['auto', 'scroll'].includes(overflowY) && element.scrollHeight > element.clientHeight + 1
      })
    const nestedScrollers = panes.flatMap((pane) => {
      const elements = scrollers(pane)
      return elements.flatMap((outer) =>
        elements
          .filter((inner) => outer !== inner && outer.contains(inner))
          .map(() => pane.getAttribute('aria-label')),
      )
    })
    const chatViewport = panes[0].querySelector('[data-radix-scroll-area-viewport]')
    return {
      pageClientHeight: pageContent.clientHeight,
      pageScrollHeight: pageContent.scrollHeight,
      workspace: workspace.getBoundingClientRect().toJSON(),
      page: pageContent.getBoundingClientRect().toJSON(),
      paneBounds: panes.map((pane) => pane.getBoundingClientRect().toJSON()),
      chatViewportHeight: chatViewport?.getBoundingClientRect().height ?? 0,
      nestedScrollers,
    }
  })

  expect(layout.pageScrollHeight).toBeLessThanOrEqual(layout.pageClientHeight + 1)
  expect(layout.workspace.bottom).toBeLessThanOrEqual(layout.page.bottom + 1)
  expect(layout.paneBounds.every((pane) =>
    pane.top >= layout.workspace.top - 1 && pane.bottom <= layout.workspace.bottom + 1,
  )).toBe(true)
  expect(layout.chatViewportHeight).toBeGreaterThan(0)
  expect(layout.nestedScrollers).toEqual([])
})

test('Foundation short desktop workspace allows page flow and keeps controls reachable', async ({ page }) => {
  await installFoundationLayoutTestServer(page)
  await page.setViewportSize({ width: 1280, height: 640 })
  await page.goto('/p/billing-engine-v2/foundation')
  await expect(page.getByRole('heading', { level: 1, name: 'Brainstorm' })).toBeVisible()

  const pageContent = page.locator('main > div').first()
  const chatViewport = page.locator('[aria-label="Brainstorm"] [data-radix-scroll-area-viewport]')
  await expect(chatViewport).toBeVisible()
  expect((await chatViewport.boundingBox())!.height).toBeGreaterThan(0)

  const actions = page.getByRole('button', { name: 'Fidelity Foundation actions' })
  await pageContent.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect(actions).toBeInViewport()
  await actions.click()
  await expect(page.getByRole('button', { name: 'Validate', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Merge', exact: true })).toBeVisible()
})

test('Brainstorm attachment controls align with the primary action on desktop', async ({ page }) => {
  await installFoundationLayoutTestServer(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/p/billing-engine-v2/foundation')

  const addFiles = page.getByRole('button', { name: 'Add files' })
  const start = page.getByRole('button', { name: 'Start Brainstorming' })
  await expect(addFiles).toBeVisible()
  await expect(start).toBeVisible()
  const attachmentBounds = await addFiles.boundingBox()
  const actionBounds = await start.boundingBox()
  expect(attachmentBounds).toBeTruthy()
  expect(actionBounds).toBeTruthy()
  expect(Math.abs(attachmentBounds!.y - actionBounds!.y)).toBeLessThanOrEqual(8)

  await page.setViewportSize({ width: 390, height: 740 })
  await expect(addFiles).toBeVisible()
  await expect(start).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('Foundation Documents rail resizes by pointer and keyboard and restores per project', async ({ page }) => {
  await installFoundationLayoutTestServer(page)
  await page.addInitScript(() => {
    localStorage.setItem('compose.foundation.documents-width.other-project', '380')
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/p/billing-engine-v2/foundation')

  const separator = page.getByRole('separator', { name: 'Resize Documents panel' })
  await expect(separator).toHaveAttribute('aria-valuenow', '260')
  await separator.focus()
  await page.keyboard.press('ArrowRight')
  await expect(separator).toHaveAttribute('aria-valuenow', '276')
  await page.keyboard.press('ArrowLeft')
  await expect(separator).toHaveAttribute('aria-valuenow', '260')

  let bounds = await separator.boundingBox()
  expect(bounds).toBeTruthy()
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds!.x - 500, bounds!.y + bounds!.height / 2)
  await page.mouse.up()
  await expect(separator).toHaveAttribute('aria-valuenow', '420')

  bounds = await separator.boundingBox()
  expect(bounds).toBeTruthy()
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds!.x + 500, bounds!.y + bounds!.height / 2)
  await page.mouse.up()
  await expect(separator).toHaveAttribute('aria-valuenow', '220')
  await page.keyboard.press('ArrowRight')
  await expect(separator).toHaveAttribute('aria-valuenow', '236')

  await page.reload()
  await expect(page.getByRole('separator', { name: 'Resize Documents panel' })).toHaveAttribute('aria-valuenow', '236')
  expect(await page.evaluate(() => localStorage.getItem('compose.foundation.documents-width.other-project'))).toBe('380')
})

test('Foundation Documents rail clamps saved widths and ignores malformed values', async ({ page }) => {
  await installFoundationLayoutTestServer(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/p/billing-engine-v2/foundation')

  await page.evaluate(() => localStorage.setItem('compose.foundation.documents-width.billing-engine-v2', 'not-a-width'))
  await page.reload()
  await expect(page.getByRole('separator', { name: 'Resize Documents panel' })).toHaveAttribute('aria-valuenow', '260')

  await page.evaluate(() => localStorage.setItem('compose.foundation.documents-width.billing-engine-v2', '999'))
  await page.reload()
  await expect(page.getByRole('separator', { name: 'Resize Documents panel' })).toHaveAttribute('aria-valuenow', '420')

  await page.evaluate(() => localStorage.setItem('compose.foundation.documents-width.billing-engine-v2', '-1'))
  await page.reload()
  await expect(page.getByRole('separator', { name: 'Resize Documents panel' })).toHaveAttribute('aria-valuenow', '220')
})

test('mobile overview, server settings and Foundation do not widen the page', async ({ page }) => {
  for (const viewportWidth of [390, 320]) {
    await page.setViewportSize({ width: viewportWidth, height: 740 })
    for (const route of ['/', '/settings', '/p/billing-engine-v2/foundation']) {
      await page.goto(route)
      await expect(page.locator('main h1')).toBeVisible()
      if (route === '/') await expect(page.getByRole('table', { name: 'Features and bugs created over time' })).toBeAttached()
      if (route === '/settings') await expect(page.getByText('off — every request acts as local')).toBeVisible()
      if (route.includes('foundation')) await expect(page.getByRole('region', { name: 'Fidelity documents' })).toBeVisible()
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
