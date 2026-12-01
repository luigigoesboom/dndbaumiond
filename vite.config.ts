import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Keep Rust/cargo output visible in the shared dev terminal.
  clearScreen: false,
  server: {
    // The desktop window loads exactly this URL (src-tauri/tauri.conf.json devUrl).
    port: 5173,
    strictPort: true,
    // Native file events were being missed on this Windows setup (stale modules after edits);
    // polling a project this small is cheap and reliable. src-tauri is cargo's business.
    watch: { usePolling: true, interval: 250, ignored: ['**/src-tauri/**', '**/server/**'] },
    // The web client calls its own address; in development that's Vite, so pass /api on to the
    // local server (npm run dev:server), WebSocket included.
    proxy: { '/api': { target: 'http://localhost:8787', ws: true }, '/download': 'http://localhost:8787' },
  },
});
