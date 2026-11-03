import { useMemo } from 'react'
import { inRange, sum } from '../lib/agg'
import { md } from '../lib/date'
import { queryStats, SEARCH_KEYS, success, zeroRate } from '../lib/experiments'
import { num, pct } from '../lib/format'
import { PURPOSE, QUERY_INTENT, REQUESTER, S } from '../lib/labels'
import type { Data, DailyQuery, DailySearch, EvalQueryBatch, WeeklyBatch } from '../lib/types'
import { TimeChart } from '../components/charts'
import { Card, Legend } from '../components/ui'
import { riskIds, status, teamPace } from '../tabs/EvalOps'
import { Block, Bullets, DashLinks, Dataset, Para, SideTable, Spec, type Cell } from './Frame'

const FROM = '2026-08-29'
const TO = '2026-09-14'
const PHASES = [
  { label: '회귀 전 (8/29~8/31)', from: '2026-08-29', to: '2026-08-31' },
  { label: '회귀 중 (9/1~9/4)', from: '2026-09-01', to: '2026-09-04' },
  { label: '핫픽스 후 (9/5~9/8)', from: '2026-09-05', to: '2026-09-08' },
]
const WEEK = '2026-09-01'
const WEEK_END = '2026-09-07'
const BATCH_WEEK = '2026-09-07'
const PREV_FROM = '2026-08-25'
const PREV_TO = '2026-08-31'
const BUG_FROM = '2026-09-01'
const BUG_TO = '2026-09-04'
const REG_BATCH = '2026-09-08'
const BASE_FROM = '2026-08-17'
const BASE_TO = '2026-08-31'
const region = (r: { query_intent: string }) => r.query_intent === 'region'

const top3 = (rows: EvalQueryBatch[]) => {
  const n = rows.reduce((a, r) => a + r.top3_tasks, 0)
  const rel = rows.reduce((a, r) => a + r.top3_relevant_tasks, 0)
  return { n, rel, rate: n ? rel / n : null }
}

