import { render, screen } from '@testing-library/react'
import { Field } from '../Field'
import { Input, Textarea } from '../Input'
import { Select, SelectContent, SelectItem, SelectTrigger } from '../Select'

describe('Field', () => {
  it('labels the control and links the hint', () => {
    render(
      <Field label="Title" hint="Short and imperative.">
        <Input />
      </Field>,
    )
    const input = screen.getByLabelText('Title')
    expect(input).toHaveAccessibleDescription('Short and imperative.')
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('marks the control invalid and describes it with the error', () => {
    render(
      <Field label="URL" hint="A git URL." error="Not a git URL.">
        <Textarea />
      </Field>,
    )
    const control = screen.getByLabelText('URL')
    expect(control).toHaveAttribute('aria-invalid', 'true')
    expect(control).toHaveAccessibleDescription('A git URL. Not a git URL.')
    expect(screen.getByRole('alert')).toHaveTextContent('Not a git URL.')
  })

  it('marks required controls', () => {
    render(
      <Field label="Name" required>
        <Input />
      </Field>,
    )
    expect(screen.getByLabelText(/Name/)).toHaveAttribute('aria-required', 'true')
  })

  it('wires a Select trigger too', () => {
    render(
      <Field label="Priority" error="Pick one.">
        <Select>
          <SelectTrigger placeholder="Choose…" />
          <SelectContent>
            <SelectItem value="P0">P0 — Critical</SelectItem>
          </SelectContent>
        </Select>
      </Field>,
    )
    const trigger = screen.getByRole('combobox', { name: 'Priority' })
    expect(trigger).toHaveAttribute('aria-invalid', 'true')
    expect(trigger).toHaveAccessibleDescription('Pick one.')
  })
})
