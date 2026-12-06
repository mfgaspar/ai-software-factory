import { expect, test } from '@playwright/test'

for (const width of [1024, 1440]) {
  test(`Documentation navigation resize divider is visible without scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 })
    await page.goto('/documentation')

    const divider = page.getByRole('separator', { name: 'Resize documentation navigation' }).locator(':scope > span')
    await expect(divider).toBeVisible()
    await expect(divider).toHaveClass(/h-full/)
    await expect(divider).toHaveClass(/w-px/)

    const bounds = await divider.boundingBox()
    expect(bounds).not.toBeNull()
    if (!bounds) throw new Error('Documentation navigation resize grip has no layout bounds')
    expect(bounds.y).toBeGreaterThanOrEqual(0)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(768)
  })
}

test('Documentation navigation and article panels scroll their full content', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 })
  await page.goto('/documentation?section=work-items')

  const panels = [
    page.getByRole('navigation', { name: 'Documentation topics' }),
    page.locator('article[aria-labelledby="documentation-article-title"]'),
  ]

  for (const panel of panels) {
    const dimensions = await panel.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflowY: getComputedStyle(element).overflowY,
    }))
    expect(dimensions.overflowY).toBe('auto')
    expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight)

    await panel.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    const scrollTop = await panel.evaluate((element) => element.scrollTop)
    expect(scrollTop).toBeGreaterThan(0)
    expect(scrollTop).toBeGreaterThanOrEqual(dimensions.scrollHeight - dimensions.clientHeight - 1)
  }
})
