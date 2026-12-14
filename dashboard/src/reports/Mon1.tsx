import { useMemo } from "react";
import { inRange, sum } from "../lib/agg";
import { addDays, eachDay, md } from "../lib/date";
import {
  AB,
  SEARCH_KEYS,
  applyRate,
  ctr,
  diffCi,
  pp,
  queryStats,
  reform,
  success,
  zeroRate,
  type SearchSums,
} from "../lib/experiments";
import { dec, num, pct, ratio } from "../lib/format";
import { QUERY_INTENT, S } from "../lib/labels";
import { useMetricSpec } from "../lib/metrics";
import type {
  DailyQuery,
  DailySearch,
  EvalQueryBatch,
  RankerEval,
} from "../lib/types";
import { TimeChart } from "../components/charts";
import { Card, Legend, Pending, Tile, TileRow } from "../components/ui";
import { GUARD, guardCall, guardPass, type GuardKey } from "./ExpDesign";
import {
  Block,
  Bullets,
  DashLinks,
  Dataset,
  Para,
  SideTable,
  TONE,
  type Cell,
} from "./Frame";
import { queryScores } from "./M1";

const FROM = "2026-06-01";
const TO = "2026-09-20";
const PRE = { label: "적용 전", from: "2026-06-01", to: "2026-07-12" };
const POST = { label: "적용 뒤", from: AB.v2All, to: "2026-08-31" };
const BUG = { label: "재색인 회귀", from: "2026-09-01", to: "2026-09-04" };
const FIX = { label: "핫픽스 후", from: "2026-09-05", to: TO };
const PHASES = [PRE, POST, BUG, FIX];
const MARKS = [
  { x: AB.run[0], label: "A/B 시작" },
  { x: AB.v2All, label: "전체 적용" },
  { x: BUG.from, label: "재색인" },
  { x: FIX.from, label: "핫픽스" },
];
const INTENTS = ["venue_name", "region", "genre", "event_type"] as const;
/** 지표 정의 표에 올릴 지표. 이름·산식·출처는 metrics.json 에서 읽는다. */
const DEFS = [
  "Q03",
  "Q04",
  "Q12",
  "Q07",
  "Q08",
  "Q13",
  "Q09",
  "Q10",
  "Q14",
  "Q15",
  "L13",
];

const span = (p: { from: string; to: string }) => `${md(p.from)}~${md(p.to)}`;
const latency = (t: SearchSums) => ratio(t.latency_ms_sum, t.searches);
const pct2 = (v: number | null) => pct(v, 2);
const arrow = (a: string, b: string) => `${a} → ${b}`;
const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const top3 = (rows: EvalQueryBatch[]) => {
  const n = rows.reduce((a, r) => a + r.top3_tasks, 0);
  const rel = rows.reduce((a, r) => a + r.top3_relevant_tasks, 0);
  return { n, rel, rate: ratio(rel, n) };
};

function Call({ k, ok }: { k: GuardKey; ok: boolean }) {
  return (
    <span style={{ color: ok ? TONE.good : TONE.bad }}>{guardCall(k, ok)}</span>
  );
}

