import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../Tabs'

describe('Tabs', () => {
  it('moves between tabs with arrow keys', async () => {
    const user = userEvent.setup()
    render(
      <Tabs defaultValue="create">
        <TabsList aria-label="Mode">
          <TabsTrigger value="create">Create</TabsTrigger>
          <TabsTrigger value="import">Import</TabsTrigger>
        </TabsList>
        <TabsContent value="create">Create form</TabsContent>
        <TabsContent value="import">Import board</TabsContent>
      </Tabs>,
    )
    const create = screen.getByRole('tab', { name: 'Create' })
    expect(create).toHaveAttribute('aria-selected', 'true')
    await user.click(create)
    await user.keyboard('{ArrowRight}')
    const importTab = screen.getByRole('tab', { name: 'Import' })
    expect(importTab).toHaveFocus()
    expect(importTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Import board')
    await user.keyboard('{ArrowRight}')
    expect(create).toHaveFocus()
  })
})
