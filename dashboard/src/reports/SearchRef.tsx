/**
 * 검색 품질 개선 묶음의 참고 단계: 구성도 · 검색어 해석 사전 · 로그와 테이블 · 피처 · 클릭 모델.
 * 표의 값은 손으로 적지 않는다. 사전은 search_demo.json(ranker/synonyms.json · 상권 · 공간 원장)에서 엔진과 같은 함수로 만들고,
 * 로그 예시와 클릭 모델 숫자는 ranker/export_reference.py 가 원본 로그·생성기 상수에서 뽑은 search_reference.json 을 읽는다.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { dec, num, pct } from '../lib/format'
import { QUERY_INTENT } from '../lib/labels'
import { buildDictionary, normalize, type DemoBundle, type Rule } from '../lib/searchDemo'
import type { RankerFeature } from '../lib/types'
import { Card, Pending } from '../components/ui'
import { Block, Bullets, Para, SideTable, Spec } from './Frame'
import { FEATURE_DOC, FEATURE_LABEL, GROUP_LABEL } from './M1'
import { REPO } from './registry'

const DEMO = `${import.meta.env.BASE_URL}demo/`

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; value: T }
const cache = new Map<string, Promise<unknown>>()
function useJson<T>(file: string): Load<T> {
  const [l, setL] = useState<Load<T>>({ state: 'loading' })
  useEffect(() => {
    let live = true
    if (!cache.has(file))
      cache.set(
        file,
        fetch(DEMO + file).then((r) => {
          if (!r.ok) throw new Error(`${file} ${r.status}`)
          return r.json()
        }),
      )
    cache
      .get(file)!
      .then((v) => live && setL({ state: 'ready', value: v as T }))
      .catch(() => {
        cache.delete(file)
        if (live) setL({ state: 'error' })
      })
    return () => {
      live = false
    }
  }, [file])
  return l
}

function Wait({ l, children }: { l: Load<unknown>; children: () => ReactNode }) {
  if (l.state !== 'ready') return <Pending wait={l.state === 'error' ? 'error' : 'loading'} h={240} />
  return <>{children()}</>
}

const Mono = ({ children }: { children: ReactNode }) => <span className="font-mono text-[12.5px]">{children}</span>
const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    className={`rounded-md border px-2 py-1 text-[12.5px] ${on ? 'border-[var(--accent)] bg-wash text-ink' : 'border-line text-ink2 hover:text-ink'}`}
  >
    {children}
  </button>
)

/** 짧은 답 아래에 접어 두는 자세한 내용 */
function Fold({ title = '자세히', children }: { title?: string; children: ReactNode }) {
  return (
    <details className="group max-w-[860px] rounded-md border border-line px-3 py-2">
      <summary className="cursor-pointer select-none text-[13px] text-muted group-open:mb-2">{title}</summary>
      <div className="flex flex-col gap-3">{children}</div>
    </details>
  )
}

/* ───────────── 구성도 ───────────── */

export function ArchRef() {
  return (
    <>
      <Block title="구성도">
        <img
          src={`${import.meta.env.BASE_URL}img/search_system_architecture.png`}
          alt="실서비스 검색 시스템 구성도. 온라인: 검색어 → 검색어 이해 → 후보 검색 → 순위 모델 → 결과 → 사용자 행동. 오프라인: 로그 → 라벨 → 학습·평가 → 배포, 로그 → 사전 마이닝 → 사전 갱신"
          className="w-full rounded-lg border border-line"
        />
      </Block>
      <Block title="읽는 법">
        <Para>위 줄은 요청 하나가 처리되는 길, 아래 줄은 그 로그로 다음 버전을 만드는 길이다. 실선은 구현, 점선은 실서비스라면 더 붙일 것.</Para>
        <Fold>
        <Bullets
          items={[
            '위 줄(온라인)은 검색 요청 하나가 처리되는 길이다: 검색어 → 검색어 이해(정규화·동의어 사전) → 후보 검색 → 순위 모델 → 결과 → 사용자 행동(클릭·신청).',
            '아래 줄(오프라인)은 그 요청이 남긴 로그로 다음 버전을 만드는 길이다: 로그 → 라벨 → 학습·평가 → 배포, 그리고 로그 → 사전 갱신.',
            '실선은 Placewave 에 구현한 것, 점선은 실서비스라면 더 붙일 것(예: 로그에서 동의어 후보를 캐는 사전 마이닝)이다.',
            '각 상자의 실제 내용은 다음 단계들에 있다: 검색어 해석 사전, 순위 모델 설계·평가, 피처, 로그·테이블, 클릭 모델.',
          ]}
        />
        </Fold>
      </Block>
    </>
  )
}

