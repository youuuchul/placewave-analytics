import { useEffect, useMemo, useState } from 'react'
import { dec, num } from '../lib/format'
import { QUERY_INTENT, S } from '../lib/labels'
import { buildEngine, type DemoBundle, type Engine, type Hit, type Side } from '../lib/searchDemo'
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
  const [bundle, model] = await Promise.all([get('search_demo.json').then((r) => r.json() as Promise<DemoBundle>), get('model.txt').then((r) => r.text())])
  return buildEngine(bundle, model)
}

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

function Row({ rank, h }: { rank: number; h: Hit }) {
  return (
    <li className="flex items-center gap-3 border-b border-line py-1.5 last:border-b-0">
      <span className="tnum w-5 shrink-0 text-right text-xs text-muted">{rank}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] text-ink">{h.name}</span>
        <span className="truncate text-xs text-muted">
          {h.genre} · {h.event_type ?? h.venue_type}
        </span>
      </span>
      {h.label != null && <Grade g={h.label} />}
    </li>
  )
}

function Column({ side, title, color, empty, name }: { side: Side; title: string; color: string; empty: string; name: 'before' | 'after' }) {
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
      </header>
      {side.top.length ? (
        <ol className="flex flex-col">
          {side.top.map((h, i) => (
            <Row key={`${h.item_type}:${h.item_id}`} rank={i + 1} h={h} />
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
  const examples = engine?.bundle.examples ?? []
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
                  </button>
                )
              })}
            </div>
          </div>
          {res && (
            <>
              <p className="text-[13px] text-ink2" data-resolve>
                해석: ‘{res.q.trim()}’ →{' '}
                {res.term ? (
                  <>
                    <span className="font-medium text-ink">{res.term}</span> ({QUERY_INTENT[res.intent]})
                  </>
                ) : (
                  <span style={{ color: TONE.bad }}>{QUERY_INTENT.other}</span>
                )}
              </p>
              <div className="grid gap-4 md:grid-cols-2">
                <Column name="before" side={res.before} title="기존 랭킹 · 키워드 일치" color="var(--axis)" empty="정식 이름과 글자가 달라 찾지 못함" />
                <Column name="after" side={res.after} title="새 랭킹 · 해석 + 순위 모델" color={S(1)} empty="사전에 없는 입력이라 해석하지 못함" />
              </div>
              <p className="text-xs text-muted">원 숫자 = 정답 등급(0~3, 학습에 쓴 라벨) · NDCG@10 = 검색어 하나, 라벨 있는 후보의 순서 기준</p>
            </>
          )}
        </div>
      )}
    </Card>
  )
}
