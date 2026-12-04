import { expect, test } from '@playwright/test'

test('For you action buttons clear the scroll gutter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/p/billing-engine-v2')
  const region = page.getByRole('region', { name: 'For you' })
  await expect(region).toBeVisible()
  await expect(region.getByTestId('advisory-row').first()).toBeVisible()
  const geometry = await region.evaluate((el) => {
    let node: HTMLElement | null = el as HTMLElement
    while (node && !['auto', 'scroll'].includes(getComputedStyle(node).overflowY)) node = node.parentElement
    if (!node) return null
    node.scrollTop = node.scrollHeight
    const buttons = Array.from(el.querySelectorAll('button')).map((button) => button.getBoundingClientRect().right)
    return {
      scrollable: node.scrollHeight > node.clientHeight,
      scrolled: node.scrollTop > 0,
      safeRight: node.getBoundingClientRect().right - 8,
      buttons,
    }
  })
  expect(geometry).not.toBeNull()
  expect(geometry!.scrollable).toBe(true)
  expect(geometry!.scrolled).toBe(true)
  expect(geometry!.buttons.every((right) => right <= geometry!.safeRight), JSON.stringify(geometry)).toBe(true)
})
