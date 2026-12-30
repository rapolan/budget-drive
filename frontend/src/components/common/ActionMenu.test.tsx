import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ActionMenu } from './ActionMenu';

afterEach(cleanup);

function renderMenu() {
  const onEdit = vi.fn();
  render(<ActionMenu label="More actions for Pat" items={[{ key: 'edit', label: 'Edit', onSelect: onEdit }]} />);
  const trigger = screen.getByRole('button', { name: 'More actions for Pat' });
  return { trigger, onEdit };
}

const rect = (top: number) =>
  ({ left: 300, right: 340, top, bottom: top + 40, width: 40, height: 40, x: 300, y: top, toJSON: () => ({}) }) as DOMRect;

// Found in the local-env click-through: a smooth/momentum scroll still
// settling when the menu opened closed it again at once (it used to close
// on ANY scroll). It now follows its trigger and closes only once the
// trigger has left the screen.
describe('ActionMenu - scrolling', () => {
  it('stays open, re-anchored, while its trigger is still on screen', () => {
    const { trigger } = renderMenu();
    trigger.getBoundingClientRect = () => rect(200);
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu');
    const before = menu.style.top;
    trigger.getBoundingClientRect = () => rect(150);
    fireEvent.scroll(window);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('menu').style.top).not.toBe(before);
  });

  it('closes once the trigger has scrolled off screen', () => {
    const { trigger } = renderMenu();
    trigger.getBoundingClientRect = () => rect(200);
    fireEvent.click(trigger);
    trigger.getBoundingClientRect = () => rect(-100);
    fireEvent.scroll(window);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('an outside tap closes it; choosing an item runs it and closes', () => {
    const { trigger, onEdit } = renderMenu();
    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('renders nothing when the role has no actions', () => {
    const { container } = render(<ActionMenu label="More actions for Nobody" items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ActionMenu with a word for its trigger, and links', () => {
  it('a link goes to its href and closes the menu; it has a second line', () => {
    render(<ActionMenu label="Call, Mia or Rosa" items={[{ key: 'a', label: 'Mia', detail: 'Student', href: '#tel' }, { key: 'b', label: 'Rosa', href: 'https://example.com' }]}>Call</ActionMenu>);
    const trigger = screen.getByRole('button', { name: 'Call, Mia or Rosa' });
    expect(trigger).toHaveTextContent('Call');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const [mia, rosa] = screen.getAllByRole('menuitem');
    expect(mia).toHaveFocus();
    expect([mia.getAttribute('href'), mia.getAttribute('target'), rosa.getAttribute('target')]).toEqual(['#tel', null, '_blank']);
    expect(mia).toHaveTextContent('MiaStudent');
    fireEvent.click(mia);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
