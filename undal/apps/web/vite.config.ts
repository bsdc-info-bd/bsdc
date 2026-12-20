import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { WORKER_ORIGINS } from '../../packages/shared-config/src/constants';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: {
      '/api/v1': {
        target: WORKER_ORIGINS.core,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
