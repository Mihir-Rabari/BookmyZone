import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss()],
    server: { port: 5174, proxy: { '/api': { target: env.VITE_API_BASE || 'http://localhost:3001', changeOrigin: true } } },
  };
});
