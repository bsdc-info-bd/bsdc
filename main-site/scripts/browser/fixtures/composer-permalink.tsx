/** Real composer/permalink routes with the browser suite's mocked provider. */
import type { User } from 'firebase/auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import ComposePage from '../../../src/routes/ComposePage';
import PostPage from '../../../src/routes/PostPage';
import { DEFAULT_CLAIMS, useAuthStore } from '../../../src/store/auth-store';
import { initI18n } from '../../../src/i18n';
import '../../../src/styles/index.css';

await initI18n();
useAuthStore.getState().setSession(
  {
    uid: 'browser-alice',
    emailVerified: true,
    getIdToken: () => Promise.resolve('browser-test-token'),
  } as unknown as User,
  DEFAULT_CLAIMS,
);

const router = createMemoryRouter(
  [
    { path: '/compose', element: <ComposePage /> },
    { path: '/p/:slug', element: <PostPage /> },
    { path: '/p/:slug/comments/:commentId', element: <PostPage /> },
  ],
  {
    initialEntries: [new URLSearchParams(window.location.search).get('path') ?? '/compose'],
  },
);
const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});

createRoot(document.getElementById('root')!).render(
  <HelmetProvider>
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </HelmetProvider>,
);