/* ───────────── 검색어 해석 사전 ───────────── */

const RULE_TEXT: Record<Exclude<Rule, 'prefix' | 'none'>, [string, string]> = {
  canonical: ['정식 이름', '장르·행사 유형·상권 정식 이름과 공간명 첫 단어(자동)'],
  synonym: ['동의어(손으로 관리)', 'ranker/synonyms.json 에 적은 줄임말·영문 표기'],
  region_part: ['상권의 한 동네 이름', "상권 이름을 '·'로 나눈 조각(자동). 예: 연남 → 홍대·합정·연남"],
  full_name: ['공간 전체 상호', '공간명 전체를 정규화한 키(자동). 첫 단어로 연결'],
}
const RULES = Object.keys(RULE_TEXT) as (keyof typeof RULE_TEXT)[]
const PAGE = 100

export function DictRef() {
  const l = useJson<DemoBundle>('search_demo.json')
  return <Wait l={l}>{() => <Dict bundle={(l as { value: DemoBundle }).value} />}</Wait>
}

function Dict({ bundle }: { bundle: DemoBundle }) {
  const { canon, canonRule } = useMemo(() => buildDictionary(bundle), [bundle])
  const intentOf = (t: string) =>
    bundle.genres.includes(t) ? 'genre' : bundle.regions.some((r) => r.name === t) ? 'region' : bundle.event_types.includes(t) ? 'event_type' : 'venue_name'
  const all = useMemo(
    () => [...canon].map(([k, term]) => ({ k, term, rule: canonRule.get(k)! as keyof typeof RULE_TEXT, intent: intentOf(term) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canon, canonRule],
  )
  const [q, setQ] = useState('')
  const [rule, setRule] = useState<keyof typeof RULE_TEXT | 'all'>('all')
  const [limit, setLimit] = useState(PAGE)
  const nq = normalize(q)
  const rows = all.filter((r) => (rule === 'all' || r.rule === rule) && (!nq || r.k.includes(nq) || normalize(r.term).includes(nq)))
  const count = (r: string) => all.filter((x) => x.rule === r).length
  const manual = [
    ...Object.entries(bundle.synonyms.genre).map(([c, ts]) => ['장르', c, ts] as const),
    ...Object.entries(bundle.synonyms.event_type).map(([c, ts]) => ['행사 유형', c, ts] as const),
  ]
  const nManual = manual.reduce((a, [, , ts]) => a + ts.length, 0)

  return (
    <>
      <Block title="사전이 하는 일">
        <Para>
          검색어를 정규화한 키로 정식 이름·의도 유형을 찾는다. 키 {num(all.length)}개 중 사람이 관리하는 동의어는 {nManual}개뿐이고 나머지는 원장에서 자동으로 생긴다.
        </Para>
        <Fold>
        <Para>
          검색어를 소문자로 바꾸고 공백·구분자(· /)를 지운 키로 이 사전을 찾아, 정식 이름과 의도 유형(장르·상권·행사 유형·공간명)을 정한다. 사전에 없고 2글자 이상이면 공간명
          앞부분과 맞춘다. 이 표는 화면이 시연 엔진과 같은 함수로 원장(장르 {bundle.genres.length}개 · 행사 유형 {bundle.event_types.length}개 · 상권 {bundle.regions.length}개 ·
          공간 {num(bundle.venues.length)}개)과 동의어 파일에서 만든 것이고, 파이썬 원본(ranker/query.py)과 결과가 같은지 대조 테스트로 확인한다.
        </Para>
        <Spec
          items={[
            ['원본 파일', <a className="text-accent hover:underline" href={`${REPO}/blob/main/ranker/synonyms.json`} target="_blank" rel="noreferrer"><Mono>ranker/synonyms.json</Mono></a>],
            ['해석 결과 테이블', <Mono>raw.ml_query_parse (검색어별 정식 이름·의도·규칙)</Mono>],
            ['키 수', <span className="tnum">전체 {num(all.length)}개 = {RULES.map((r) => `${RULE_TEXT[r][0]} ${num(count(r))}`).join(' · ')}</span>],
            ['손으로 관리하는 것', <span className="tnum">동의어 {nManual}개뿐. 나머지는 원장에서 자동으로 생긴다</span>],
          ]}
        />
        </Fold>
      </Block>

      <Block title="손으로 관리하는 동의어">
        <SideTable heads={['종류', '정식 이름', '동의어']} rows={manual.map(([kind, c, ts]) => [kind, c, ts.length ? ts.join(', ') : '— (정식 이름만)'])} />
      </Block>

      <Block title="상권과 한 동네 이름">
        <SideTable
          heads={['상권 정식 이름', '한 동네 이름 키']}
          rows={bundle.regions.map((r) => [r.name, all.filter((x) => x.term === r.name && x.rule === 'region_part').map((x) => x.k).join(', ') || '—'])}
        />
      </Block>

      <Block title="전체 사전 찾아보기">
        <div className="flex flex-col gap-3">
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setLimit(PAGE)
            }}
            placeholder="입력 키나 정식 이름으로 찾기 (예: 연남, edm, 구름)"
            className="w-full max-w-[420px] rounded-md border border-line bg-transparent px-3 py-2 text-[14px] text-ink outline-none focus:border-[var(--accent)]"
          />
          <div className="flex flex-wrap gap-2">
            <Chip on={rule === 'all'} onClick={() => setRule('all')}>전체 {num(all.length)}</Chip>
            {RULES.map((r) => (
              <Chip key={r} on={rule === r} onClick={() => setRule(r)}>
                {RULE_TEXT[r][0]} {num(count(r))}
              </Chip>
            ))}
          </div>
          <p className="tnum text-[12.5px] text-muted">
            {num(rows.length)}개 중 {num(Math.min(limit, rows.length))}개 표시{rule !== 'all' && ` · ${RULE_TEXT[rule][1]}`}
          </p>
          <SideTable
            heads={['입력 키(정규화)', '정식 이름', '의도 유형', '규칙']}
            rows={rows.slice(0, limit).map((r) => [<Mono>{r.k}</Mono>, r.term, QUERY_INTENT[r.intent] ?? r.intent, RULE_TEXT[r.rule][0]])}
          />
          {rows.length > limit && (
            <button type="button" onClick={() => setLimit(limit + PAGE * 5)} className="w-fit text-[13px] text-accent hover:underline">
              더 보기
            </button>
          )}
        </div>
      </Block>

      <Block title="한계">
        <Para>동의어가 사람이 적은 목록이라 사전 밖 표현(오타·새 줄임말)은 못 잡는다.</Para>
        <Fold>
        <Bullets
          items={[
            '동의어는 사람이 적은 목록이다. 실서비스라면 0건 검색어·검색 뒤 재검색 쌍에서 후보를 뽑아 사람이 승인하는 사전 마이닝이 필요하다(구성도의 점선).',
            '시뮬레이터가 만드는 입력 변형이 이 사전과 같은 목록에서 나와, 사전 밖 표현(오타·새 줄임말)에 대한 성능은 이 데이터로 잴 수 없다.',
          ]}
        />
        </Fold>
      </Block>
    </>
  )
}

