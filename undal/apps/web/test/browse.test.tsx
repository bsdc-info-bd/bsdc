// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';

const id = '12345678-1234-1234-1234-123456789abc';
const category = { id, parentId: null, slug: 'biryani', nameBn: 'বিরিয়ানি', nameEn: 'Biryani', sort: 1, itemCount: 1 };
const card = { id, name: 'Sylhet Kitchen', type: 'restaurant', logoUrl: '', coverUrl: '', rating: 4.5, ratingCount: 8, distanceKm: 1, prepMinutes: 25, deliveryFeePoisha: 0, minOrderPoisha: 0, isOpenNow: true, opensInMinutes: 0, rankScore: 50 };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('customer browsing', () => {
  it('loads real response data and changes the server filter on category selection', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).includes('categories') ? json({ data: [category] }) : json({ data: [card], total: 1 }));
    vi.stubGlobal('fetch', fetcher);
    render(<App path="/en/" />);
    expect(await screen.findByText('Sylhet Kitchen')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Biryani' }));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes('categoryId=biryani'))).toBe(true));
    expect(screen.getByRole('link', { name: /Sylhet Kitchen/ }).getAttribute('href')).toBe(`/en/store/${id}/`);
  });
  it('offers a real retry after an unavailable response', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('categories')) return json({ data: [] });
      calls++;
      if (calls === 1) throw new Error('offline');
      return json({ data: [card], total: 1 });
    }));
    render(<App path="/en/" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Sylhet Kitchen')).toBeTruthy();
    expect(calls).toBe(2);
  });
  it('uses the API-provided total to navigate between pages', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).includes('categories') ? json({ data: [] }) : json({ data: [card], total: 13 }));
    vi.stubGlobal('fetch', fetcher);
    render(<App path="/en/" />);
    await screen.findByText('Sylhet Kitchen');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes('offset=12'))).toBe(true));
  });
  it('renders a validated real menu response and makes no claim that checkout works', async () => {
    const day = { open: true, from: '09:00', to: '21:00' };
    const schedule = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, day]));
    vi.stubGlobal('fetch', vi.fn(async () => json({
      store: { ...card, description: 'Family kitchen', phone: '', address: '', coordinate: { lat: 24, lng: 91 }, schedule, categoryIds: [], onDemandOnly: false, prepBaseMinutes: 20 },
      sections: [{ category: null, items: [{ id, storeId: id, name: 'Rice bowl', description: 'Freshly made', pricePoisha: 1050, imageUrl: '', available: false, categoryIds: [], updatedAt: '2026-12-01T00:00:00Z' }] }], unavailableCount: 1,
    })));
    render(<App path={`/en/store/${id}/`} />);
    expect(await screen.findByText('Rice bowl')).toBeTruthy();
    expect(screen.getByText('৳10.50')).toBeTruthy();
    expect(screen.getByText('Unavailable')).toBeTruthy();
    expect(screen.getByText(/Ordering is not yet available/)).toBeTruthy();
  });

});
