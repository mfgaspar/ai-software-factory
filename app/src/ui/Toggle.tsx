import * as TogglePrimitive from '@radix-ui/react-toggle'

/**
 * A two-state button on Radix Toggle (`aria-pressed`, `data-state="on|off"`). Unstyled: pass
 * `asChild` to give the behaviour to a Button or a card of your own.
 *
 *   <Toggle asChild pressed={frozen} onPressedChange={setFrozen}>
 *     <Button size="sm" variant="secondary">Pause stream</Button>
 *   </Toggle>
 */
export const Toggle = TogglePrimitive.Root
