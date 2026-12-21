import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The gateway of the real system adds the Basic credentials the backend asks for. In development this proxy plays the gateway,
// so the browser never holds them. Both come from the environment; nothing is written here.
const user = process.env.GATEWAY_BASIC_USER ?? '';
const password = process.env.GATEWAY_BASIC_PASSWORD ?? '';
const authorization = user ? `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: process.env.BACKEND_URL ?? 'http://127.0.0.1:8080',
        changeOrigin: true,
        ...(authorization ? { headers: { Authorization: authorization } } : {}),
      },
    },
  },
});
