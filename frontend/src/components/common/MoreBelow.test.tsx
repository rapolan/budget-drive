import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MoreBelow, useMoreBelow } from './MoreBelow';

// The sign that a card goes on below its edge (docs/ARCHITECTURE.md §131).
let high = 300;
beforeEach(() => {
  high = 300;
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => high);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const Card = ({ rows = 3 }: { rows?: number }) => {
  const box = useRef<HTMLUListElement>(null);
  const more = useMoreBelow(box);
  return (
    <div>
      <ul ref={box}>{Array.from({ length: rows }, (_, i) => <li key={i}>row</li>)}</ul>
      {more && <MoreBelow />}
    </div>
  );
};
const sign = () => screen.queryByTestId('more-below');

describe('MoreBelow', () => {
  it('is there while there is more, and goes at the end', () => {
    render(<Card />);
    expect(sign()).toBeInTheDocument();
    const list = screen.getByRole('list');
    list.scrollTop = 200;
    fireEvent.scroll(list);
    expect(sign()).toBeNull();
    list.scrollTop = 150;
    fireEvent.scroll(list);
    expect(sign()).toBeInTheDocument();
  });

  it('is not there when everything fits', () => {
    high = 100;
    render(<Card />);
    expect(sign()).toBeNull();
  });

  it('comes when a row is added', async () => {
    high = 100;
    const { rerender } = render(<Card />);
    high = 300;
    rerender(<Card rows={9} />);
    expect(await screen.findByTestId('more-below')).toBeInTheDocument();
  });

  it('says nothing to a screen reader and takes no presses', () => {
    render(<Card />);
    expect(sign()).toHaveAttribute('aria-hidden', 'true');
    expect(sign()).toHaveClass('pointer-events-none');
  });
});
