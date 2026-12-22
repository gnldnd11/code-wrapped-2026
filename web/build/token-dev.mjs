// 로컬 dev 에서 /api/token 을 Vercel 함수와 같은 코드로 처리하는 Vite 미들웨어(vercel CLI 없이).
// 비밀값은 vite.config 가 .env.local 에서 읽어 넘긴 env 에서만 꺼낸다. 브라우저 번들에는 들어가지 않는다.
import { createTokenHandler } from '../api/token.js';

const LIMIT = 8192;

/**
 * 본문을 상한까지만 모은다. 넘으면 null.
 * 넘은 뒤에도 끝까지 흘려 읽는다. 소켓을 바로 끊으면 413 을 보내기 전에 연결이 끊겨 클라이언트가 이유를 모른다
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<Buffer | null>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= LIMIT) chunks.push(c);
    });
    req.on('end', () => resolve(size > LIMIT ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * @param {{ env: Record<string, string> }} opts
 * @returns {import('vite').Plugin}
 */
export function tokenDevPlugin({ env }) {
  return {
    name: 'token-dev',
    apply: 'serve',
    configureServer(server) {
      // dev 서버에서만 localhost 출처를 받는다. 운영 함수는 이 변수 없이 운영 주소만 받는다
      const handle = createTokenHandler({ env: { ...env, ALLOW_DEV_ORIGIN: '1' } });
      server.middlewares.use('/api/token', async (req, res) => {
        const body = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await readBody(req);
        if (body === null) { res.statusCode = 413; res.setHeader('cache-control', 'no-store'); res.end(); return; }
        const headers = new Headers();
        for (const k of ['origin', 'content-type']) { const v = req.headers[k]; if (typeof v === 'string') headers.set(k, v); }
        const request = new Request('http://localhost/api/token', { method: req.method, headers, body: body.length ? body : undefined });
        const r = await handle(request);
        res.statusCode = r.status;
        r.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await r.arrayBuffer()));
      });
    },
  };
}
