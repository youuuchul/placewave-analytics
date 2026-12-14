import { useEffect, useMemo, useState } from 'react'
import { dec, num } from '../lib/format'
import { QUERY_INTENT, S } from '../lib/labels'
import { buildEngine, type DemoBundle, type Engine, type Hit, type Intent, type Rule, type Side } from '../lib/searchDemo'
import { Card } from '../components/ui'
import { TONE } from './Frame'

const BASE = `${import.meta.env.BASE_URL}demo/`
const TIMEOUT_MS = 8000

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; engine: Engine }

async function load(): Promise<Engine> {
  const get = async (file: string) => {
    const r = await fetch(BASE + file, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!r.ok) throw new Error(`${file} ${r.status}`)
    return r
  }
  const bundle = await get('search_demo.json').then((r) => r.json() as Promise<DemoBundle>)
  const [model, ...folds] = await Promise.all(['model.txt', ...Array.from({ length: bundle.folds }, (_, k) => `fold_${k}.txt`)].map((f) => get(f).then((r) => r.text())))
  return buildEngine(bundle, model, folds)
}

/** 해석 규칙 이름(ranker/query.py QueryParser.explain) */
const RULE_LABEL: Record<Rule, string> = {
  canonical: '정식 이름 그대로',
  synonym: '동의어 사전',
  region_part: '상권의 한 동네 이름',
  full_name: '공간 전체 상호',
  prefix: '공간명 앞부분(2글자 이상)',
  none: '해석 못 함',
}

/** 정답 등급의 참 규칙(generator/search_engine.py Catalog.grades). 라벨은 이 등급을 평가자 3명이 잡음과 함께 매긴 값의 평균 반올림 */
const GRADE_RULE: Record<Exclude<Intent, 'other'>, string> = {
  region: '상권 검색: 그 상권 소속 3 · 상권 중심 2.5km 안 2 · 5km 안 1 · 그 밖 0 (행사는 개최 공간 등급)',
  genre: '장르 검색: 같은 장르 3 · 이웃 장르 2 · 분위기가 맞는 공간 유형 1 · 그 밖 0 (행사는 개최 공간 등급)',
  event_type: '행사 유형 검색: 같은 유형 행사 3 · 비슷한 유형 행사 2 · 그 유형을 연 공간 2 · 맞는 공간 유형 1',
  venue_name: '공간명 검색: 그 공간 3 · 그 공간의 행사 2 · 같은 상권·장르 공간 1 · 그 밖 0',
}

/** 결과 하나가 그 자리에 온 이유: 모델에 들어간 일치 피처 값을 말로 옮긴 것 */
function reason(h: Hit, intent: Intent): string {
  const w = h.why
  const pop = `신청 ${num(w.popularity)}건`
  if (intent === 'region') return [w.region_match ? `${w.region} 소속` : `${w.region}(다른 상권)`, w.dist_km == null ? null : `중심에서 ${dec(w.dist_km, 1)}km`, pop].filter(Boolean).join(' · ')
  if (intent === 'genre') return `${w.genre_match ? '장르 일치' : '장르 다름'} · ${pop}`
  if (intent === 'event_type') return `${w.event_type_match ? '행사 유형 일치' : w.host_has_event_type ? '이 유형 행사를 연 공간' : '유형 다름'} · ${pop}`
  if (intent === 'venue_name') return `${w.name_match ? '검색한 공간' : w.named_area_genre ? '검색한 공간과 같은 상권·장르' : '관련 약함'} · ${pop}`
  return pop
}

/** 결과 속 라벨이 한 등급에 몰린 정도. 0.9 이상이면 이 검색어의 NDCG 는 순서 품질을 거의 가리지 못한다 */
const SKEW = 0.9
const skewed = (s: Side) => s.labeled > 0 && Math.max(...s.grades) / s.labeled >= SKEW

/** 입력 데이터와 모델 파일을 받아 엔진을 만든다. 실패하면 error, try 를 올리면 다시 받는다. */
function useEngine(): [Load, () => void] {
  const [l, setL] = useState<Load>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setL({ state: 'loading' })
    load().then(
      (engine) => live && setL({ state: 'ready', engine }),
      () => live && setL({ state: 'error' }),
    )
    return () => {
      live = false
    }
  }, [attempt])
  return [l, () => setAttempt((x) => x + 1)]
}

