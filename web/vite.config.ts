import {defineConfig} from 'vite';

// 소스는 src/, 빌드 결과는 web/dist (iris serve가 그대로 내보낸다). 개발 중에는 /api를 iris serve(4747)로 넘긴다.
export default defineConfig({
  root: 'src',
  base: '/',
  publicDir: false,
  build: {outDir: '../dist', emptyOutDir: true, assetsDir: 'assets', chunkSizeWarningLimit: 4000},
  server: {host: '127.0.0.1', port: 4748, proxy: {'/api': 'http://127.0.0.1:4747'}, fs: {allow: ['..']}},
});
