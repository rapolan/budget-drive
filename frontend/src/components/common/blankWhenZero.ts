/**
 * NumberInput `format` for a box that shows 0 as empty: a money amount
 * still to be entered (docs/ARCHITECTURE.md §86).
 */
export const blankWhenZero = (value: number) => (value === 0 ? '' : String(value));
