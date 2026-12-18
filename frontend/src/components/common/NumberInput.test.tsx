import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { NumberInput, type NumberInputProps } from './NumberInput';

// fix/number-input-display (docs/TESTING.md section 2.120)

afterEach(cleanup);

let setFromOutside: (n: number) => void = () => {};
const seen: number[] = [];

function Harness({ initial, ...props }: { initial: number } & Partial<NumberInputProps>) {
  const [value, setValue] = useState(initial);
  setFromOutside = setValue;
  return (
    <>
      <NumberInput
        aria-label="amount"
        value={value}
        onValueChange={(n) => {
          seen.push(n);
          setValue(n);
        }}
        {...props}
      />
      <output aria-label="saved">{String(value)}</output>
    </>
  );
}

const box = () => screen.getByLabelText('amount') as HTMLInputElement;
const saved = () => screen.getByLabelText('saved').textContent;

describe('NumberInput', () => {
  it('starts with the value, written by format', () => {
    render(<Harness initial={0} format={(n) => (n === 0 ? '' : String(n))} />);
    expect(box().value).toBe('');
    cleanup();
    render(<Harness initial={150} />);
    expect(box().value).toBe('150');
  });

  it.each(['99', '12.5', '12.50', '0.50', '7'])('clear, type %j: shows exactly that', async (typed) => {
    const user = userEvent.setup();
    render(<Harness initial={150} parse={(t) => parseFloat(t) || 150} />);
    await user.clear(box());
    expect(box().value).toBe('');
    await user.type(box(), typed);
    expect(box().value).toBe(typed);
    expect(saved()).toBe(String(parseFloat(typed)));
    await user.tab();
    expect(box().value).toBe(typed); // leaving keeps what was typed
  });

  it('reports each keystroke through parse (fallback while empty)', async () => {
    const user = userEvent.setup();
    seen.length = 0;
    render(<Harness initial={6} parse={(t) => parseFloat(t) || 6} />);
    await user.clear(box());
    await user.type(box(), '99');
    expect(seen).toEqual([6, 9, 99]);
  });

  it('an empty box shows the saved fallback once you leave it', async () => {
    const user = userEvent.setup();
    render(<Harness initial={6} parse={(t) => parseFloat(t) || 6} />);
    await user.clear(box());
    expect(box().value).toBe('');
    await user.tab();
    expect(box().value).toBe('6');
    expect(saved()).toBe('6');
  });

  it('an empty box stays empty on leaving when format(0) is empty', async () => {
    const user = userEvent.setup();
    render(<Harness initial={25} format={(n) => (n === 0 ? '' : String(n))} />);
    await user.clear(box());
    await user.tab();
    expect(box().value).toBe('');
    expect(saved()).toBe('0');
  });

  it('a number past a limit shows the limited value once you leave it', async () => {
    const user = userEvent.setup();
    render(<Harness initial={5} parse={(t) => Math.max(1, Math.min(100, Number(t) || 1))} />);
    await user.clear(box());
    await user.type(box(), '150');
    expect(box().value).toBe('150');
    expect(saved()).toBe('100');
    await user.tab();
    expect(box().value).toBe('100');
  });

  it('an undefined value shows an empty box and is left alone on leaving', async () => {
    const user = userEvent.setup();
    render(<NumberInput aria-label="amount" value={undefined} onValueChange={() => {}} />);
    expect(box().value).toBe('');
    await user.click(box());
    await user.tab();
    expect(box().value).toBe('');
  });

  it('a value set from outside replaces the text', () => {
    render(<Harness initial={150} />);
    act(() => setFromOutside(75));
    expect(box().value).toBe('75');
  });

  it('passes other props through and still calls onBlur', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<Harness initial={1} id="x" min={0} step="0.01" placeholder="0.00" onBlur={onBlur} />);
    expect(box()).toHaveAttribute('id', 'x');
    expect(box()).toHaveAttribute('type', 'number');
    expect(box()).toHaveAttribute('step', '0.01');
    await user.click(box());
    await user.tab();
    expect(onBlur).toHaveBeenCalledTimes(1);
  });
});