/* ───────────── 로그·테이블 ───────────── */

interface RefData {
  sample_date: string
  rows: { search_log: number; search_click_log: number }
  search_log: {
    request_id: string
    requested_at: string
    query_raw: string
    query_intent: string
    ranker_version: string
    results_count: number
    results_top3: [number, string, number][]
    latency_ms: number
  }[]
  search_click_log: { request_id: string; clicked_at: string; position: string; item_type: string; item_id: string }[]
  click_model: {
    top_n: number
    examine: number[]
    attract: Record<string, number>
    noise: Record<string, number>
    floor: Record<string, number>
    latency_median: Record<string, number>
  }
}

const kst = (ts: string) => {
  const d = new Date(new Date(ts).getTime() + 9 * 3600e3)
  return d.toISOString().slice(0, 19).replace('T', ' ')
}

const TABLES: [string, string, string][] = [
  ['raw', 'search_log', '검색 요청 1건 = 1행. 검색어 원문·의도·랭킹 버전·결과 수·상위 10 결과(ARRAY)·응답 시간'],
  ['raw', 'search_click_log', '검색 결과 클릭 1건 = 1행. 요청 id·클릭 시각·순위·후보'],
  ['raw', 'db_applications · db_payments', '신청·결제(검색 세션 신청 전환의 분자)'],
  ['raw', 'eval_*', '평가자 라벨링 원장(배치·과제·라벨)'],
  ['raw', 'ml_query_parse', '검색어별 해석 결과(정식 이름·의도·규칙)'],
  ['raw', 'ml_ranker_scores · ml_ranker_features', '(검색어, 후보) 쌍별 모델 점수·피처 값'],
  ['staging', 'int_search_request', '검색 요청 + 첫 클릭·0건 여부를 붙인 요청 단위 표'],
  ['staging', 'int_ranker_train_pair', '학습 쌍: 검색어 × 후보 × 정답 등급(라벨 평균 반올림)'],
  ['staging', 'int_eval_label', '라벨 정제(정답셋 대조·평가자 합의)'],
  ['staging', 'dim_venue · dim_event · fct_order', '공간·행사 원장, 신청 주문(인기 피처의 원천)'],
  ['marts', 'agg_search_daily', '일별 검색 수·0건·클릭 검색(성공률)'],
  ['marts', 'lst_search_query_daily', '검색어 × 일 집계(실패 검색어 찾기)'],
  ['marts', 'exp_search_ranker_request', 'A/B 요청 단위 표(배정·성공·0건·전환)'],
  ['marts', 'ml_ranker_pair_eval · ml_ranker_query_eval · ml_ranker_feature', '순위 모델 쌍별·검색어별 평가, 피처 중요도'],
]

