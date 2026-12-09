import { MoonIcon, SunIcon } from '@radix-ui/react-icons'
import { useTheme } from '@/app/ThemeProvider'
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/ui'

/** Shared Light/Dark appearance controls for desktop and mobile menus. */
export function ThemeMenuItems() {
  const { theme, setTheme } = useTheme()
  const selectTheme = (value: string) => {
    if (value === 'light' || value === 'dark') setTheme(value)
  }

  return (
    <>
      <DropdownMenuLabel>Appearance</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={theme} onValueChange={selectTheme}>
        <DropdownMenuRadioItem value="light">
          <SunIcon aria-hidden /> Light
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="dark">
          <MoonIcon aria-hidden /> Dark
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  )
}
