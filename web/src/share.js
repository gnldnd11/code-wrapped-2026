// 마지막 장의 요약을 그림 한 장(1080x1920)으로 그려 공유한다. 그림은 브라우저 안에서만 만들고 어디로도 보내지 않는다.
const W = 1080, H = 1920, PAD = 84, IN = W - PAD * 2;
const COLS = 22, GAP = 6, CELL = (IN - (COLS - 1) * GAP) / COLS;
const HEAD = "'Black Han Sans', 'Noto Sans KR', sans-serif", SANS = "'Noto Sans KR', sans-serif", MONO = "'JetBrains Mono', monospace";
const TITLE = '연말 코드 리캡', SITE = 'wrapped.saegim.studio';
export const FILE_NAME = 'code-wrapped-2026.png';

/** @typedef {{ login: string, cells: string[], rows: [string, string][] }} Card  cells 는 하루 한 칸의 색, rows 는 [이름, 값] */

/**
 * 폭에 들어갈 때까지 글자를 줄이고, 그래도 넘치면 끝을 자른다.
 * @param {CanvasRenderingContext2D} g @param {string} text @param {(px: number) => string} font @param {number} max @param {number} min @param {number} width
 */
function fitText(g, text, font, max, min, width) {
  let px = max;
  for (g.font = font(px); px > min && g.measureText(text).width > width; g.font = font(px)) px -= 2;
  if (g.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && g.measureText(cut + '…').width > width) cut = cut.slice(0, -1);
  return cut + '…';
}

/**
 * 글꼴은 글자 범위마다 나뉘어 있어서, 쓸 글자를 알려 줘야 그 조각을 받는다. 못 받으면 기본 글꼴로 그린다.
 * @param {Card} card @param {Document} doc
 */
async function loadFonts(card, doc) {
  const labels = card.rows.map((r) => r[0]).join(''), values = card.rows.map((r) => r[1]).join('');
  await Promise.all([
    doc.fonts.load("700 36px 'JetBrains Mono'", '@' + card.login + '2026' + SITE),
    doc.fonts.load("400 72px 'Black Han Sans'", values + TITLE),
    doc.fonts.load("700 30px 'Noto Sans KR'", labels + values),
  ]).catch(() => {});
}

/**
 * @param {Card} card @param {Document} [doc]
 * @returns {Promise<Blob>}
 */
export async function drawCard(card, doc = document) {
  await loadFonts(card, doc);
  const cv = doc.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  g.fillStyle = '#0A0A0A';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#2EE66B';
  const mono = (/** @type {number} */ px) => `700 ${px}px ${MONO}`;
  g.fillText(fitText(g, '@' + card.login, mono, 38, 26, IN - 130), PAD, 236);
  g.font = mono(38);
  g.textAlign = 'right';
  g.fillText('2026', W - PAD, 236);
  g.textAlign = 'left';
  const top = 280;
  card.cells.forEach((c, i) => {
    g.fillStyle = c;
    g.beginPath();
    g.roundRect(PAD + (i % COLS) * (CELL + GAP), top + Math.floor(i / COLS) * (CELL + GAP), CELL, CELL, 6);
    g.fill();
  });
  const from = top + Math.ceil(card.cells.length / COLS) * (CELL + GAP) + 44, colW = (IN - 48) / 2;
  card.rows.forEach(([name, value], i) => {
    const x = PAD + (i % 2) * (colW + 48), y = from + Math.floor(i / 2) * 146;
    g.fillStyle = '#2E2E2E';
    g.fillRect(x, y, colW, 4);
    g.fillStyle = '#8A8A8A';
    g.font = `700 30px ${SANS}`;
    g.fillText(name, x, y + 46);
    g.fillStyle = '#FFFFFF';
    g.fillText(fitText(g, value, (px) => `400 ${px}px ${HEAD}`, 66, 34, colW), x, y + 112);
  });
  g.fillStyle = '#FFFFFF';
  g.font = `400 44px ${HEAD}`;
  g.fillText(TITLE, PAD, 1716);
  g.fillStyle = '#2EE66B';
  g.font = mono(32);
  g.textAlign = 'right';
  g.fillText(SITE, W - PAD, 1714);
  return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('card'))), 'image/png'));
}

/** @param {Blob} blob @param {Window} win */
function save(blob, win) {
  const url = URL.createObjectURL(blob), a = win.document.createElement('a');
  a.href = url;
  a.download = FILE_NAME;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * 공유 창을 띄운다. 그림을 공유하지 못하는 브라우저에서는 그림으로 저장한다.
 * 주소는 그림 안에 적혀 있다. 링크를 같이 넘기면 그림을 버리고 링크만 보내는 앱이 있어 그림만 넘긴다.
 * @param {Blob} blob @param {Window} [win]
 * @returns {Promise<'shared' | 'cancel' | 'saved'>}
 */
export async function shareCard(blob, win = window) {
  const files = [new File([blob], FILE_NAME, { type: 'image/png' })], nav = win.navigator;
  if (nav.canShare && nav.canShare({ files })) {
    try {
      await nav.share({ files });
      return 'shared';
    } catch (e) {
      if (/** @type {Error} */ (e).name === 'AbortError') return 'cancel'; // 사용자가 공유 창을 닫았다
      // 그 밖의 실패(권한 등)는 아래에서 저장한다
    }
  }
  save(blob, win);
  return 'saved';
}