export function LogRef() {
  const l = useJson<RefData>('search_reference.json')
  return <Wait l={l}>{() => <Logs d={(l as { value: RefData }).value} />}</Wait>
}

function Logs({ d }: { d: RefData }) {
  return (
    <>
      <Block title="raw.search_log 예시 행">
        <Para>
          A/B 첫날({d.sample_date}, KST) 요청 중 기존 랭킹(v1)이 0건을 준 요청과 새 랭킹(v2)에서 클릭이 난 요청을 규칙으로 골랐다(ranker/export_reference.py). 전체{' '}
          {num(d.rows.search_log)}행.
        </Para>
        <SideTable
          heads={['request_id', '요청 시각(KST)', 'query_raw', 'query_intent', 'ranker_version', 'results_count', '상위 3 결과 (순위·종류·id)', 'latency_ms']}
          rows={d.search_log.map((r) => [
            <Mono>{r.request_id}</Mono>,
            <span className="tnum">{kst(r.requested_at)}</span>,
            r.query_raw,
            QUERY_INTENT[r.query_intent] ?? r.query_intent,
            r.ranker_version,
            <span className="tnum">{num(r.results_count)}</span>,
            r.results_top3.length ? <Mono>{r.results_top3.map(([p, t, id]) => `${p}·${t}·${id}`).join('  ')}</Mono> : '—',
            <span className="tnum">{r.latency_ms}</span>,
          ])}
        />
      </Block>
      <Block title="raw.search_click_log 예시 행">
        <Para>위 요청들에 붙은 클릭. 요청 id 로 search_log 와 잇는다. 전체 {num(d.rows.search_click_log)}행. 클릭이 하나라도 있으면 검색 성공이다.</Para>
        <SideTable
          heads={['request_id', '클릭 시각(KST)', 'position', 'item_type', 'item_id']}
          rows={d.search_click_log.map((r) => [<Mono>{r.request_id}</Mono>, <span className="tnum">{kst(r.clicked_at)}</span>, r.position, r.item_type, r.item_id])}
        />
      </Block>
      <Block title="BigQuery 테이블 목록">
        <SideTable heads={['데이터셋', '테이블', '내용']} rows={TABLES.map(([ds, t, x]) => [ds, <Mono>{t}</Mono>, x])} />
        <Para>흐름: raw(원본 로그·원장) → staging(정제·조인) → marts(보고서가 읽는 집계). 보고서 각 단계의 ‘데이터셋 구성’ 칸에 쓰는 테이블과 재현 SQL 이 있다.</Para>
      </Block>
    </>
  )
}

