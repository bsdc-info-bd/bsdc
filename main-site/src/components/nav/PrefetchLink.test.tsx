import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PrefetchLink, PrefetchNavLink } from './PrefetchLink';

const mocks = vi.hoisted(() => ({ prefetchRoute: vi.fn(() => true) }));

vi.mock('@/lib/perf/route-prefetch', () => ({
  prefetchRoute: mocks.prefetchRoute,
}));

describe('PrefetchLink intent warming', () => {
  it('warms the destination on hover, focus and touch-start', () => {
    render(
      <MemoryRouter>
        <PrefetchLink to="/jobs">Jobs</PrefetchLink>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Jobs' });
    fireEvent.mouseEnter(link);
    fireEvent.focus(link);
    fireEvent.touchStart(link);
    expect(mocks.prefetchRoute).toHaveBeenCalledTimes(3);
    expect(mocks.prefetchRoute).toHaveBeenCalledWith('/jobs');
  });

  it('still runs the caller’s own handlers', () => {
    const onMouseEnter = vi.fn();
    render(
      <MemoryRouter>
        <PrefetchLink to="/learn" onMouseEnter={onMouseEnter}>
          Learn
        </PrefetchLink>
      </MemoryRouter>,
    );
    fireEvent.mouseEnter(screen.getByRole('link', { name: 'Learn' }));
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
  });

  it('warms NavLink destinations and keeps the href intact', () => {
    render(
      <MemoryRouter>
        <PrefetchNavLink to="/events" end>
          Events
        </PrefetchNavLink>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Events' });
    expect(link.getAttribute('href')).toBe('/events');
    fireEvent.mouseEnter(link);
    expect(mocks.prefetchRoute).toHaveBeenCalledWith('/events');
  });
});
