import { expect, test } from '@playwright/test'

test('Workflow Save and actions buttons have the same height', async ({ page }) => {
  await page.goto('/workflows')
  const save = page.getByRole('button', { name: /Save as new workflow|Save & Publish/ })
  const actions = page.getByRole('button', { name: 'Workflow actions' })
  await expect(save).toBeVisible()
  await expect(actions).toBeEnabled()

  const saveBox = await save.boundingBox()
  const actionsBox = await actions.boundingBox()
  expect(saveBox).not.toBeNull()
  expect(actionsBox).not.toBeNull()
  expect(saveBox?.height).toBe(44)
  expect(actionsBox?.height).toBe(saveBox?.height)
})
