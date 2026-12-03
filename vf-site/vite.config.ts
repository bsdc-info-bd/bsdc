import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The corporate kit is compiled from source rather than consumed as a
// package, so a change to a shared rule is type-checked and bundled by every
// console that depends on it in the same commit.
const kit = fileURLToPath(new URL('../corporate-kit/src', import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      { find: /^@kit$/, replacement: `${kit}/index.ts` },
      { find: '@kit', replacement: kit },
    ],
  },
  server: { host: '0.0.0.0', allowedHosts: ['.e2b.app'], port: 5190, fs: { allow: ['..'] } },
  preview: { host: '0.0.0.0', port: 5190 },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      // Two documents, two entry points. §13.3's embeddable answer is a
      // separate page rather than a route, so that it can carry its own
      // frame-ancestors rule and none of the portal's features.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        embed: fileURLToPath(new URL('./embed/index.html', import.meta.url)),
      },
      output: {
        manualChunks: (id: string) => (id.includes('node_modules') ? 'vendor' : undefined),
        entryFileNames: 'assets/index-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
      },
    },
  },
});
