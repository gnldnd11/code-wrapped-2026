# Code Wrapped 2026

올해 GitHub 커밋을 11장짜리 스토리로 돌려 보는 개발자 연말 리캡입니다.
[wrapped.saegim.studio](https://wrapped.saegim.studio) 에서 바로 볼 수 있습니다.
GitHub 로 로그인하면 브라우저가 내 커밋을 모아 장마다 한 가지씩 보여 줍니다.
커밋 수, 지운 줄, 커밋하는 시각과 요일, 언어, 가장 바빴던 날, 가장 큰 커밋, AI 공저 같은 것들입니다.

## 자료는 어디로 가나

- 커밋은 브라우저가 GitHub API 에서 직접 받아 브라우저 안에서 셉니다. 서버에 보내거나 남기지 않습니다.
- 서버가 하는 일은 하나입니다. 로그인 코드를 토큰으로 바꾸는 것(`web/api/token.js`)이고, 이때만 앱의 비밀값이 필요합니다.
- 토큰은 탭의 sessionStorage 에만 두고, 수집이 끝나면 지웁니다. 사용자 토큰은 8시간 뒤 만료됩니다.
- 권한은 읽기뿐입니다(`contents:read`, `metadata:read`). 비공개 저장소는 GitHub App 을 설치한 사람만, 설치한 저장소만 셉니다. 설치하지 않으면 공개 저장소만 셉니다.
- 마지막 장의 공유 그림도 브라우저 안에서 그립니다. 제일 많이 한 곳이 비공개 저장소면 이름 대신 「비공개 저장소」라고 적습니다.
- 3장의 「1분에 몇 줄」은 커밋한 날마다 8시간 일한 것으로 치고 나눈 값입니다. 1분에 한 줄이 안 되면 10분, 1시간, 하루로 넓힙니다.

## 돌려 보기

Node 22.12 이상이 필요합니다.

```sh
cd web
npm ci
node scripts/register-app.mjs   # GitHub App 을 등록하고 web/.env.local 에 값을 적는다
npm run dev                     # http://localhost:5178
```

로그인 없이 화면만 보려면 가상 인물을 씁니다. `http://localhost:5178/?demo=회사원` (`주말 개발자`, `한 우물` 도 있습니다)

## 내 주소에 올리기

배포 주소가 코드에 박혀 있습니다. 다른 주소에 올리려면 아래 세 곳의 `https://wrapped.saegim.studio` 를 바꿉니다.

- `web/api/token.js` 의 `PROD_ORIGIN`
- `web/scripts/register-app.mjs` 의 `PROD`
- `web/scripts/leak-list.mjs` 의 `ALLOWED`

Vercel 기준으로는 Root Directory 를 `web` 으로 두고, 환경 변수 `GITHUB_CLIENT_ID`, `GITHUB_APP_SLUG`, `GITHUB_CLIENT_SECRET` 를 넣습니다.
빌드가 `web` 밖의 `root/project/Main.dc.html` 을 읽으므로, Root Directory 밖의 파일을 빌드에 넣는 설정을 켜 둡니다.
`ALLOW_DEV_ORIGIN` 은 운영 환경에 넣지 않습니다.

## 구조

| 경로 | 내용 |
|---|---|
| `root/project/Main.dc.html` | 본편. 11장의 화면, 문구, 계산이 전부 여기 있습니다(Claude Design 캔버스 파일) |
| `web/src/web.js` | 본편을 이어받아 로그인, 앱 설치, 수집 흐름을 붙인 웹 껍데기 |
| `web/src/github/` | 수집기. 저장소를 찾고, 기본 가지의 커밋 이력을 받고, 장마다 쓸 값으로 셉니다 |
| `web/api/token.js` | 로그인 코드를 토큰으로 바꾸는 서버 함수 |
| `web/build/` | 본편 파일을 웹 번들로 옮기는 Vite 플러그인 |

```sh
npm test         # 시험
npm run build    # 빌드. 끝에 배포물에 실제 자료가 섞이지 않았는지 검사한다
```

본편의 `SAMPLE` 구역은 캔버스에서 쓰는 기본 표본입니다. 지금은 가상 인물이고, 웹 빌드에서는 통째로 잘립니다.
실제 자료를 넣어 시험할 때는 빌드 검사에 걸리게 하고 싶은 낱말을 `web/scripts/leak-list.local.json` 에 문자열 배열로 적습니다(저장소에 올라가지 않습니다).

## 아직 안 된 것

- 큰 저장소가 많은 사람은 시간 한도에 걸려 일부만 셀 수 있습니다.

## 라이선스

MIT. AI 서비스 로고는 각 회사의 상표입니다.
