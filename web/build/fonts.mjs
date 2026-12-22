// 글꼴을 npm 의 @fontsource 패키지에서 직접 싣는다(웹 빌드만. 캔버스 원본은 Google Fonts link 그대로).
// 패키지 CSS 는 face 마다 woff2 와 woff 를 둘 다 적는다. 지금 브라우저는 모두 woff2 를 읽으므로
// woff 쪽을 빌드 전에 지워 같은 글꼴 파일이 두 벌 실리지 않게 한다.

const FONTSOURCE_CSS = /[\\/]@fontsource[\\/][^\\/]+[\\/][^\\/?]+\.css(?:\?|$)/;
const WOFF_FALLBACK = /,\s*url\([^)]*\.woff\)\s*format\(\s*['"]woff['"]\s*\)/g;

/**
 * @param {string} css  @fontsource 의 CSS
 * @returns {string}  src 에서 woff 대체 항목을 뺀 것
 */
export function woff2Only(css) {
  return css.replace(WOFF_FALLBACK, '');
}

/** @returns {import('vite').Plugin} */
export function fontsPlugin() {
  return {
    name: 'fontsource-woff2-only',
    enforce: 'pre', // Vite 의 CSS 처리가 url() 을 자산으로 옮기기 전에 지운다
    transform(code, id) {
      if (!FONTSOURCE_CSS.test(id)) return null;
      return { code: woff2Only(code), map: null };
    },
  };
}
