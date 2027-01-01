import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Button } from './Button';

// docs/ARCHITECTURE.md section 99.
afterEach(cleanup);
const classes = () => screen.getByRole('button').className.split(/\s+/);

describe('Button', () => {
  it('the main button uses the action pair, never the school color', () => {
    render(<Button>Save</Button>);
    expect(classes()).toEqual(expect.arrayContaining(['bg-action', 'text-on-action']));
    expect(classes()).not.toContain('bg-primary');
  });

  it.each(['primary', 'secondary', 'soft', 'ghost', 'destructive'] as const)('%s is a pill with a visible focus ring', (variant) => {
    render(<Button variant={variant}>Save</Button>);
    expect(classes()).toEqual(
      expect.arrayContaining(['rounded-full', 'focus-visible:ring-2', 'focus-visible:ring-offset-2', 'focus-visible:ring-offset-surface'])
    );
  });

  it('both sizes are 44px tall on every screen, with text of 15px', () => {
    const { rerender } = render(<Button>Save</Button>);
    expect(classes()).toEqual(expect.arrayContaining(['min-h-[44px]', 'text-[15px]']));
    rerender(<Button size="sm">Save</Button>);
    expect(classes()).toEqual(expect.arrayContaining(['min-h-[44px]', 'text-[15px]']));
    expect(classes().join(' ')).not.toMatch(/(sm|md|lg):min-h/);
  });

  it('is type="button" unless told otherwise, and loading disables it', () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Save</Button>);
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button');
    rerender(<Button type="submit" loading onClick={onClick}>Save</Button>);
    expect(screen.getByRole('button')).toHaveAttribute('type', 'submit');
    expect(screen.getByRole('button')).toBeDisabled();
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });
});
