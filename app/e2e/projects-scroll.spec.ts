import { expect, test } from '@playwright/test'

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
