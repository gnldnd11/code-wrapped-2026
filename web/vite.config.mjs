import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { dcPlugin } from './build/dc-plugin.mjs';
import { tokenDevPlugin } from './build/token-dev.mjs';
import { fontsPlugin } from './build/fonts.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  // 접두어 없이 전부 읽되, 브라우저로는 define 에 적은 공개 값 둘만 넘긴다. 비밀값은 dev 미들웨어만 쓴다
  const env = loadEnv(mode, here, '');
  return {
    plugins: [
      fontsPlugin(),
      dcPlugin({ file: fileURLToPath(new URL('../root/project/Main.dc.html', import.meta.url)) }),
      tokenDevPlugin({ env }),
    ],
    define: {
      __GH_CLIENT_ID__: JSON.stringify(env.GITHUB_CLIENT_ID || ''),
      __GH_APP_SLUG__: JSON.stringify(env.GITHUB_APP_SLUG || ''),
    },
    server: { port: 5178, strictPort: true },
    preview: { port: 5178, strictPort: true },
    // 작은 글꼴 조각(4KB 미만)을 data: 로 박지 않는다. CSP 가 font-src 'self' 라 data: 글꼴은 막힌다
    build: { sourcemap: false, assetsInlineLimit: 0 },
  };
});
