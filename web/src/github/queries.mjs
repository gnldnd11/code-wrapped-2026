// GraphQL 질의문. 필드와 인자는 GitHub 스키마 내부 조회(introspection)로 확인했다(2026-12-22).
// 질의 이름(ViewerHead 등)은 시험의 가짜 서버가 길을 가르는 데도 쓴다.

const RATE = 'rateLimit { limit remaining resetAt cost }';

const REPO_FIELDS = 'fragment R on Repository { id name nameWithOwner isPrivate isFork isEmpty pushedAt defaultBranchRef { name } }';

const REPO_ORDER = 'orderBy: { field: PUSHED_AT, direction: DESC }';

export const VIEWER_HEAD = `query ViewerHead {
  viewer { login id repositories(privacy: PUBLIC, ownerAffiliations: OWNER) { totalCount } }
}`;

// 한 번에 세 갈래를 묻는다: (a) 올해 기여한 저장소, (b) 내 저장소, (c) 협업·조직 저장소(최근 push 순).
// (b)(c) 를 나눈 까닭: 큰 조직에 속한 사람은 남이 push 한 조직 저장소가 100 칸을 먼저 채워 버린다.
export const DISCOVER = `query Discover($from: DateTime!, $to: DateTime!, $privacy: RepositoryPrivacy) {
  ${RATE}
  viewer {
    login id name
    publicRepos: repositories(privacy: PUBLIC, ownerAffiliations: OWNER) { totalCount }
    contributionsCollection(from: $from, to: $to) {
      commitContributionsByRepository(maxRepositories: 100) { repository { ...R } }
    }
    own: repositories(first: 100, ownerAffiliations: [OWNER], privacy: $privacy, ${REPO_ORDER}) {
      pageInfo { hasNextPage endCursor } nodes { ...R }
    }
    other: repositories(first: 100, ownerAffiliations: [COLLABORATOR, ORGANIZATION_MEMBER], privacy: $privacy, ${REPO_ORDER}) {
      pageInfo { hasNextPage endCursor } nodes { ...R }
    }
  }
}
${REPO_FIELDS}`;

export const DISCOVER_MORE = `query DiscoverMore($aff: [RepositoryAffiliation], $privacy: RepositoryPrivacy, $after: String) {
  ${RATE}
  viewer {
    repositories(first: 100, after: $after, ownerAffiliations: $aff, privacy: $privacy, ${REPO_ORDER}) {
      pageInfo { hasNextPage endCursor } nodes { ...R }
    }
  }
}
${REPO_FIELDS}`;

// 기본 가지의 history 를 작성자로 거른다. since/until 은 git 처럼 커밋(committer) 시각에 걸린다.
// $count 는 첫 쪽에서만 켠다(쪽마다 세면 서버가 매번 끝까지 걷는다).
// $stats 를 끄는 것은 더한·지운 줄 계산이 그 쪽을 통째로 실패시킬 때의 마지막 수단이다.
export const HISTORY_PAGE = `query HistoryPage($id: ID!, $author: ID!, $since: GitTimestamp!, $until: GitTimestamp,
    $first: Int!, $after: String, $count: Boolean!, $stats: Boolean!) {
  ${RATE}
  node(id: $id) { ... on Repository { defaultBranchRef { target { ... on Commit {
    history(author: { id: $author }, since: $since, until: $until, first: $first, after: $after) {
      totalCount @include(if: $count)
      pageInfo { hasNextPage endCursor }
      nodes { oid message authoredDate additions @include(if: $stats) deletions @include(if: $stats) parents { totalCount } }
    }
  } } } } }
}`;

/**
 * 구간 n 개의 커밋 수를 별칭으로 한 번에 센다. 큰 저장소를 나눠 동시에 훑기 위한 지도다.
 * @param {number} n
 */
export function historyCountsQuery(n) {
  const ks = Array.from({ length: n }, (_, k) => k);
  const vars = ks.map((k) => `$s${k}: GitTimestamp!, $u${k}: GitTimestamp`).join(', ');
  const fields = ks.map((k) => `m${k}: history(author: { id: $author }, since: $s${k}, until: $u${k}) { totalCount }`).join('\n');
  return `query HistoryCounts($id: ID!, $author: ID!, ${vars}) {
  ${RATE}
  node(id: $id) { ... on Repository { defaultBranchRef { target { ... on Commit {
    ${fields}
  } } } } }
}`;
}

export const LANGUAGES = `query Languages($ids: [ID!]!) {
  ${RATE}
  nodes(ids: $ids) { ... on Repository {
    id languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { totalSize edges { size node { name color } } }
  } }
}`;
