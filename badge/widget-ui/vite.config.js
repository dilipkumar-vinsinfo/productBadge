import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

// Builds the React widget into ../app — the folder ZET serves (npm start) and packs (zet pack).
// app/ is generated output: edit widget-ui/, never app/ by hand (img/ etc. come from widget-ui/public).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './', // relative asset paths, because Zoho serves the widget from its own host and path
  define: {
    // Shown in the widget footer's tooltip, to tell which uploaded build Zoho is serving
    __BUILD_TIME__: JSON.stringify(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })),
  },
  build: {
    outDir: '../app',
    emptyOutDir: true,
    rollupOptions: {
      input: fileURLToPath(new URL('./widget.html', import.meta.url)), // manifest points at /app/widget.html
    },
  },
  server: { port: 5173, strictPort: true },
})
