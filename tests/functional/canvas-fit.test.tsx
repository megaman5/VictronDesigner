import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SchematicCanvas } from '@/components/SchematicCanvas';

const scrollTo = vi.fn();
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  HTMLElement.prototype.scrollTo = scrollTo as any;
  scrollTo.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); delete (HTMLElement.prototype as any).scrollTo; });

const battery = (id: string, x: number, y: number) => ({ id, type: 'battery', name: id, x, y, properties: {} });
const zoom = () => Number(screen.getByTestId('text-zoom-level').textContent!.replace('%', ''));

it('brings a whole new design into view, but leaves the view alone while editing', () => {
  const wide = [battery('a', 400, 300), battery('b', 1900, 900)];
  const { rerender } = render(<SchematicCanvas components={[]} fitRequest={0} />);
  // Placing parts by hand is not a new design.
  rerender(<SchematicCanvas components={[battery('a', 3000, 300)]} fitRequest={0} />);
  expect(zoom()).toBe(100);
  expect(scrollTo).not.toHaveBeenCalled();

  rerender(<SchematicCanvas components={wide} fitRequest={1} />);
  const fitted = zoom();
  expect(fitted).toBeLessThan(100);
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 360 * fitted / 100, top: 260 * fitted / 100 });

  rerender(<SchematicCanvas components={[...wide, battery('c', 4000, 300)]} fitRequest={1} />);
  expect(zoom()).toBe(fitted);
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

it('fits a design restored on page load and does not blow up a small one', () => {
  render(<SchematicCanvas components={[battery('a', 900, 700)]} />);
  expect(zoom()).toBe(100);
  expect(scrollTo).toHaveBeenCalledWith({ left: 860, top: 660 });
});

it('zooms in round steps after Fit picks an odd number', () => {
  render(<SchematicCanvas components={[battery('a', 400, 300), battery('b', 1900, 900)]} />);
  const steps = (button: string, count: number) => Array.from({ length: count }, () => { fireEvent.click(screen.getByTestId(button)); return zoom(); });
  expect(zoom()).toBe(55);
  expect(steps('button-zoom-in', 3)).toEqual([75, 100, 125]);
  fireEvent.click(screen.getByTestId('button-fit-canvas'));
  expect(zoom()).toBe(55);
  expect(steps('button-zoom-out', 2)).toEqual([50, 25]);
  expect(screen.getByTestId('button-zoom-out')).toBeDisabled();
});
