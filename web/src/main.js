// 웹 입구. /installed 면 설치 끝 페이지, 아니면 본편.
//   /?demo=회사원  로그인 없이 가상 인물로 본다(화면 확인용)
import './fonts.js';
import { h, render } from 'preact';
import { template, defineComponent } from 'virtual:dc-main';
import { makeDCLogic } from './dc/dclogic.js';
import { createWeb, DEMO_PEOPLE } from './web.js';
import * as auth from './auth.js';
import { isAppSlug, installUrl, checkInstalls, watchInstall } from './install.js';
import { showInstalled } from './installed.js';
import { fitStage } from './stage.js';
import { drawCard, shareCard } from './share.js';
import { viewerHead, collect } from './github/collect.mjs';

// vite.config 의 define 이 빌드 때 채운다. 둘 다 공개해도 되는 값이다(비밀값은 서버 함수에만 있다)
const CLIENT_ID = __GH_CLIENT_ID__;
const APP_SLUG = __GH_APP_SLUG__;
// 앱 이름이 비었거나 꼴이 틀리면(설정 오류) 설치 주소가 없다. 그때 y 는 창을 열지 않고 공개만으로 간다
const INSTALL_HREF = isAppSlug(APP_SLUG) ? installUrl(APP_SLUG) : null;

const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));
fitStage(stage);
if (location.pathname === '/installed') showInstalled(stage);
else mount();

function mount() {
  const callback = auth.takeCallback(window); // 콜백이면 여기서 주소창의 code 를 바로 지운다
  const demo = new URLSearchParams(location.search).get('demo') || '';
  const Web = createWeb(defineComponent(makeDCLogic(template)), {
    viewerHead: (token) => viewerHead(token),
    collect,
    callback,
    auth: {
      getToken: () => auth.getToken(),
      clearToken: () => auth.clearToken(),
      beginLogin: () => auth.beginLogin({ clientId: CLIENT_ID }),
      exchange: (cb) => auth.exchange(cb),
    },
    installReady: INSTALL_HREF !== null,
    installHref: INSTALL_HREF || '',
    openInstall: () => (INSTALL_HREF ? window.open(INSTALL_HREF, '_blank') : null),
    checkInstalls: (token, login) => checkInstalls({ token, login }),
    watchInstall: (a) => watchInstall(a),
    drawCard: (card) => drawCard(card),
    shareCard: (blob) => shareCard(blob),
  });
  const props = DEMO_PEOPLE.includes(demo) ? { who: demo } : {};
  // dev 에서만 헤드리스 시험이 컴포넌트를 잡을 수 있게 둔다. 빌드에서는 상수 false 로 접혀 지워진다.
  // Preact 11 은 컴포넌트에 준 ref 를 보통 prop 으로 넘기므로 ref 로는 인스턴스를 못 잡는다
  const Root = import.meta.env.DEV ? exposeForDev(Web) : Web;
  render(h(Root, props), stage);
}

/** @param {any} Web */
function exposeForDev(Web) {
  return class DevWeb extends Web {
    componentDidMount() {
      super.componentDidMount();
      /** @type {any} */ (window).__cw = this;
    }
  };
}
