// 화면만 브라우저에서 띄워 보는 설정 (Electron 없이, 기록된 회의를 재생하는 가짜 API 사용)
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  server: { port: 5179, strictPort: true },
});
