-- 표: marts.lst_eval_query_batch — 배치 검색어별 라벨 관련도
-- 1행: 배치 × 검색어
-- 키: (batch_id, query_norm)
-- 파티션·클러스터: 없음 / requester
-- 원천: staging.int_eval_label, raw.eval_tasks·eval_queries·eval_batches
-- 소비: 보고서 재색인 회귀 단계 회귀 검증 결과. ops.reconciliation
-- 검사: C24
--
-- 완료 과제만 센다(첫 제출 평가자 수가 labels_per_task 에 도달한 과제).
-- 과제 등급 = 최종 라벨 등급 평균 반올림(0~3, staging.int_ranker_train_pair 정답 등급과 같은 규칙). 관련 = 등급 2 이상.
-- 상위 3위 = 과제의 shown_position(그 배치가 읽은 직전 7일 서버 로그에서 가장 높은 노출 순위) 1~3. 노출 없이 넣은 확장 후보는 상위 3위에서 빠진다.

CREATE OR REPLACE TABLE marts.lst_eval_query_batch (
  batch_id STRING OPTIONS(description='배치 ID'),
  requester STRING OPTIONS(description='요청 부서 search / promotion'),
  purpose STRING OPTIONS(description='train / eval / adhoc'),
  created_date DATE OPTIONS(description='배치 생성일 (KST)'),
  query_norm STRING OPTIONS(description='정규화 검색어'),
  query_source STRING OPTIONS(description='편입 출처 failed / head / random / promoted'),
  tasks INT64 OPTIONS(description='완료 과제 수'),
  relevant_tasks INT64 OPTIONS(description='그중 등급 2 이상 과제 수'),
  top3_tasks INT64 OPTIONS(description='완료 과제 중 노출 순위 1~3 과제 수'),
  top3_relevant_tasks INT64 OPTIONS(description='그중 등급 2 이상 과제 수')
)
CLUSTER BY requester
OPTIONS(description='배치 검색어별 라벨 관련도. 1행 = 배치 × 검색어. 원천 staging.int_eval_label, raw.eval_tasks·eval_queries·eval_batches. 완료 과제의 최종 라벨 평균 반올림 등급')
AS
WITH done AS (
  SELECT task_id
  FROM staging.int_eval_label
  WHERE kst_date BETWEEN DATE '2000-01-01' AND DATE '2099-12-31'
    AND is_task_complete
),
task AS (
  SELECT task_id, CAST(ROUND(SUM(grade) / COUNT(*)) AS INT64) AS grade
  FROM staging.int_eval_label
  WHERE kst_date BETWEEN DATE '2000-01-01' AND DATE '2099-12-31'
    AND is_final
    AND task_id IN (SELECT task_id FROM done)
  GROUP BY 1
)
SELECT
  t.batch_id,
  b.requester,
  b.purpose,
  DATE(b.created_at, 'Asia/Seoul') AS created_date,
  t.query_norm,
  q.source AS query_source,
  COUNT(*) AS tasks,
  COUNTIF(k.grade >= 2) AS relevant_tasks,
  COUNTIF(t.shown_position <= 3) AS top3_tasks,
  COUNTIF(t.shown_position <= 3 AND k.grade >= 2) AS top3_relevant_tasks
FROM raw.eval_tasks AS t
JOIN task AS k USING (task_id)
JOIN raw.eval_batches AS b USING (batch_id)
JOIN raw.eval_queries AS q ON q.batch_id = t.batch_id AND q.query_norm = t.query_norm
GROUP BY 1, 2, 3, 4, 5, 6;
