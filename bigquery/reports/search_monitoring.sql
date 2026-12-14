-- 보고서 O2 적용 뒤 모니터링 — 재현 쿼리 (SELECT 만)
-- 보고서 화면은 marts.agg_search_daily · lst_search_query_daily · lst_eval_query_batch · ml_ranker_pair_eval 을 받아 검색 탭과 같은 계산을 한다.
-- ① 구간 × 의도 유형 검색 지표를 마트와 정제층에서 각각, ② 적용 뒤 주별 가드레일의 분자·분모, ③ 주별 실패 검색어 수,
-- ④ 정기 평가 배치의 상위 3위 관련 비율.
-- 구간: 적용 전 6/1~7/12 · 적용 뒤 7/27~8/31 · 재색인 회귀 9/1~9/4 · 핫픽스 후 9/5~9/20 (세션 시작일)

-- ① 구간 × 의도 유형: 마트 vs 정제층
WITH phase AS (
  SELECT * FROM UNNEST([
    STRUCT('1 적용 전' AS phase, DATE '2026-06-01' AS d_from, DATE '2026-07-12' AS d_to),
    STRUCT('2 적용 뒤', DATE '2026-07-27', DATE '2026-08-31'),
    STRUCT('3 재색인 회귀', DATE '2026-09-01', DATE '2026-09-04'),
    STRUCT('4 핫픽스 후', DATE '2026-09-05', DATE '2026-09-20')
  ])
),
mart AS (
  SELECT
    p.phase,
    m.query_intent,
    SUM(m.searches) AS searches,
    SUM(m.zero_result_searches) AS zero,
    SUM(m.result_searches) AS result_searches,
    SUM(m.clicked_searches) AS clicked,
    SUM(m.reformulated_searches) AS reformulated,
    SUM(m.search_sessions) AS search_sessions,
    SUM(m.search_sessions_applied) AS applied,
    SUM(m.latency_ms_sum) AS latency_ms_sum
  FROM marts.agg_search_daily AS m
  JOIN phase AS p ON m.kst_date BETWEEN p.d_from AND p.d_to
  WHERE m.kst_date BETWEEN DATE '2026-06-01' AND DATE '2026-09-20'
  GROUP BY GROUPING SETS ((p.phase, m.query_intent), (p.phase))
),
stg AS (
  SELECT
    p.phase,
    s.query_intent,
    COUNT(*) AS searches,
    COUNTIF(s.is_zero_result) AS zero,
    COUNTIF(s.is_clicked) AS clicked,
    COUNTIF(s.is_session_first) AS search_sessions,
    COUNTIF(s.did_session_apply) AS applied,
    SUM(s.latency_ms) AS latency_ms_sum
  FROM staging.int_search_request AS s
  JOIN phase AS p ON s.kst_date BETWEEN p.d_from AND p.d_to
  WHERE s.kst_date BETWEEN DATE '2026-06-01' AND DATE '2026-09-20'
  GROUP BY GROUPING SETS ((p.phase, s.query_intent), (p.phase))
)
SELECT
  m.phase,
  COALESCE(m.query_intent, '(전체)') AS query_intent,
  m.searches,
  ROUND(m.zero / m.searches, 4) AS zero_rate,
  ROUND(m.clicked / m.searches, 4) AS success_rate,
  ROUND(SAFE_DIVIDE(m.clicked, m.result_searches), 4) AS result_ctr,
  ROUND(m.reformulated / m.searches, 4) AS reformulation_rate,
  ROUND(SAFE_DIVIDE(m.applied, m.search_sessions), 4) AS session_apply_rate,
  ROUND(m.latency_ms_sum / m.searches, 1) AS avg_latency_ms,
  s.searches = m.searches AND s.zero = m.zero AND s.clicked = m.clicked AND s.search_sessions = m.search_sessions
    AND s.applied = m.applied AND s.latency_ms_sum = m.latency_ms_sum AS same_as_staging
FROM mart AS m
JOIN stg AS s ON s.phase = m.phase AND COALESCE(s.query_intent, '') = COALESCE(m.query_intent, '')
ORDER BY 1, m.query_intent IS NOT NULL, 2;

-- ② 적용 뒤 주별(월요일 시작) 가드레일 분자·분모. 판정은 화면이 적용 전 6주와의 두 비율 차이 95% 구간으로 낸다
SELECT
  DATE_TRUNC(kst_date, WEEK(MONDAY)) AS week_start,
  SUM(searches) AS searches,
  SUM(clicked_searches) AS clicked,
  SUM(result_searches) AS result_searches,
  SUM(search_sessions_applied) AS applied,
  SUM(search_sessions) AS search_sessions,
  ROUND(SUM(latency_ms_sum) / SUM(searches), 1) AS avg_latency_ms
FROM marts.agg_search_daily
WHERE kst_date BETWEEN DATE '2026-07-27' AND DATE '2026-09-20'
GROUP BY 1
ORDER BY 1;

-- ③ 주별 실패 검색어 수(그 주 검색 20건 이상 ∧ 결과 0건 30% 이상)
WITH q AS (
  SELECT
    DATE_TRUNC(kst_date, WEEK(MONDAY)) AS week_start,
    query_norm,
    SUM(searches) AS searches,
    SUM(zero_result_searches) AS zero
  FROM marts.lst_search_query_daily
  WHERE kst_date BETWEEN DATE '2026-06-01' AND DATE '2026-09-20'
  GROUP BY 1, 2
)
SELECT week_start, COUNTIF(searches >= 20 AND zero / searches >= 0.3) AS failed_queries
FROM q
GROUP BY 1
ORDER BY 1;

-- ④ 정기 평가 배치(검색 · 정기 평가)의 상위 3위 관련 비율
SELECT
  batch_id,
  created_date,
  COUNT(*) AS queries,
  SUM(top3_tasks) AS top3_tasks,
  SUM(top3_relevant_tasks) AS top3_relevant_tasks,
  ROUND(SUM(top3_relevant_tasks) / SUM(top3_tasks), 4) AS top3_relevant_rate
FROM marts.lst_eval_query_batch
WHERE requester = 'search' AND purpose = 'eval'
GROUP BY 1, 2
ORDER BY 2, 1;
