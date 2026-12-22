// GitHub App 을 매니페스트로 한 번에 등록하고, 웹앱이 쓸 값만 web/.env.local 에 적는다.
// 실행: node web/scripts/register-app.mjs  (브라우저가 열리면 GitHub 화면에서 "Create GitHub App" 한 번)
// 개인 키(pem)와 웹훅 비밀값은 쓰지 않으므로 저장하지 않는다. 필요하면 앱 설정 화면에서 새로 만든다.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 5179;
const HOST = '127.0.0.1';
const PROD = 'https://wrapped.saegim.studio';
const DEV = 'http://localhost:5178';
const ENV_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env.local');

const manifest = {
  name: 'Code Wrapped 2026',
  url: PROD,
  description: '올해 GitHub 커밋을 스토리 11장으로 돌아보는 연말 리캡. 분석은 브라우저 안에서만 하고 서버에 남기지 않는다.',
  hook_attributes: { url: PROD + '/unused-webhook', active: false },
  redirect_url: `http://${HOST}:${PORT}/registered`,
  callback_urls: [PROD + '/callback', DEV + '/callback'],
  setup_url: PROD + '/installed',
  setup_on_update: true,
  request_oauth_on_install: false,
  public: true,
  default_permissions: { contents: 'read', metadata: 'read' },
  default_events: [],
};

if (fs.existsSync(ENV_PATH) && /GITHUB_CLIENT_SECRET=/.test(fs.readFileSync(ENV_PATH, 'utf8'))) {
  console.log('이미 등록돼 있다: ' + ENV_PATH + '. 다시 등록하려면 그 파일을 먼저 옮긴다.');
  process.exit(0);
}

const state = crypto.randomBytes(16).toString('hex');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const page = (body) => `<!doctype html><meta charset="utf-8"><title>Code Wrapped 앱 등록</title><body style="font:16px/1.6 sans-serif;padding:40px;max-width:560px">${body}</body>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(`
      <p>GitHub 로 넘어갑니다. 다음 화면에서 <b>Create GitHub App</b> 을 누르면 끝납니다.</p>
      <form id="f" action="https://github.com/settings/apps/new?state=${state}" method="post">
        <input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest))}">
        <button type="submit">GitHub 로 가기</button>
      </form>
      <script>document.getElementById('f').submit()</script>`));
    return;
  }
  if (url.pathname === '/registered') {
    const code = url.searchParams.get('code');
    if (url.searchParams.get('state') !== state || !code || !/^[\w-]{1,100}$/.test(code)) {
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
      res.end(page('<p>확인 값이 맞지 않습니다. 터미널에서 다시 실행해 주세요.</p>'));
      return;
    }
    try {
      const r = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, {
        method: 'POST',
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'code-wrapped-register' },
      });
      const j = await r.json();
      if (!r.ok || !j.client_id || !j.client_secret) throw new Error('conversion ' + r.status + ' ' + (j.message || ''));
      const lines = [
        '# GitHub App "' + j.name + '" (등록 ' + new Date().toISOString() + ')',
        'GITHUB_APP_ID=' + j.id,
        'GITHUB_APP_SLUG=' + j.slug,
        'GITHUB_CLIENT_ID=' + j.client_id,
        'GITHUB_CLIENT_SECRET=' + j.client_secret,
        '',
      ];
      fs.writeFileSync(ENV_PATH, lines.join('\n'), { mode: 0o600 });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(page(`<p>등록했습니다: <b>${esc(j.name)}</b> (${esc(j.slug)})</p><p>이 창은 닫아도 됩니다.</p>`));
      console.log('등록 완료: ' + j.name + ' (slug ' + j.slug + ', app id ' + j.id + '). 값은 ' + ENV_PATH + ' 에 저장.');
      setTimeout(() => process.exit(0), 300);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' });
      res.end(page('<p>등록 마무리에 실패했습니다. 터미널을 봐 주세요.</p>'));
      console.error('실패: ' + e.message);
      setTimeout(() => process.exit(1), 300);
    }
    return;
  }
  res.writeHead(404);
  res.end();
});

server.listen(PORT, HOST, () => {
  const u = `http://${HOST}:${PORT}/`;
  console.log('브라우저에서 ' + u + ' 를 엽니다. GitHub 화면에서 "Create GitHub App" 을 눌러 주세요.');
  if (process.platform === 'darwin' && !process.argv.includes('--no-open')) execFile('open', [u]);
});
setTimeout(() => { console.error('3시간 안에 등록이 끝나지 않아 멈춘다.'); process.exit(1); }, 3 * 60 * 60 * 1000);