/* ───────────── 피처 ───────────── */

export function FeatureRef({ features }: { features: RankerFeature[] }) {
  const feats = [...features].sort((a, b) => b.gain_share - a.gain_share)
  const version = features[0]?.model_version ?? '—'
  const groups = Object.keys(GROUP_LABEL)
    .map((g) => ({ g, v: features.filter((f) => f.feature_group === g).reduce((a, f) => a + f.gain_share, 0) }))
    .sort((a, b) => b.v - a.v)
  return (
    <>
      <Block title="피처란">
        <Para>
          피처는 (검색어, 후보) 한 쌍을 숫자로 바꾼 칸이다. 모델은 이 칸들만 보고 점수를 매기고, 점수 높은 순으로 상위 10개를 보여 준다. 예를 들어 ‘이태원·한남’ 검색에서 한 공간은
          [상권 일치 1, 상권 거리 0.70km, 인기 4.11, …] 같은 줄 하나가 된다.
        </Para>
      </Block>
      <Block title="피처 14개">
        <Card title="순위 모델 피처" meta={`중요도 = 최종 모델 분할 이득 비중 · ${version}`}>
          <SideTable
            heads={['피처', '뜻', '계산', '예시 값', '중요도']}
            rows={feats.map((f) => {
              const d = FEATURE_DOC[f.feature] ?? ['', '', '']
              return [`${FEATURE_LABEL[f.feature] ?? f.feature} (${f.feature})`, d[0], d[1], d[2], pct(f.gain_share)]
            })}
          />
        </Card>
      </Block>
      <Block title="묶음별 중요도">
        <Para>의도·속성 일치가 순서를 정하고, 인기는 같은 등급 안의 순서를 정한다.</Para>
        <SideTable heads={['묶음', '중요도 합']} rows={groups.map(({ g, v }) => [GROUP_LABEL[g], pct(v)])} />
        <Fold>
        <Para>
          검색 의도와 후보가 맞는지(일치 피처)가 순서를 정하고, 인기는 같은 등급 안의 순서를 정한다. 노출 순위와 클릭은 넣지 않았다(기존 랭킹이 만든 순서를 그대로 배우지 않도록). 계산
          코드는{' '}
          <a className="text-accent hover:underline" href={`${REPO}/blob/main/ranker/features.py`} target="_blank" rel="noreferrer">
            <Mono>ranker/features.py</Mono>
          </a>
          , 값은 <Mono>raw.ml_ranker_features</Mono>.
        </Para>
        </Fold>
      </Block>
    </>
  )
}

