import { expect, test } from '@playwright/test'

const REPO = 'billing-engine-v2'

test('Execution parameters align with the Workflow dropdown and stay stacked below it on narrower screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/p/${REPO}/new`)

  const workflow = page.getByRole('combobox', { name: 'Workflow' })
  const panel = page.getByRole('heading', { name: 'Execution parameters' }).locator('xpath=../..')
  await expect(workflow).toBeVisible()
  await expect(panel).toBeVisible()

  const workflowBox = await workflow.boundingBox()
  const panelBox = await panel.boundingBox()
  const titleBox = await page.getByRole('textbox', { name: 'Title' }).boundingBox()
  expect(workflowBox).not.toBeNull()
  expect(panelBox).not.toBeNull()
  expect(titleBox).not.toBeNull()
  if (!workflowBox || !panelBox || !titleBox) throw new Error('Work-item layout elements have no bounds')
  expect(Math.abs(panelBox.y - workflowBox.y)).toBeLessThanOrEqual(1)
  expect(titleBox.y - workflowBox.y - workflowBox.height).toBeLessThan(160)

  await page.setViewportSize({ width: 900, height: 900 })
  const specification = page.getByRole('textbox', { name: /Specification \/ Acceptance Criteria/ })
  const narrowPanelBox = await panel.boundingBox()
  const specificationBox = await specification.boundingBox()
  expect(narrowPanelBox).not.toBeNull()
  expect(specificationBox).not.toBeNull()
  if (!narrowPanelBox || !specificationBox) throw new Error('Narrow form elements have no layout bounds')
  expect(narrowPanelBox.y).toBeGreaterThan(specificationBox.y + specificationBox.height)
})
