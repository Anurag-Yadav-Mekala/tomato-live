import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API runs separately. In production the API serves the built files.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