/* ───────────── 클릭 모델 ───────────── */

export function ClickRef() {
  const l = useJson<RefData>('search_reference.json')
  return <Wait l={l}>{() => <Click c={(l as { value: RefData }).value.click_model} />}</Wait>
}

function Click({ c }: { c: RefData['click_model'] }) {
  const grades = Object.keys(c.attract).sort((a, b) => Number(b) - Number(a))
  return (
    <>
      <Block title="무엇인가">
        <Para>합성 로그의 클릭을 정한 손 가정이다: 위에서부터 보고(확인 확률), 관련 있으면 누른다(클릭 확률). 실제 로그로 보정하지 않았다.</Para>
        <Fold>
        <Para>
          Placewave 의 검색 로그는 실제 사용자가 아니라 생성기가 만든 합성 데이터다. 사용자가 결과를 누르는지는 이 클릭 모델(계단식, cascade)로 정했다: 위에서부터 결과를 하나씩
          보고(확인 확률), 본 결과가 관련 있으면 누른다(클릭 확률). 그래서 A/B 의 검색 성공률은 ‘정렬이 관련 결과를 얼마나 위로 올렸나’를 이 가정 아래에서 잰 값이다.
        </Para>
        <Spec
          items={[
            ['코드', <a className="text-accent hover:underline" href={`${REPO}/blob/main/generator/search_engine.py`} target="_blank" rel="noreferrer"><Mono>generator/search_engine.py</Mono> EXAMINE · ATTRACT · NOISE</a>],
            ['한 결과를 누를 확률', '그 순위의 확인 확률 × 그 결과 참 관련도의 클릭 확률'],
            ['검색 성공', '상위 결과 중 하나라도 누르면 성공. 결과 0건이면 실패'],
          ]}
        />
        </Fold>
      </Block>
      <Block title="순위별 확인 확률 × 등급별 클릭 확률">
        <SideTable
          heads={['순위', '확인 확률', ...grades.map((g) => `등급 ${g} 누를 확률`)]}
          rows={c.examine.map((e, i) => [`${i + 1}위`, pct(e), ...grades.map((g) => pct(e * c.attract[g], 1))])}
        />
        <Para>
          클릭 확률(확인했을 때): {grades.map((g) => `등급 ${g} ${pct(c.attract[g], 0)}`).join(' · ')}. 확인 확률은 1위 {pct(c.examine[0], 0)}에서 한 칸 내려갈 때마다 15%씩 준다.
        </Para>
      </Block>
      <Block title="랭킹 버전별 정렬 가정">
        <SideTable
          heads={['랭킹', '정렬 점수 잡음(등급 단위)', '검색에 걸리는 최소 등급', '응답 시간 중앙값']}
          rows={Object.keys(c.noise).map((v) => [v === 'v1' ? '기존(v1)' : '새(v2)', dec(c.noise[v], 1), c.floor[v], `${num(c.latency_median[v])}ms`])}
        />
      </Block>
      <Block title="한계">
        <Para>숫자는 보정 안 된 가정이고, 포트폴리오 A/B 의 새 랭킹은 학습 모델이 아닌 생성기 흉내였다.</Para>
        <Fold>
        <Bullets
          items={[
            '확률 숫자는 손으로 정한 가정이고 실제 로그로 보정하지 않았다. 실서비스라면 결과 순서를 일부 섞는 실험으로 순위 편향을 재고, DBN 같은 클릭 모델을 로그에 맞춘다.',
            '포트폴리오 A/B 의 새 랭킹은 학습한 모델이 아니라 ‘참 관련도 + 잡음’으로 정렬한 생성기 흉내였다. 학습 모델을 그대로 꽂아 다시 돌린 결과는 순위 모델 보고서와 ranker/README §9 에 있다.',
          ]}
        />
        </Fold>
      </Block>
    </>
  )
}
