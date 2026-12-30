import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ignoreSecondTap } from './secondTap';

const button = document.createElement('button');
const pressed = vi.fn();
const press = (at: number, detail = 1) => button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: at, clientY: at, detail }));

beforeEach(() => {
  vi.useFakeTimers();
  pressed.mockClear();
  button.onclick = pressed;
  document.body.append(button);
});
afterEach(() => {
  // What is left of this test goes with its next press.
  vi.advanceTimersByTime(500);
  press(900);
  vi.useRealTimers();
});

it('a second tap on the same spot does nothing for 400ms; another spot and the keyboard work', () => {
  ignoreSecondTap(new MouseEvent('click', { clientX: 50, clientY: 50, detail: 1 }));
  press(52);
  press(300, 2);
  expect(pressed).toHaveBeenCalledTimes(0);
  press(300);
  press(0, 0);
  expect(pressed).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(399);
  press(50);
  expect(pressed).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  press(50);
  expect(pressed).toHaveBeenCalledTimes(3);
});

it('leaves no timer behind that runs when the page or a test is gone, and its listener goes with the next press', () => {
  const off = vi.spyOn(window, 'removeEventListener');
  ignoreSecondTap(new MouseEvent('click', { clientX: 50, clientY: 50, detail: 1 }));
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(400);
  press(50);
  expect(off).toHaveBeenCalledTimes(1);
  press(50);
  expect(off).toHaveBeenCalledTimes(1);
  expect(pressed).toHaveBeenCalledTimes(2);
});