export default function Mon1({
  search,
  queries,
  labeled,
  pairs,
}: {
  search: DailySearch[];
  queries: DailyQuery[];
  labeled: EvalQueryBatch[];
  pairs: RankerEval[];
}) {
  const spec = useMetricSpec();
  const win = useMemo(() => inRange(search, FROM, TO), [search]);
  const total = (rows: DailySearch[]) => sum(rows, [...SEARCH_KEYS]);
  const of = (
    p: { from: string; to: string },
    keep: (r: DailySearch) => boolean = () => true,
  ) => total(inRange(win, p.from, p.to).filter(keep));
  const pre = of(PRE);
  const post = of(POST);
  const delta = (f: (t: SearchSums) => number | null) => {
    const a = f(pre);
    const b = f(post);
    return a == null || b == null ? null : b - a;
  };

  const days = eachDay(FROM, TO);
  const trend = days.map((d) => {
    const t = total(win.filter((r) => r.kst_date === d));
    return { date: d, zero: zeroRate(t), success: success(t) };
  });

  const scores = useMemo(
    () => queryScores(pairs).filter((s) => s.pop != null && s.model != null),
    [pairs],
  );
  const ndcg = (it: string | null) => {
    const xs = it ? scores.filter((s) => s.intent === it) : scores;
    const p = mean(xs.map((s) => s.pop as number));
    const m = mean(xs.map((s) => s.model as number));
    return p == null || m == null ? "—" : arrow(dec(p, 3), dec(m, 3));
  };
  const byIntent = [null, ...INTENTS, "other"].map((it) => {
    const keep = (r: DailySearch) => it == null || r.query_intent === it;
    return {
      it,
      label: it == null ? "전체" : (QUERY_INTENT[it] ?? it),
      phases: PHASES.map((p) => of(p, keep)),
    };
  });

  const weeks = days.filter((_, i) => i % 7 === 0);
  const failed = useMemo(
    () =>
      weeks.map((w) => {
        const stats = queryStats(queries, w, addDays(w, 6)).filter(
          (q) => q.failed,
        );
        return {
          w,
          n: stats.length,
          evaluated: stats.filter((q) => q.evalDate).length,
          searches: total(inRange(win, w, addDays(w, 6))).searches,
        };
      }),
    [queries, win],
  );
  const failedAfter = failed.filter((f) => f.w >= POST.from);

  const guard = weeks
    .filter((w) => w >= POST.from)
    .map((w) => {
      const t = of({ from: w, to: addDays(w, 6) });
      const c = diffCi(
        pre.clicked_searches,
        pre.result_searches,
        t.clicked_searches,
        t.result_searches,
      );
      const a = diffCi(
        pre.search_sessions_applied,
        pre.search_sessions,
        t.search_sessions_applied,
        t.search_sessions,
      );
      const ms = (latency(t) ?? NaN) - (latency(pre) ?? NaN);
      return {
        w,
        t,
        c,
        a,
        ms,
        ok: {
          ctr: !!c && guardPass("ctr", c),
          apply: !!a && guardPass("apply", a),
          p95: guardPass("p95", { lo: ms, hi: ms }),
        },
      };
    });
  const guardOut = guard.filter(
    (g) => !g.ok.ctr || !g.ok.apply || !g.ok.p95,
  ).length;

  const evalRows = labeled.filter(
    (r) =>
      r.requester === "search" &&
      r.purpose === "eval" &&
      r.created_date >= "2026-04-01" &&
      r.created_date <= TO,
  );
  const evalIds = [...new Set(evalRows.map((r) => r.batch_id))].sort();
  const always = [...new Set(evalRows.map((r) => r.query_norm))].filter((q) =>
    evalIds.every((id) =>
      evalRows.some((r) => r.batch_id === id && r.query_norm === q),
    ),
  );
  const evals = evalIds.map((id) => {
    const rows = evalRows.filter((r) => r.batch_id === id);
    return {
      id,
      date: rows[0].created_date,
      queries: rows.length,
      all: top3(rows),
      same: top3(rows.filter((r) => always.includes(r.query_norm))),
    };
  });
  const evalRange = (keep: (d: string) => boolean) => {
    const v = evals
      .filter((e) => keep(e.date))
      .flatMap((e) => (e.all.rate == null ? [] : [e.all.rate]));
    return v.length ? `${pct(Math.min(...v))}~${pct(Math.max(...v))}` : "—";
  };

  const region = byIntent.find((r) => r.it === "region")!;
  const rest = PHASES.map((p) => of(p, (r) => r.query_intent !== "region"));
  const other = byIntent.find((r) => r.it === "other")!;

  const table: Cell[][] = days.map((d) => {
    const t = total(win.filter((r) => r.kst_date === d));
    return [
      d,
      t.searches,
      t.zero_result_searches,
      t.result_searches,
      t.clicked_searches,
      t.reformulated_searches,
      t.search_sessions,
      t.search_sessions_applied,
      t.latency_ms_sum,
    ];
  });

  return (
    <>
      <Block title="배경·질문">
        <Para>
          7월 27일 새 랭킹을 전체 적용하면서 대조군이 없어졌다. A/B 로 확인한
          효과가 적용 뒤에도 이어지는지, 설계서의 가드레일이 계속 기준 안인지,
          나빠진다면 어느 검색에서인지를 적용 전 6주({span(PRE)})와 견주어 매주
          본다. 아래는 그 화면이고, 오프라인 모델 지표(NDCG@10)와 사람 라벨
          품질(상위 3위 관련 비율)을 같은 의도 유형 축에 나란히 둔다.
        </Para>
      </Block>

      <Block title="모니터링">
        <TileRow
          title={`${PRE.label} ${span(PRE)} 대비 ${POST.label} ${span(POST)}`}
        >
          <Tile
            label="결과 0건 비율"
            metricId="Q03"
            value={pct(zeroRate(post))}
            delta={{ value: delta(zeroRate), points: true }}
            sub={`${PRE.label} ${pct(zeroRate(pre))}`}
          />
          <Tile
            label="검색 성공률"
            metricId="Q12"
            value={pct(success(post))}
            delta={{ value: delta(success), points: true }}
            sub={`${PRE.label} ${pct(success(pre))}`}
          />
          <Tile
            label="결과 클릭률"
            metricId="Q04"
            value={pct(ctr(post))}
            delta={{ value: delta(ctr), points: true }}
            sub={`${PRE.label} ${pct(ctr(pre))}`}
          />
          <Tile
            label="재검색률"
            metricId="Q07"
            value={pct(reform(post))}
            delta={{ value: delta(reform), points: true }}
            sub={`${PRE.label} ${pct(reform(pre))}`}
          />
          <Tile
            label="검색 세션 신청 전환"
            metricId="Q08"
            value={pct2(applyRate(post))}
            delta={{ value: delta(applyRate), points: true }}
            sub={`${PRE.label} ${pct2(applyRate(pre))}`}
          />
          <Tile
            label="평균 응답 시간"
            metricId="Q13"
            value={dec(latency(post), 0)}
            unit="ms"
            delta={{ value: delta(latency), abs: { unit: "ms", digits: 0 } }}
            sub={`${PRE.label} ${dec(latency(pre), 0)}ms`}
          />
        </TileRow>
        <Card
          title="결과 0건 비율 · 검색 성공률"
          meta={`일별 · ${md(FROM)}~${md(TO)}`}
          right={
            <Legend
              items={[
                { label: "검색 성공률", color: S(1), kind: "line" },
                { label: "결과 0건 비율", color: S(4), kind: "line" },
              ]}
            />
          }
        >
          <TimeChart
            data={trend}
            kind="line"
            series={[
              { key: "success", label: "검색 성공률", color: S(1) },
              { key: "zero", label: "결과 0건 비율", color: S(4) },
            ]}
            yFormat={(v) => pct(v, 0)}
            valueFormat={(v) => pct(v)}
            marks={MARKS}
            decimals
          />
        </Card>
        <Card
          title="의도 유형별"
          meta={`${PRE.label} ${span(PRE)} → ${POST.label} ${span(POST)} · NDCG@10 은 오프라인 기존 정렬 → 순위 모델`}
        >
          <div data-mon="intent">
            <SideTable
              heads={[
                "의도 유형",
                `검색 수 (${POST.label})`,
                "결과 0건 비율",
                "검색 성공률",
                "검색 세션 신청 전환",
                "NDCG@10",
              ]}
              rows={byIntent.map(({ it, label, phases: [a, b] }) => [
                label,
                num(b.searches),
                arrow(pct(zeroRate(a)), pct(zeroRate(b))),
                arrow(pct(success(a)), pct(success(b))),
                arrow(pct2(applyRate(a)), pct2(applyRate(b))),
                it === "other" ? "—" : ndcg(it),
              ])}
            />
          </div>
        </Card>
        <Card
          title="의도 유형별 결과 0건 비율"
          meta="구간별 · 전체가 움직일 때 어느 유형인지"
        >
          <div data-mon="phase">
            <SideTable
              heads={[
                "의도 유형",
                ...PHASES.map((p) => `${p.label} ${span(p)}`),
              ]}
              rows={byIntent.map(({ label, phases }) => [
                label,
                ...phases.map((t) => pct(zeroRate(t))),
              ])}
            />
          </div>
        </Card>
        <Card
          title="가드레일"
          meta={`주별 · ${PRE.label} ${span(PRE)} 대비 · 기준 밖 ${guardOut}주`}
        >
          <div data-mon="guard">
            <SideTable
              heads={[
                "주",
                "결과 클릭률",
                "판정",
                "검색 세션 신청 전환",
                "판정",
                "평균 응답 시간",
                "판정",
              ]}
              rows={guard.map((g) => [
                `${md(g.w)} 주`,
                `${pct(ctr(g.t))} (${g.c ? pp(g.c.d) : "—"})`,
                <Call k="ctr" ok={g.ok.ctr} />,
                `${pct2(applyRate(g.t))} (${g.a ? `${g.a.d >= 0 ? "+" : "−"}${(Math.abs(g.a.d) * 100).toFixed(2)}%p` : "—"})`,
                <Call k="apply" ok={g.ok.apply} />,
                `${dec(latency(g.t), 0)}ms (${g.ms >= 0 ? "+" : "−"}${Math.abs(g.ms).toFixed(0)}ms)`,
                <Call k="p95" ok={g.ok.p95} />,
              ])}
            />
          </div>
        </Card>
        <Card
          title="실패 검색어"
          meta="주별 · 검색 20건 이상, 결과 0건 30% 이상"
        >
          <div data-mon="failed">
            <SideTable
              heads={["주", "검색 수", "실패 검색어", "평가 편입"]}
              rows={failed.map((f) => [
                `${md(f.w)} 주`,
                num(f.searches),
                `${num(f.n)}개`,
                f.n ? `${num(f.evaluated)}개` : "—",
              ])}
            />
          </div>
        </Card>
        <Card
          title="상위 3위 관련 비율"
          meta={`정기 평가 배치 · 사람 라벨 · 매번 나온 검색어 ${always.length}개`}
        >
          <div data-mon="eval">
            <SideTable
              heads={[
                "배치",
                "검색어",
                "상위 3위 과제",
                "관련 비율",
                "매번 나온 검색어",
              ]}
              rows={evals.map((e) => [
                `${e.id} · ${md(e.date)}`,
                `${num(e.queries)}개`,
                num(e.all.n),
                pct(e.all.rate),
                pct(e.same.rate),
              ])}
            />
          </div>
        </Card>
      </Block>

      <Block title="해석">
        <Bullets
          items={[
            `A/B 로 본 효과가 적용 뒤에도 이어졌다. ${span(PRE)} → ${span(POST)} 결과 0건 비율 ${arrow(pct(zeroRate(pre)), pct(zeroRate(post)))}, 검색 성공률 ${arrow(pct(success(pre)), pct(success(post)))}, 검색 세션 신청 전환 ${arrow(pct2(applyRate(pre)), pct2(applyRate(post)))}. 대조군이 없는 전후 비교라 계절·캠페인 영향이 섞여 있다.`,
            `적용 뒤 남은 결과 0건의 ${pct(ratio(other.phases[1].zero_result_searches, post.zero_result_searches))}가 해석하지 못한 검색어다. 네 의도 유형의 결과 0건 비율은 적용 뒤 가장 높은 유형도 ${pct(Math.max(...INTENTS.map((it) => zeroRate(byIntent.find((r) => r.it === it)!.phases[1]) ?? 0)))}다.`,
            `가드레일은 적용 뒤 ${guard.length}주 가운데 ${guard.length - guardOut}주가 기준 안이다. 평균 응답 시간은 적용 전보다 ${dec(delta(latency), 0)}ms 늘어 예산 ${GUARD.p95.label} 안에 있다.`,
            `의도 유형으로 나눠 보면 전체 지표가 움직인 이유가 보인다. ${span(BUG)} 전체 결과 0건 비율은 ${pct(zeroRate(byIntent[0].phases[2]))}였는데 상권 검색어만 ${arrow(pct(zeroRate(region.phases[1])), pct(zeroRate(region.phases[2])))}로 뛰었고 상권 외는 ${arrow(pct(zeroRate(rest[1])), pct(zeroRate(rest[2])))}였다. 핫픽스 뒤 상권 검색어는 ${pct(zeroRate(region.phases[3]))}로 돌아왔다.`,
            `적용 뒤 주 단위 실패 검색어는 ${
              failedAfter
                .filter((f) => f.n > 0)
                .map((f) => `${md(f.w)} 주 ${f.n}개`)
                .join(" · ") || "0개"
            }뿐이고 ${failedAfter.every((f) => f.evaluated === f.n) ? "모두" : "일부가"} 평가 배치에 들어갔다.`,
            `나온 결과가 맞는지는 사람 라벨로 본다. 정기 평가 배치의 상위 3위 관련 비율은 적용 전 ${evalRange((d) => d < AB.v2All)}, 적용 뒤 ${evalRange((d) => d >= AB.v2All)}다.`,
          ]}
        />
      </Block>

      <Block title="한계">
        <Bullets
          items={[
            "적용 뒤는 대조군이 없다. 적용 전 6주와의 차이는 효과의 크기가 아니라 A/B 결과와 같은 방향이 이어지는지 확인하는 값이다.",
            "가드레일 판정은 일 마트의 합으로 낸 두 비율의 차이 95% 구간이다. 일 마트에 기기 축이 없어 A/B 처럼 기기 단위로 묶지 못했고, 구간이 실제보다 좁게 나온다.",
            `요청 단위 응답 시간은 실험 마트에 ${md(AB.baseline[0])}~${md(AB.run[1])}만 있다. 적용 뒤는 p95 대신 평균 응답 시간을 같은 예산(${GUARD.p95.label})에 견준다.`,
            "정기 평가 배치는 매번 검색어가 달라 배치끼리 그대로 견주기 어렵다. 매번 나온 검색어만 따로 본 값은 검색어 수가 적다.",
            "NDCG@10 은 7/6 전 라벨로 잰 오프라인 값이라 적용 뒤에 다시 재지 않았다.",
          ]}
        />
      </Block>

      <Block title="지표 정의">
        {spec && spec !== "error" ? (
          <div data-mon="defs">
            <SideTable
              heads={["지표", "산식", "출처"]}
              rows={DEFS.flatMap((id) => {
                const m = spec.metrics.find((x) => x.id === id);
                if (!m) return [];
                return [
                  [
                    <>
                      {m.name}{" "}
                      <span className="text-xs text-muted">{m.id}</span>
                    </>,
                    <span className="font-mono text-[12.5px]">
                      {m.formula}
                    </span>,
                    <span className="font-mono text-[12.5px]">
                      {[
                        ...new Set(m.mart_columns.map((c) => c.split(".")[0])),
                      ].join(" · ")}
                    </span>,
                  ],
                ];
              })}
            />
          </div>
        ) : (
          <Pending wait={spec === "error" ? "error" : "loading"} h={240} />
        )}
      </Block>

      <Block title="데이터셋 구성">
        <Dataset
          path={[
            "raw.search_log · search_click_log · eval_*",
            "staging.int_search_request · int_eval_label",
            "marts.agg_search_daily · lst_search_query_daily · lst_eval_query_batch · ml_ranker_pair_eval",
          ]}
          grain={
            <>
              <span className="font-mono text-[12.5px]">agg_search_daily</span>{" "}
              일 × 의도 유형 × 랭킹 버전 × 세그먼트 3축 ·{" "}
              <span className="font-mono text-[12.5px]">
                lst_search_query_daily
              </span>{" "}
              일 × 검색어 × 세그먼트 3축 ·{" "}
              <span className="font-mono text-[12.5px]">
                lst_eval_query_batch
              </span>{" "}
              배치 × 검색어 ·{" "}
              <span className="font-mono text-[12.5px]">
                ml_ranker_pair_eval
              </span>{" "}
              검색어 × 후보
            </>
          }
          measures={[
            ["결과 0건 비율", "zero_result_searches", "searches"],
            ["검색 성공률", "clicked_searches", "searches"],
            ["결과 클릭률", "clicked_searches", "result_searches"],
            ["재검색률", "reformulated_searches", "searches"],
            [
              "검색 세션 신청 전환",
              "search_sessions_applied",
              "search_sessions",
            ],
            ["평균 응답 시간", "latency_ms_sum", "searches"],
          ]}
          rule={`${FROM} ~ ${TO} 일별(세션 시작일). ${PHASES.map((p) => `${p.label} ${span(p)}`).join(" · ")}. 주는 월요일 시작`}
          rows={win.length}
          sql="bigquery/reports/search_monitoring.sql"
          table={{
            title: "기간 내 집계 · 일",
            head: [
              "날짜",
              "searches",
              "zero_result_searches",
              "result_searches",
              "clicked_searches",
              "reformulated_searches",
              "search_sessions",
              "search_sessions_applied",
              "latency_ms_sum",
            ],
            rows: table,
          }}
          csv="placewave_search_monitoring.csv"
        />
      </Block>

      <Block title="대시보드에서 보기">
        <DashLinks
          items={[
            {
              label: `검색 탭 · ${POST.label} ${span(POST)}`,
              q: `tab=search&p=custom&from=${POST.from}&to=${POST.to}`,
            },
            {
              label: `검색 탭 · ${PRE.label} ${span(PRE)}`,
              q: `tab=search&p=custom&from=${PRE.from}&to=${PRE.to}`,
            },
            {
              label: "재색인 회귀 보고서",
              q: "page=reports&r=issue-reindex-0901",
            },
          ]}
        />
      </Block>
    </>
  );
}
