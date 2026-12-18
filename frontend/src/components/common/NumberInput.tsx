import React, { useEffect, useState } from 'react';

/**
 * A number box that shows exactly what was typed (docs/ARCHITECTURE.md §86).
 *
 * A plain `<input type="number" value={n}>` bound to a number cannot show an
 * empty box: clearing it parses to a fallback (0, 6, 150...), React writes
 * that back, and typing 99 then shows "099" or "699". This keeps the typed
 * text itself, the same fix as the booking cost box (#104), and reports the
 * parsed number on every keystroke.
 *
 * - `parse` is the box's own rule for turning text into the saved number
 *   (fallbacks and limits included), so what is saved does not change.
 * - A value set from outside (data loading, a quick-pick button, a reset)
 *   replaces the text unless the text already reads as that value.
 * - On leaving the box, text that does not read exactly as the saved value
 *   (empty, or past a limit) is replaced by `format(value)`, so the box ends
 *   up showing what will be saved. A box whose `format(0)` is '' stays
 *   empty, and that form's own check (e.g. "amount required") still applies.
 * - An undefined value (nothing loaded yet) shows an empty box.
 */
export interface NumberInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: number | undefined;
  onValueChange: (value: number) => void;
  /** Text to number. Default: parseFloat, 0 when empty. */
  parse?: (text: string) => number;
  /** Number to text, for values set from outside. Default: String. */
  format?: (value: number) => string;
}

const defaultParse = (text: string) => parseFloat(text) || 0;

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  { value, onValueChange, parse = defaultParse, format = String, onBlur, ...inputProps },
  ref
) {
  const show = (n: number | undefined) => (n === undefined ? '' : format(n));
  const [text, setText] = useState(() => show(value));

  useEffect(() => {
    setText((current) => (parse(current) === value ? current : show(value)));
    // Only a new value from outside should rewrite the text; parse and
    // format are usually inline arrows, new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      {...inputProps}
      ref={ref}
      type="number"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onValueChange(parse(e.target.value));
      }}
      onBlur={(e) => {
        if (value !== undefined && (text.trim() === '' || Number(text) !== value)) setText(show(value));
        onBlur?.(e);
      }}
    />
  );
});
