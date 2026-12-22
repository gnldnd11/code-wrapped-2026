// 본편은 390x844 고정 화면이다. 창 크기에 맞게 비율을 지키며 키우거나 줄이고 가운데에 둔다.
const W = 390, H = 844;

/** @param {HTMLElement} el @param {Window} [win] */
export function fitStage(el, win = window) {
  const fit = () => {
    const s = Math.min(win.innerWidth / W, win.innerHeight / H);
    const dx = (win.innerWidth - W * s) / 2, dy = (win.innerHeight - H * s) / 2;
    // 딱 맞으면 변형을 걸지 않는다(글자 렌더가 캔버스와 같게)
    el.style.transform = s === 1 && dx === 0 && dy === 0 ? '' : `translate(${dx}px, ${dy}px) scale(${s})`;
  };
  win.addEventListener('resize', fit);
  fit();
}