function Grade({ g }: { g: number }) {
  return (
    <span
      aria-label={`정답 등급 ${g}`}
      className="tnum inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium"
      style={{ borderColor: g >= 2 ? TONE.good : 'var(--axis)', color: g >= 2 ? TONE.good : TONE.muted }}
    >
      {g}
    </span>
  )
}

function Row({ rank, h, intent, scored }: { rank: number; h: Hit; intent: Intent; scored: boolean }) {
  return (
    <li className="flex items-center gap-3 border-b border-line py-1.5 last:border-b-0">
      <span className="tnum w-5 shrink-0 text-right text-xs text-muted">{rank}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] text-ink">{h.name}</span>
        <span className="truncate text-xs text-muted">
          {h.genre} · {h.event_type ?? h.venue_type}
        </span>
        <span className="truncate text-xs text-ink2" data-why>
          {reason(h, intent)}
          {scored && h.score != null ? ` · 점수 ${dec(h.score, 2)}` : ''}
        </span>
      </span>
      {h.label != null && <Grade g={h.label} />}
    </li>
  )
}

function Column({
  side,
  title,
  sub,
  color,
  empty,
  name,
  intent,
}: {
  side: Side
  title: string
  sub: string
  color: string
  empty: string
  name: 'before' | 'after'
  intent: Intent
}) {
  return (
    <section className="flex min-w-0 flex-col rounded-xl border border-line p-3 sm:p-4" data-side={name}>
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
          {title}
        </h3>
        <span className="tnum text-xs text-ink2">
          <span data-count style={side.count ? undefined : { color: TONE.bad }}>
            결과 {num(side.count)}건
          </span>
          {' · NDCG@10 '}
          <span data-ndcg>{side.ndcg == null ? '—' : dec(side.ndcg, 3)}</span>
        </span>
        <p className="w-full text-xs text-muted">{sub}</p>
        {side.count > 0 && (
          <p className="tnum w-full text-xs text-muted" data-labeled>
            라벨 있는 결과 {num(side.labeled)}건
            {side.labeled > 0 && ` (등급 3·2·1·0 = ${[3, 2, 1, 0].map((g) => num(side.grades[g])).join(' · ')})`}
            {skewed(side) && <span style={{ color: TONE.bad }}> · 거의 한 등급이라 이 NDCG 는 순서 차이를 가리지 못함</span>}
          </p>
        )}
      </header>
      {side.top.length ? (
        <ol className="flex flex-col">
          {side.top.map((h, i) => (
            <Row key={`${h.item_type}:${h.item_id}`} rank={i + 1} h={h} intent={intent} scored={name === 'after'} />
          ))}
        </ol>
      ) : (
        <p className="flex min-h-24 items-center justify-center text-[13px] text-muted">{empty}</p>
      )}
    </section>
  )
}

