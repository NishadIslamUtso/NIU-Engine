import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig } from 'vite'

// Electron renderer build: relative asset paths so dist/index.html loads over file://
// (loading via a local server would mask broken asset paths). Browser preview still
// works with `npm run dev`. All engine/world logic lives in Rust behind src/bridge —
// this config must not grow dev-server proxies to engine ports.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  server: {
    port: 3000,
    host: '127.0.0.1',
  },
  esbuild: {
    target: 'es2022',
    jsx: 'automatic',
    tsconfigRaw: '{"compilerOptions": {"jsx": "react-jsx", "strict": true, "esModuleInterop": true}}',
  },
})
