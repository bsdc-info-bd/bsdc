// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { HydratedApp } from '../src/hydrated';

const id = '12345678-1234-1234-1234-123456789abc';
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });
it('hydrates the shared store shell before switching to a real store URL', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const container = document.createElement('div');
  container.innerHTML = renderToString(<HydratedApp initialPath="/store/" currentPath="/store/" />);
  document.body.appendChild(container);
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, <HydratedApp initialPath="/store/" currentPath={`/store/${id}/`} />); });
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(`/api/v1/stores/${id}/page`, expect.anything()));
  expect(error).not.toHaveBeenCalled();
  await act(async () => root!.unmount());
});