/** 검색어 하나를 기존 랭킹과 새 랭킹으로 돌려 나란히 보여 준다. 결과는 저장된 값이 아니라 입력할 때마다 계산한다. */
export default function SearchCompare({ q, setQ }: { q: string; setQ: (q: string) => void }) {
  const [l, retry] = useEngine()
  const engine = l.state === 'ready' ? l.engine : null
  const examples = [...(engine?.bundle.examples ?? []), ...(engine?.bundle.worse ? [engine.bundle.worse] : [])]
  const [typed, setTyped] = useState(q !== '')
  const query = typed ? q : (examples[0]?.q ?? '')
  const change = (v: string) => {
    setTyped(true)
    setQ(v)
  }
  const res = useMemo(() => (engine && query.trim() ? engine.search(query) : null), [engine, query])
  const version = engine?.bundle.model_version

  return (
    <Card title="검색어별 비교" meta={`합성 데이터 · 오프라인 학습 모델${version ? ` · ${version}` : ''}`}>
      {l.state === 'loading' && <div data-pending="loading" className="block h-[320px] w-full animate-pulse rounded-md bg-wash" />}
      {l.state === 'error' && (
        <div data-pending="error" className="flex min-h-24 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          <span>검색을 불러오지 못함</span>
          <button type="button" onClick={retry} className="rounded border border-line px-1.5 text-xs leading-5 text-ink2 hover:text-ink">
            다시 시도
          </button>
        </div>
      )}
      {engine && (
        <div className="flex flex-col gap-3" data-search-compare={version}>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="검색어"
              value={query}
              onChange={(e) => change(e.target.value)}
              className="ctl h-8 w-56 rounded-lg border-0 bg-wash px-2.5 text-[13px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            <div className="flex flex-wrap items-center gap-1">
              {examples.map((ex) => {
                const on = ex.q === query
                return (
                  <button
                    key={ex.q}
                    type="button"
                    aria-pressed={on}
                    onClick={() => change(ex.q)}
                    className={`h-7 whitespace-nowrap rounded-md px-2.5 text-[13px] transition-colors ${
                      on ? 'bg-surface font-semibold text-ink shadow-[0_0_0_1px_var(--ring)]' : 'bg-wash text-ink2 hover:text-ink'
                    }`}
                  >
                    {ex.q}
                    {ex.kind === 'worse' && <span className="ml-1 text-xs" style={{ color: TONE.bad }}>나빠진 예</span>}
                  </button>
                )
              })}
            </div>
          </div>
          {res && (
            <>
              <p className="text-[13px] text-ink2" data-resolve>
                해석: ‘{res.q.trim()}’ → <span data-rule>{RULE_LABEL[res.rule]}</span> →{' '}
                {res.term ? (
                  <>
                    <span className="font-medium text-ink">{res.term}</span> ({QUERY_INTENT[res.intent]})
                  </>
                ) : (
                  <span style={{ color: TONE.bad }}>{QUERY_INTENT.other} · 결과 0건</span>
                )}
              </p>
              <div className="grid gap-4 md:grid-cols-2">
                <Column
                  name="before"
                  intent={res.intent}
                  side={res.before}
                  title="전 · 기존 랭킹(v1)"
                  sub="입력이 정식 이름과 글자까지 같을 때만 결과 · 인기(7/6 전 신청 수)순"
                  color="var(--axis)"
                  empty="정식 이름과 글자가 달라 찾지 못함"
                />
                <Column
                  name="after"
                  intent={res.intent}
                  side={res.after}
                  title="후 · 새 랭킹(v2)"
                  sub={`해석(정규화 → 동의어 사전 → 동네 이름 → 공간명 앞부분) 뒤 LightGBM 점수순 · ${
                    res.held_out_fold == null
                      ? '채점 모델: 최종 모델(이 검색어는 라벨이 없어 NDCG 없음)'
                      : `채점 모델: 이 검색어를 학습에서 뺀 교차 검증 묶음 ${res.held_out_fold} 모델`
                  }`}
                  color={S(1)}
                  empty="사전에 없는 입력이라 해석하지 못함"
                />
              </div>
              <div className="flex flex-col gap-1 text-xs text-muted" data-grade-rule>
                <p>
                  원 숫자 = 정답 등급(0~3). 평가자 3명이 매긴 등급의 평균을 반올림한 사람 라벨(합성)이고, 7/6 전 라벨만 쓴다. 라벨은 검색어마다 일부 후보에만 있다.
                </p>
                {res.intent !== 'other' && <p>등급 기준 · {GRADE_RULE[res.intent]}</p>}
                <p>
                  NDCG@10 = 이 검색어 하나에서, 결과에 든 라벨 후보를 화면 순서대로 놓고 잰 값(이득 2^등급 − 1). 새 랭킹은 이 검색어를 학습에 쓰지 않은 모델로 잰다.
                  결과 안 이유 줄은 모델에 들어간 일치 피처 값을 말로 옮긴 것이다.
                </p>
                <p>
                  알아듣는 입력: 장르 {engine.bundle.genres.length}개 · 행사 유형 {engine.bundle.event_types.length}개 · 상권 {engine.bundle.regions.length}곳의 정식 이름과 동의어{' '}
                  {Object.values(engine.bundle.synonyms.genre).flat().length + Object.values(engine.bundle.synonyms.event_type).flat().length}개, 상권의 동네 이름, 공간 상호·첫 단어·앞부분.
                  못 알아듣는 입력: 오타, 사전 밖 낱말, ‘홍대 재즈’ 같은 조합, ‘조용한 바’ 같은 묘사(전부 결과 0건).
                </p>
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  )
}
