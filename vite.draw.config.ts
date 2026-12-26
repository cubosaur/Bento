// The page that draws a canvas for an agent (src/plugins/canvas/draw.tsx), as one script and one
// stylesheet with the fonts in it, in dist/draw/. Part of `npm run build`.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  define: { 'process.env.NODE_ENV': '"production"', __APP_VERSION__: '""' },
  publicDir: false,
  build: {
    outDir: 'dist/draw',
    emptyOutDir: true,
    assetsInlineLimit: 10_000_000,
    cssCodeSplit: false,
    lib: { entry: 'src/plugins/canvas/draw.tsx', formats: ['iife'], name: 'draw', fileName: () => 'draw.js', cssFileName: 'draw' },
  },
});