export default function I1({
  data,
  search,
  queries,
  labeled,
}: {
  data: Data
  search: DailySearch[]
  queries: DailyQuery[]
  labeled: EvalQueryBatch[]
}) {
  const win = useMemo(() => inRange(search, FROM, TO), [search])
  const days = [...new Set(win.map((r) => r.kst_date))].sort()
  const trend = days.map((d) => {
    const day = win.filter((r) => r.kst_date === d)
    return { date: d, all: zeroRate(sum(day, [...SEARCH_KEYS])), region: zeroRate(sum(day.filter(region), [...SEARCH_KEYS])) }
  })
  const marks = [
    { x: '2026-09-01', label: '재색인' },
    { x: '2026-09-05', label: '핫픽스' },
  ]
  const phase = PHASES.map((p) => {
    const rows = inRange(win, p.from, p.to)
    const all = sum(rows, [...SEARCH_KEYS])
    const reg = sum(rows.filter(region), [...SEARCH_KEYS])
    const rest = sum(rows.filter((r) => !region(r)), [...SEARCH_KEYS])
    return { all, reg, rest }
  })
  const failed = useMemo(() => queryStats(queries, WEEK, WEEK_END).filter((q) => q.failed), [queries])
  const batches = ((data.lst_eval_batch_weekly ?? []) as WeeklyBatch[]).filter((b) => b.week_start === BATCH_WEEK)
  const risk = riskIds(batches, teamPace(data, BATCH_WEEK))
  const atRisk = batches.filter((b) => risk.has(b.batch_id))

  const range = (from: string, to: string) => {
    const v = trend.filter((t) => t.date >= from && t.date <= to).flatMap((t) => (t.all == null ? [] : [t.all]))
    return v.length ? `${pct(Math.min(...v))}~${pct(Math.max(...v))}` : '—'
  }
  const dayZero = (d: string) => zeroRate(sum(search.filter((r) => r.kst_date === d), [...SEARCH_KEYS]))
  const prev = [...new Set(inRange(search, PREV_FROM, PREV_TO).map((r) => r.kst_date))].flatMap((d) => {
    const v = dayZero(d)
    return v == null ? [] : [v]
  })
  const prevRange = prev.length ? `${pct(Math.min(...prev))}~${pct(Math.max(...prev))}` : '—'
  const firstDay = dayZero(BUG_FROM)
  const dailyFailed = [...new Set(inRange(queries, BUG_FROM, BUG_TO).map((r) => r.kst_date))]
    .sort()
    .map((d) => ({ d, n: queryStats(queries, d, d).filter((q) => q.failed).length }))
    .filter((x) => x.n > 0)

  const reg = labeled.filter((r) => r.requester === 'search' && r.purpose === 'adhoc' && r.created_date === REG_BATCH)
  const regHead = reg.filter((r) => r.query_source === 'head')
  const regFailed = reg.filter((r) => r.query_source === 'failed')
  const headSet = new Set(regHead.map((r) => r.query_norm))
  const baseIds = [
    ...new Set(
      labeled
        .filter((r) => r.requester === 'search' && r.purpose === 'train' && r.created_date >= BASE_FROM && r.created_date <= BASE_TO)
        .map((r) => r.batch_id),
    ),
  ].sort()
  const base = baseIds.map((id) => {
    const rows = labeled.filter((r) => r.batch_id === id && headSet.has(r.query_norm))
    return { id, date: rows[0]?.created_date ?? '', queries: new Set(rows.map((r) => r.query_norm)).size, ...top3(rows) }
  })
  const regH = top3(regHead)
  const regF = top3(regFailed)
  const baseRates = base.flatMap((b) => (b.rate == null ? [] : [b.rate]))
  const baseRange = baseRates.length ? `${pct(Math.min(...baseRates))}~${pct(Math.max(...baseRates))}` : '—'
  const regId = reg[0]?.batch_id ?? '—'
  const verifyRows: Cell[][] = [
    ...base.map((b) => [`${b.id} · ${md(b.date)} 정기`, `상위 ${num(b.queries)}개`, num(b.n), num(b.rel), b.rate == null ? '—' : pct(b.rate)]),
    [`${regId} · ${md(REG_BATCH)} 회귀 검증`, `상위 ${num(headSet.size)}개`, num(regH.n), num(regH.rel), regH.rate == null ? '—' : pct(regH.rate)],
    [`${regId} · ${md(REG_BATCH)} 회귀 검증`, `실패 ${num(new Set(regFailed.map((r) => r.query_norm)).size)}개`, num(regF.n), num(regF.rel), regF.rate == null ? '—' : pct(regF.rate)],
  ]

  const failedRegion = failed.filter((q) => region(q.q)).length
  const failedIn = failed.filter((q) => q.evalDate)
  const evalDays = [...new Set(failedIn.map((q) => q.evalDate!))].sort().map(md)
  const [before, during, after] = phase

  const table: Cell[][] = days.flatMap((d) => {
    const day = win.filter((r) => r.kst_date === d)
    return (
      [
        ['전체', day],
        ['상권 검색어', day.filter(region)],
      ] as const
    ).map(([k, rows]) => {
      const t = sum([...rows], [...SEARCH_KEYS])
      return [d, k, t.searches, t.zero_result_searches, pct(zeroRate(t))]
    })
  })

  return (
    <>
      <Block title="배경·질문">
        <Para>
          9월 1일 가을 캠페인을 앞두고 검색 색인을 다시 만들었다. 색인 설정을 새로 짜면서 상권 이름의 구분자(·)를 공백으로 바꾸던 정규화 규칙을 옮기지
          않았고, 배포 전 점검 검색어에 구분자가 든 입력이 없어 걸리지 않았다. 그날부터 ‘홍대·합정·연남’ 같은 상권 검색어의 결과가 0건으로 나왔다.
          질문은 네 가지다. 어떻게 알아챘는지, 무엇이 얼마나 나빠졌다가 돌아왔는지, 고친 뒤 검색 결과의 품질도 돌아왔는지, 대응에 든 비용은 무엇인지.
        </Para>
      </Block>

      <Block title="무엇이 바뀌었나">
        <SideTable
          heads={['지표', ...PHASES.map((p) => p.label)]}
          rows={[
            ['검색 수', ...phase.map((p) => num(p.all.searches))],
            ['결과 0건 비율 · 전체', ...phase.map((p) => pct(zeroRate(p.all)))],
            ['결과 0건 비율 · 상권 검색어', ...phase.map((p) => pct(zeroRate(p.reg)))],
            ['결과 0건 비율 · 상권 외', ...phase.map((p) => pct(zeroRate(p.rest)))],
            ['검색 성공률 · 전체', ...phase.map((p) => pct(success(p.all)))],
            ['검색 성공률 · 상권 검색어', ...phase.map((p) => pct(success(p.reg)))],
          ]}
        />
      </Block>

      <Block title="설계">
        <Spec
          items={[
            ['감지 규칙', '검색 탭의 일별 결과 0건 비율 추이와 실패 검색어(기간 안 검색 20건 이상, 결과 0건 비율 30% 이상). 새 랭킹 전체 적용(7/27) 뒤로는 주 단위 실패 검색어가 0개였다'],
            ['감지 시점', `9/2 아침 일별 추이에서 9/1 결과 0건 비율이 직전 7일(${md(PREV_FROM)}~${md(PREV_TO)}) 범위를 벗어난 것을 확인했다`],
            ['원인 좁히기', '의도 유형별로 나눠 0건 증가가 구분자가 든 상권 검색어에 몰렸는지 본다'],
            ['대응', '9/5 핫픽스(구분자 정규화 규칙 복원) · 9/7 주간 학습 배치에 실패 검색어 편입 · 9/8 회귀 검증 긴급 배치(480과제, 마감 4일, 우선순위 1) · 재색인 배포 전 점검 검색어에 구분자가 든 상권 검색어 추가'],
            [
              '회귀 검증',
              '결과 0건 비율이 돌아온 것은 결과가 나온다는 것까지다. 나온 결과가 맞는지는 회귀 주 실패 검색어와 상위 검색어의 노출 결과에 라벨을 붙여 본다. 지표는 상위 3위 관련 비율(노출 순위 1~3 과제 중 평가자 최종 등급 평균을 반올림해 2 이상인 비율). 기준은 같은 상위 검색어의 회귀 전 정기 학습 배치(8/17 · 8/24 · 8/31)',
            ],
            [
              '비용 측정',
              '마감 위험 규칙: 진행 중 배치를 우선순위 → 생성일 순으로 줄 세워, 앞 배치까지 남은 과제 누적을 팀 처리량(최근 14일 완료 과제 ÷ 14)으로 나눈 일수가 마감까지 남은 일수보다 길면 위험(라벨링 운영 대시보드와 같은 규칙)',
            ],
            ['비교 구간', '회귀 전 8/29~8/31 · 회귀 중 9/1~9/4 · 핫픽스 후 9/5~9/8. 대조군 없는 전후 비교다'],
          ]}
        />
      </Block>

      <Block title="결과">
        <Card
          title="결과 0건 비율"
          meta={`일별 · ${md(FROM)}~${md(TO)}`}
          right={
            <Legend
              items={[
                { label: '전체', color: S(1), kind: 'line' },
                { label: '상권 검색어', color: S(4), kind: 'line' },
              ]}
            />
          }
        >
          <TimeChart
            data={trend}
            kind="line"
            series={[
              { key: 'all', label: '전체', color: S(1) },
              { key: 'region', label: '상권 검색어', color: S(4) },
            ]}
            yFormat={(v) => pct(v, 0)}
            valueFormat={(v) => pct(v)}
            marks={marks}
            decimals
          />
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="회귀 주 실패 검색어" meta={`${md(WEEK)}~${md(WEEK_END)} · ${failed.length}개`}>
            <SideTable
              heads={['검색어', '의도', '검색 수', '결과 0건', '평가 편입일']}
              rows={[...failed]
                .sort((x, y) => y.zero / y.searches - x.zero / x.searches)
                .map((q) => [
                  q.q.query_norm,
                  QUERY_INTENT[q.q.query_intent] ?? q.q.query_intent,
                  num(q.searches),
                  pct(q.zero / q.searches),
                  q.evalDate ? md(q.evalDate) : '—',
                ])}
            />
          </Card>
          <Card title="회귀 검증 결과" meta="상위 3위 관련 비율 · 같은 상위 검색어 기준">
            <SideTable heads={['배치', '검색어', '상위 3위 과제', '관련', '관련 비율']} rows={verifyRows} />
          </Card>
          <Card title="대응 주 배치" meta={`${md(BATCH_WEEK)} 주 · 마감 위험 ${atRisk.length}개`}>
            <SideTable
              heads={['배치', '요청 · 목적', '마감', '목표', '완료', '상태']}
              rows={[...batches]
                .sort((x, y) => x.priority - y.priority || x.created_date.localeCompare(y.created_date))
                .map((b) => {
                  const st = status(b, risk)
                  return [
                    b.batch_id,
                    `${REQUESTER[b.requester] ?? b.requester} · ${PURPOSE[b.purpose] ?? b.purpose}`,
                    md(b.due_date),
                    num(b.target_tasks),
                    num(b.done_tasks),
                    <span style={{ color: st.color }}>{st.text}</span>,
                  ]
                })}
            />
          </Card>
        </div>
      </Block>

      <Block title="해석">
        <Bullets
          items={[
            `감지: 9/1 하루 결과 0건 비율 ${pct(firstDay)}는 직전 7일 ${prevRange}를 크게 벗어나 다음 날 아침 일별 추이에서 바로 보였다. 실패 검색어 규칙은 검색어별 하루 검색량이 작아 일 단위로는 ${dailyFailed.map((x) => `${md(x.d)} ${x.n}개`).join(' · ') || '0개'}만 걸렸고, 주 단위로 모으자 ${failed.length}개가 나왔다. 감지에서 핫픽스(9/5)까지 3일이 걸렸다.`,
            `0건 증가는 상권 검색어에 몰렸다. 상권 검색어의 결과 0건 비율이 ${pct(zeroRate(before.reg))} → ${pct(zeroRate(during.reg))}로 오르는 동안 상권 외는 ${pct(zeroRate(before.rest))} → ${pct(zeroRate(during.rest))}였다. 캠페인 유입 변화였다면 의도와 상관없이 함께 움직였을 것이다.`,
            `일 결과 0건 비율은 회귀 전 ${range(PHASES[0].from, PHASES[0].to)}, 회귀 중 ${range(PHASES[1].from, PHASES[1].to)}, 핫픽스 후 ${range(PHASES[2].from, PHASES[2].to)}였다. 같은 구간 상권 검색어의 검색 성공률은 ${pct(success(before.reg))} → ${pct(success(during.reg))} → ${pct(success(after.reg))}로 0건 비율과 반대로 움직였다.`,
            `그 주 실패 검색어 ${failed.length}개는 ${failedRegion === failed.length ? '모두' : `${failedRegion}개가`} 상권 검색어이고, ${failedIn.length === failed.length ? '모두' : `${failedIn.length}개가`} ${evalDays.join(' · ') || '—'} 평가 배치에 들어갔다. 감지에서 평가까지 흐름이 이어졌다.`,
            `고친 뒤 결과 품질도 돌아왔다. 회귀 검증 배치에서 상위 검색어의 상위 3위 관련 비율은 ${regH.rate == null ? '—' : pct(regH.rate)}로, 같은 검색어의 회귀 전 정기 배치 ${baseRange}와 같은 수준이다. 회귀 중 0건이던 실패 검색어는 상위 3위 ${num(regF.n)}과제 중 ${num(regF.rel)}과제가 관련이었다.`,
            `비용: 회귀 검증 배치가 우선순위 1로 대기열 앞에 서면서 같은 주 마감 위험 배치가 ${atRisk.length}개 나왔다. 학습 데이터 지연보다 사용자에게 보이는 회귀 확인을 먼저 뒀다.`,
          ]}
        />
      </Block>

      <Block title="한계">
        <Bullets
          items={[
            '대시보드 지표로는 원인을 상권 검색어까지 좁혔다. 구분자 정규화 누락이라는 원인은 재색인 배포 기록과 핫픽스 전후 비교로 확인했다.',
            `회귀 검증은 같은 검색어의 회귀 전 배치와 견준 전후 비교다. 회귀 전 정기 배치끼리도 ${baseRange} 사이를 오르내려, 그 범위 안이면 같은 수준으로 봤다.`,
            '4일짜리 회귀라 28일 창에서는 상권 검색어의 0건 비율이 30%에 못 미쳐 실패 검색어가 0개로 보인다. 모니터링은 일·주 단위로 봐야 잡힌다.',
          ]}
        />
      </Block>

      <Block title="데이터셋 구성">
        <Dataset
          path={[
            'raw.search_log · raw.eval_*',
            'staging.int_search_request · int_eval_label',
            'marts.agg_search_daily · lst_search_query_daily · lst_eval_batch_weekly · lst_eval_query_batch',
          ]}
          grain={
            <>
              <span className="font-mono text-[12.5px]">agg_search_daily</span> 일 × 의도 유형 × 랭킹 버전 × 세그먼트 3축 ·{' '}
              <span className="font-mono text-[12.5px]">lst_search_query_daily</span> 일 × 검색어 × 세그먼트 3축 ·{' '}
              <span className="font-mono text-[12.5px]">lst_eval_batch_weekly</span> 주 × 배치(주말 시점 누적) ·{' '}
              <span className="font-mono text-[12.5px]">lst_eval_query_batch</span> 배치 × 검색어
            </>
          }
          measures={[
            ['결과 0건 비율', 'zero_result_searches', 'searches'],
            ['실패 검색어', '검색어별 Σ zero_result_searches ≥ 0.3 × Σ searches', 'Σ searches ≥ 20'],
            ['평가 편입일', 'eval_dates 중 기간 시작 ~ 끝 + 7일의 첫 날', '—'],
            ['배치 진척', 'done_tasks', 'target_tasks'],
            ['마감 위험', '우선순위 순 remaining_tasks 누적', '팀 처리량 × days_to_due'],
            ['상위 3위 관련 비율', 'top3_relevant_tasks', 'top3_tasks'],
          ]}
          rule={`${FROM} ~ ${TO} 일별. 회귀 전·중·후 구간은 위 설계 칸의 날짜로 고정`}
          rows={win.length}
          sql="bigquery/reports/issue_reindex_0901.sql"
          table={{ title: '기간 내 집계 · 일 × 구분', head: ['날짜', '구분', 'searches', 'zero_result_searches', '결과 0건 비율'], rows: table }}
          csv="placewave_issue_reindex_0901.csv"
        />
      </Block>

      <Block title="대시보드에서 보기">
        <DashLinks
          items={[
            { label: '검색 탭 · 회귀 주', q: 'tab=search&p=custom&from=2026-09-01&to=2026-09-07' },
            { label: '검색 탭 · 8/29~9/14', q: `tab=search&p=custom&from=${FROM}&to=${TO}` },
            { label: '라벨링 운영 · 대응 주', q: `page=reports&r=labeling-ops&wk=${BATCH_WEEK}` },
          ]}
        />
      </Block>
    </>
  )
}
