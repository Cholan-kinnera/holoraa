// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HoloraaApp } from './HoloraaApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // Mock window.scrollTo
  window.scrollTo = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root.render(<HoloraaApp />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('HoloraaApp Component', () => {
  it('renders the hero headline and the sign-up call to action', () => {
    expect(container.querySelector('h1')?.textContent).toBe('Your people, one quiet place.');
    const ctas = Array.from(container.querySelectorAll('a')).filter((el) => el.textContent === 'Get started');
    expect(ctas.length).toBeGreaterThan(0);
    for (const cta of ctas) {
      expect(cta.getAttribute('href')).toBe('/sign-in');
    }
  });

  it('never renders the old mock workspace and labels the example people', () => {
    expect(container.querySelector('[title*="Search People & Thoughts"]')).toBeNull();
    expect(container.textContent).not.toContain('People in your orbit');
    expect(container.textContent).not.toMatch(/knocked|followers|Late Night Lounge/);
    expect(container.textContent).toContain('Example chats. Stock photos, invented names.');
  });

  it('has the sections the navigation links to', () => {
    expect(container.querySelector('#demo')).not.toBeNull();
    expect(container.querySelector('#journey')).not.toBeNull();
    expect(container.querySelector('#features')).not.toBeNull();
  });
});
