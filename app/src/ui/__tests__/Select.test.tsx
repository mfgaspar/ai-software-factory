import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Field } from '../Field'
import { Select, SelectContent, SelectItem, SelectTrigger } from '../Select'

function EngineSelect({ onChange }: { onChange: (v: string) => void }) {
  const [value, setValue] = useState('auto')
  return (
    <Field label="Coding Agent">
      <Select
        value={value}
        onValueChange={(v) => {
          setValue(v)
          onChange(v)
        }}
      >
        <SelectTrigger />
        <SelectContent>
          <SelectItem value="auto">auto</SelectItem>
          <SelectItem value="claude">claude</SelectItem>
          <SelectItem value="copilot">copilot</SelectItem>
        </SelectContent>
      </Select>
    </Field>
  )
}

describe('Select', () => {
  it('chooses an option with the keyboard', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<EngineSelect onChange={onChange} />)
    const trigger = screen.getByRole('combobox', { name: 'Coding Agent' })
    expect(trigger).toHaveTextContent('auto')
    trigger.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith('copilot')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(trigger).toHaveTextContent('copilot')
  })
})
