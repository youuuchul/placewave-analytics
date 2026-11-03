<!-- 생성물: python3 bigquery/build_catalog.py 가 SQL 머리 주석에서 만든다. 직접 고치지 않는다. -->
# bigquery — 표 카탈로그

합성 이벤트 로그와 서비스 원장을 raw → staging → marts → ops 네 층으로 쌓는 SQL 모음. 표 71개, 층마다 BigQuery 데이터셋 하나. 이 문서의 모든 표 정보는 각 SQL 파일 머리 주석에서 온다.

```bash
bigquery/load_all.sh                     # 적재 → 정제 → 마트 → 검사 → 신선도 (0~9단계)
bigquery/load_all.sh --only 8            # 검사만
python3 bigquery/build_catalog.py        # 이 문서 재생성 (주석·본문·실물 대조, 어긋나면 exit 1)
```

운영 절차·재실행·실패 조치는 [docs/pipeline.md](../docs/pipeline.md).

머리 주석 틀 (모든 SQL 파일 첫 줄부터, 검사는 있을 때만):

```sql
-- 표: <층.표> — <한 줄 설명>
-- 1행: <그레인>
-- 키: <고유 키>
-- 파티션·클러스터: <파티션 식 또는 없음> / <클러스터 열 또는 없음>
-- 원천: <읽는 표와 용도>
-- 소비: <이 표를 읽는 표·화면>
-- 검사: <checks/reconciliation.sql 의 검사 ID>
-- 도메인: <raw 표만. staging·marts 는 이름 두 번째 토큰>
--
-- <규칙·메모 자유 서술>
```

## 등급·도메인

등급은 층과 검사에서 정해진다. 데이터 질의 어시스턴트는 인증·표준 표만 본다(catalog.json `agent_exposed`). 도메인은 traffic · funnel · member · venue · event · order · revenue · ads · search · eval · ranker · summary.

| 등급 | 규칙 | 표 수 | 어시스턴트 |
|---|---|---:|---|
| 인증 | 차단 검사(대조·무결성)가 걸린 마트 | 18 | 노출 |
| 표준 | staging 전부 | 17 | 노출 |
| 도메인 | 그 밖의 마트 | 13 |  |
| 원천 | 원천 적재 | 20 |  |
| 운영 | 실행 기록·검사·신선도 | 3 |  |

## 표 카탈로그

### raw — 원천 적재

| 표 | 1행 | 키 | 파티션 / 클러스터 | 원천 | 소비 | 검사 | 파일 |
|---|---|---|---|---|---|---|---|
| **ga4_events**<br>행동 로그 원천 (GA4 export 단순화, 합성)<br>원천 · traffic | 이벤트 1건 | (user_pseudo_id, ga_session_id, event_timestamp, event_name) | event_date / event_name | data/raw/ga4_events.ndjson.gz (생성기 출력). event_date 는 KST, 파티션 필터 필수 | staging.map_traffic_channel·fct_traffic_event |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_members**<br>서비스 RDB 회원 스냅샷 (합성)<br>원천 · member | 회원 1명 | member_id | 없음 / 없음 | data/raw/db_members.csv (생성기 출력) | staging.int_traffic_person_day·dim_member |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_venues**<br>서비스 RDB 공간 스냅샷 (합성)<br>원천 · venue | 공간 1곳 | venue_id | 없음 / 없음 | data/raw/db_venues.csv (생성기 출력). 상권·구·좌표·등록일·상태 포함 | staging.dim_event·dim_venue, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_events**<br>서비스 RDB 행사 스냅샷 (합성)<br>원천 · event | 행사 1건 | event_id | 없음 / 없음 | data/raw/db_events.csv (생성기 출력). 정원·가격대·가격·개최 시점 파트너 여부 포함 | staging.dim_event·dim_venue·fct_order |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_applications**<br>서비스 RDB 신청 원장 스냅샷 (합성)<br>원천 · order | 신청 1건 | order_id | 없음 / 없음 | data/raw/db_applications.csv (생성기 출력) | staging.fct_order, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_payments**<br>서비스 RDB 결제 원장 스냅샷 (합성)<br>원천 · order | 결제 1건 | order_id | 없음 / 없음 | data/raw/db_payments.csv (생성기 출력). kind = ticket / subscription, 할인액·구독 ID 포함 | staging.fct_order·dim_member_subscription, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_venue_contracts**<br>서비스 RDB 파트너 계약 스냅샷 (합성)<br>원천 · venue | 계약 1건 | contract_id | 없음 / 없음 | data/raw/db_venue_contracts.csv (생성기 출력). ended_at NULL = 진행 중 | staging.dim_venue_contract |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_venue_contract_changes**<br>서비스 RDB 파트너 계약 요금제 변경 스냅샷 (합성)<br>원천 · venue | 요금제 변경 1건 | change_id | 없음 / 없음 | data/raw/db_venue_contract_changes.csv (생성기 출력). changed_at(UTC, KST 자정)부터 to_plan·to_fee 적용 | staging.fct_venue_contract_change |  | [raw_tables.sql](schema/raw_tables.sql) |
| **db_subscriptions**<br>서비스 RDB 소비자 구독 스냅샷 (합성)<br>원천 · member | 구독 1건 | subscription_id | 없음 / 없음 | data/raw/db_subscriptions.csv (생성기 출력). ended_at NULL = 진행 중 | staging.dim_member_subscription, ops.reconciliation | C10 | [raw_tables.sql](schema/raw_tables.sql) |
| **ads_spend**<br>광고 플랫폼 일별 집행 리포트 (합성)<br>원천 · ads | 캠페인 × 일 | (campaign_id, date) | date / 없음 | data/raw/ads_spend.csv (생성기 출력). date 는 KST | staging.fct_ads_spend |  | [raw_tables.sql](schema/raw_tables.sql) |
| **search_log**<br>검색 서버 요청 로그 (합성)<br>원천 · search | 검색 요청 1건 | request_id | requested_at / 없음 | data/raw/search_log.ndjson.gz (generator/generate.py 세션 시뮬레이션 출력). GA search 이벤트의 search_id 파라미터와 같은 키, ga_session_id 로 세션 연결 | staging.int_search_request, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **search_click_log**<br>검색 서버 클릭 로그 (합성)<br>원천 · search | 검색 결과 클릭 1건 | (request_id, clicked_at) | clicked_at / 없음 | data/raw/search_click_log.csv (generator/generate.py 세션 시뮬레이션 출력). 클릭 추적 엔드포인트 기록 | staging.int_search_request, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **eval_raters**<br>평가 도구 평가자 스냅샷 (합성)<br>원천 · eval | 평가자 1명 | rater_id | 없음 / 없음 | data/raw/eval_raters.csv (generator/search_eval.py 출력) | staging.int_eval_label |  | [raw_tables.sql](schema/raw_tables.sql) |
| **eval_batches**<br>평가 도구 배치 스냅샷 (합성)<br>원천 · eval | 배치 1건 | batch_id | 없음 / 없음 | data/raw/eval_batches.csv (generator/search_eval.py 출력). 요청 부서·목적·지침 버전·목표·마감·우선순위 | staging.int_eval_label, marts.lst_eval_batch_weekly·lst_eval_query_batch, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **eval_queries**<br>평가 배치에 편입된 검색어 (합성)<br>원천 · eval | 배치 × 검색어 | (batch_id, query_norm) | 없음 / 없음 | data/raw/eval_queries.csv (generator/search_eval.py 출력). 출처 failed / head / random / promoted | marts.lst_search_query_daily·lst_eval_query_batch, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **eval_tasks**<br>평가 도구 과제 스냅샷 (합성)<br>원천 · eval | 검색어 × 후보 과제 1건 | task_id | 없음 / 없음 | data/raw/eval_tasks.csv (generator/search_eval.py 출력). 정답셋 과제는 정답 등급 포함 | staging.int_eval_label, marts.lst_eval_query_batch, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **eval_labels**<br>평가 도구 라벨 스냅샷 (합성)<br>원천 · eval | 라벨 1건 | label_id | 없음 / 없음 | data/raw/eval_labels.csv (generator/search_eval.py 출력). 재작업 라벨 포함 | staging.int_eval_label, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **ml_query_parse**<br>검색어 해석 결과 (순위 모델 작업 산출)<br>원천 · ranker | 검색어 1개 | query_norm | 없음 / 없음 | data/model/ml_query_parse.csv (ranker/train.py 출력). staging.int_search_request·int_ranker_train_pair 의 검색어를 동의어 사전·staging.dim_venue 공간명으로 해석 | marts.ml_ranker_pair_eval·ml_ranker_query_eval, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **ml_ranker_scores**<br>순위 모델 오프라인 채점 (순위 모델 작업 산출)<br>원천 · ranker | 검색어 × 후보 1쌍 (해석된 검색어만) | (query_norm, item_type, item_id) | 없음 / 없음 | data/model/ml_ranker_scores.csv (ranker/train.py 출력). staging.int_ranker_train_pair·dim_venue·dim_event 로 5묶음 교차 검증 학습·채점 | marts.ml_ranker_pair_eval, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |
| **ml_ranker_features**<br>순위 모델 피처 중요도 (순위 모델 작업 산출)<br>원천 · ranker | 피처 1개 | (model_version, feature) | 없음 / 없음 | data/model/ml_ranker_features.csv (ranker/train.py 출력). staging.int_ranker_train_pair·dim_venue·dim_event 전체로 학습한 최종 모델 | marts.ml_ranker_feature, ops.reconciliation |  | [raw_tables.sql](schema/raw_tables.sql) |

### staging — 정제·중간·차원

| 표 | 1행 | 키 | 파티션 / 클러스터 | 원천 | 소비 | 검사 | 파일 |
|---|---|---|---|---|---|---|---|
| **map_revenue_fee_rate**<br>공간 등급별 거래 수수료율<br>표준 · revenue | 수수료 등급 1개 | fee_tier | 없음 / 없음 | 없음 (이 파일의 상수) | staging.fct_order (티켓 수수료) |  | [01_map_revenue_fee_rate.sql](sql/01_map_revenue_fee_rate.sql) |
| **map_traffic_channel**<br>채널 3단계 매핑<br>표준 · traffic | (source, medium) 1쌍 | (source, medium) | 없음 / 없음 | raw.ga4_events.traffic_source (관측된 쌍 전부) | staging.int_traffic_session (세션 라스트클릭 채널 — 채널·광고 마트는 이 열을 쓴다) |  | [01_map_traffic_channel.sql](sql/01_map_traffic_channel.sql) |
| **fct_traffic_event**<br>정제 이벤트<br>표준 · traffic | 이벤트 1건 | (client_id, session_id, event_at, event_name) | kst_date / event_name, client_id | raw.ga4_events | staging.int_traffic_session·int_search_request, marts.lst_event_daily·lst_venue_daily·agg_funnel_path_weekly·lst_venue_snapshot, ops.reconciliation | C1a·C1b·C2·I3 | [02_fct_traffic_event.sql](sql/02_fct_traffic_event.sql) |
| **int_traffic_session**<br>세션 판정 단일 원본<br>표준 · traffic | 세션 1건 | (client_id, session_id) | session_date / person_id | staging.fct_traffic_event, staging.map_traffic_channel | staging.int_traffic_person_day·dim_member·int_search_request, marts.agg_traffic_hourly·agg_traffic_channel_daily·agg_ads_campaign_daily·lst_event_daily·lst_venue_daily·agg_summary_monthly·agg_funnel_audience_weekly·agg_funnel_path_weekly·lst_venue_snapshot, ops.reconciliation | I1·I2·R7·R8 | [03_int_traffic_session.sql](sql/03_int_traffic_session.sql) |
| **dim_member_subscription**<br>소비자 구독 차원<br>표준 · member | 구독 1건 | subscription_id | 없음 / member_id | raw.db_subscriptions, raw.db_payments (구독 결제 집계) | staging.int_traffic_person_day, marts.agg_member_subscription_daily·coh_member_subscription_monthly |  | [04_dim_member_subscription.sql](sql/04_dim_member_subscription.sql) |
| **int_traffic_person_day**<br>사람 × 일 중간 표<br>표준 · traffic | 사람 × 일(KST, 세션 시작일) | (person_id, kst_date) | kst_date / channel1, device_platform, member_seg | staging.int_traffic_session·dim_member_subscription (그날 활성 구독), raw.db_members (가입일) | staging.int_search_request, marts.agg_traffic_daily·agg_funnel_daily·coh_traffic_weekly·coh_traffic_monthly·agg_traffic_weekly·agg_summary_monthly, marts.agg_traffic_channel_daily·agg_traffic_hourly·agg_funnel_audience_weekly·agg_funnel_path_weekly·agg_traffic_person_daily, ops.reconciliation | R3 | [04_int_traffic_person_day.sql](sql/04_int_traffic_person_day.sql) |
| **dim_member**<br>회원 차원<br>표준 · member | 회원 1명 | member_id | 없음 / member_id | raw.db_members (속성의 진실), staging.int_traffic_session (첫 유입·첫 방문을 로그에서 역산) | marts.coh_traffic_weekly·coh_traffic_monthly·agg_traffic_weekly·agg_summary_monthly·agg_funnel_audience_weekly·agg_funnel_path_weekly (가입일), 회원 탭 분포, 애드혹 분석 |  | [05_dim_member.sql](sql/05_dim_member.sql) |
| **dim_event**<br>행사 차원<br>표준 · event | 행사 1건 | event_id | 없음 / event_id | raw.db_events, raw.db_venues, staging.fct_order | marts.lst_event_daily·lst_venue_snapshot (행사 속성·365일 개최 행사), 행사 리스트, staging.int_ranker_train_pair, raw.ml_ranker_scores·ml_ranker_features (순위 모델 피처) |  | [06_dim_event.sql](sql/06_dim_event.sql) |
| **dim_venue**<br>공간 차원<br>표준 · venue | 공간 1곳 | venue_id | 없음 / 없음 | raw.db_venues, raw.db_events, staging.dim_venue_contract, staging.int_venue_contract_day (그 계약의 마지막 활성일 요금제) | marts.lst_venue_daily·agg_venue_district_daily·lst_venue_snapshot (공간 속성), raw.ml_query_parse·ml_ranker_scores·ml_ranker_features (공간명 해석·순위 모델 피처) |  | [06_dim_venue.sql](sql/06_dim_venue.sql) |
| **dim_venue_contract**<br>공간 파트너 계약 차원<br>표준 · venue | 계약 1건 | contract_id | 없음 / venue_id | raw.db_venue_contracts | staging.fct_venue_contract_change·int_venue_contract_day·dim_venue, marts.agg_venue_district_daily·agg_venue_contract_monthly·coh_venue_contract_monthly, ops.reconciliation |  | [06_dim_venue_contract.sql](sql/06_dim_venue_contract.sql) |
| **fct_ads_spend**<br>광고 집행 정리<br>표준 · ads | 캠페인 × 일(KST) | (campaign_id, kst_date) | kst_date / campaign_id | raw.ads_spend | marts.agg_ads_campaign_daily·agg_summary_monthly (월 광고비), ops.reconciliation (집행일) |  | [06_fct_ads_spend.sql](sql/06_fct_ads_spend.sql) |
| **fct_order**<br>주문 원장 정리 (티켓 신청 + 구독 결제)<br>표준 · order | 주문 1건 = 티켓 신청 1건(kind ticket) 또는 구독 결제 1건(kind subscription) | order_id | applied_date / kind, event_id | raw.db_applications, raw.db_payments, raw.db_events, staging.int_venue_contract_day (개최일 공간 요금제 → 수수료 등급), staging.map_revenue_fee_rate (등급별 수수료율) | staging.dim_event·int_ranker_train_pair, marts.lst_event_daily·lst_venue_daily·agg_summary_monthly·agg_revenue_daily·agg_member_subscription_daily·lst_venue_snapshot, ops.reconciliation | R5·R6·I4·C9·C14 | [06_fct_order.sql](sql/06_fct_order.sql) |
| **fct_venue_contract_change**<br>파트너 계약 요금제 변경 이력<br>표준 · venue | 요금제 변경 1건 | change_id | 없음 / contract_id | raw.db_venue_contract_changes, staging.dim_venue_contract (계약 기간) | staging.int_venue_contract_day, marts.agg_venue_contract_monthly |  | [06_fct_venue_contract_change.sql](sql/06_fct_venue_contract_change.sql) |
| **int_venue_contract_day**<br>파트너 계약 활성일 (요금제 변경 반영)<br>표준 · venue | 계약 × 활성일(KST) | (contract_id, kst_date) | kst_date / venue_id | staging.dim_venue_contract (계약 기간), staging.fct_venue_contract_change (요금제 변경) | staging.fct_order·dim_venue, marts.agg_revenue_daily·agg_venue_district_daily·agg_venue_contract_monthly·coh_venue_contract_monthly |  | [06_int_venue_contract_day.sql](sql/06_int_venue_contract_day.sql) |
| **int_eval_label**<br>평가 라벨 단일 원본<br>표준 · eval | 라벨 1건 | label_id | kst_date / batch_id, rater_id | raw.eval_labels·eval_tasks·eval_batches·eval_raters | marts.agg_eval_ops_weekly·lst_eval_rater_weekly·lst_eval_batch_weekly·lst_eval_query_batch, staging.int_ranker_train_pair, ops.reconciliation | C18·C19·I7 | [07_int_eval_label.sql](sql/07_int_eval_label.sql) |
| **int_search_request**<br>검색 요청 단일 원본 (서버 요청 로그 + 서버 클릭 로그)<br>표준 · search | 서버 검색 요청 1건 | request_id | kst_date / query_norm | raw.search_log·search_click_log, staging.fct_traffic_event·int_traffic_session·int_traffic_person_day | marts.agg_search_daily·lst_search_query_daily·exp_search_ranker_request·ml_ranker_query_eval, raw.ml_query_parse, ops.reconciliation | C16·C17·C21·R12·I5·I6·I9 | [07_int_search_request.sql](sql/07_int_search_request.sql) |
| **int_ranker_train_pair**<br>순위 모델 학습·평가 쌍<br>표준 · ranker | 검색어 × 후보(공간·행사) 1쌍 | (query_norm, item_type, item_id) | 없음 / 없음 | staging.int_eval_label (최종 라벨), staging.dim_event (행사의 개최 공간), staging.fct_order (인기 = 학습 마감 전 티켓 신청) | raw.ml_query_parse·ml_ranker_scores·ml_ranker_features (ranker/train.py 가 읽어 해석·학습·채점), marts.ml_ranker_pair_eval, ops.reconciliation | C22·C23 | [08_int_ranker_train_pair.sql](sql/08_int_ranker_train_pair.sql) |

### marts — 화면용 지표·리스트

| 표 | 1행 | 키 | 파티션 / 클러스터 | 원천 | 소비 | 검사 | 파일 |
|---|---|---|---|---|---|---|---|
| **agg_ads_campaign_daily**<br>광고 성과 마트<br>도메인 · ads | 일(KST) × 캠페인 | (kst_date, campaign_id) | kst_date / campaign_id | staging.fct_ads_spend (집행), staging.int_traffic_session (광고 세션 = 세션 라스트클릭 channel1 paid, campaign 일치) | 유입·광고 탭 캠페인 보기 — 집행(지출·노출·클릭) → 유입(세션·방문자·활성 방문자) → 행동(가입·신청·결제). CTR·CAC·ROAS 는 화면에서 나눈다 |  | [agg_ads_campaign_daily.sql](sql/marts/agg_ads_campaign_daily.sql) |
| **agg_eval_ops_weekly**<br>평가 운영 주간 마트<br>인증 · eval | 주(월요일 시작) × requester × rater_group × guideline_version | 이 네 열 | week_start / requester | staging.int_eval_label | 보고서 라벨링 운영 단계 스코어보드·추이, 평가 지침 개정 단계 전·후 비교. ops.reconciliation | C18·C19 | [agg_eval_ops_weekly.sql](sql/marts/agg_eval_ops_weekly.sql) |
| **agg_funnel_audience_weekly**<br>오디언스별 주간 퍼널 마트<br>인증 · funnel | 주(월요일 시작) × 오디언스 × 단계 × channel1 × device_platform × member_seg | 이 여섯 열 | week_start / audience_id, step_order, channel1, device_platform | staging.int_traffic_person_day, staging.int_traffic_session (광고 유입 판정), staging.dim_member (가입일) | 퍼널 탭 드릴다운 '오디언스별 퍼널' — 오디언스 × 단계 도달률 표, 선택 오디언스의 주별 전환율 추이. ops.reconciliation | C6 | [agg_funnel_audience_weekly.sql](sql/marts/agg_funnel_audience_weekly.sql) |
| **agg_funnel_daily**<br>일 방문 퍼널 마트<br>도메인 · funnel | 일(KST) × 단계 × channel1 × device_platform × member_seg | 이 다섯 열 | kst_date / step_order, channel1, device_platform, member_seg | staging.int_traffic_person_day | 퍼널 탭 방문 퍼널 5단계(사람 단위 agg_traffic_person_daily 가 없을 때 폴백). 막대 = 첫 단계 대비 |  | [agg_funnel_daily.sql](sql/marts/agg_funnel_daily.sql) |
| **agg_funnel_path_weekly**<br>주간 화면 경로 마트 (생키 다이어그램용)<br>인증 · funnel | 주(월요일 시작) × channel1 × device_platform × member_seg × 단계 × from 화면 × to 화면 | 이 일곱 열 | week_start / step, channel1, device_platform, member_seg | staging.fct_traffic_event (screen_view 순서), staging.int_traffic_session (세션 날짜·자동 로드·사람), staging.int_traffic_person_day (세그먼트), staging.dim_member (가입일) | 퍼널 탭 드릴다운 '경로 탐색' — 단계별 노드(화면)·링크(전이) 생키. ops.reconciliation | C7 | [agg_funnel_path_weekly.sql](sql/marts/agg_funnel_path_weekly.sql) |
| **agg_member_subscription_daily**<br>구독 일 마트<br>인증 · member | 일(KST) | kst_date | kst_date / 없음 | staging.dim_member_subscription (구독 원장), staging.fct_order (구독자의 티켓 결제, 결제일 기준) | 회원 탭 구독 보기 스코어보드·추이·구독자 결제 비교, 개요 기준일 구독자. marts.agg_summary_monthly, ops.reconciliation | C10 | [agg_member_subscription_daily.sql](sql/marts/agg_member_subscription_daily.sql) |
| **agg_revenue_daily**<br>플랫폼 매출 종류별 일 마트<br>인증 · revenue | 일(KST) × 매출 종류 × 수수료 등급(티켓만) | (kst_date, kind, fee_tier) | kst_date / kind | staging.fct_order (티켓·구독 결제, 결제일 기준), staging.int_venue_contract_day (파트너 플랜 활성일·요금) | 개요 플랫폼 매출 타일·매출 구성 추이, 행사·결제 탭 매출 구성, 공간 탭 파트너 부담률. marts.agg_summary_monthly, ops.reconciliation | C9·C14 | [agg_revenue_daily.sql](sql/marts/agg_revenue_daily.sql) |
| **agg_search_daily**<br>검색 품질 일 마트<br>인증 · search | 일(KST) × query_intent × ranker_version × channel1 × device_platform × member_seg | 이 여섯 열 | kst_date / query_intent, ranker_version | staging.int_search_request | 검색 탭 스코어보드·추이·의도 유형, 주간·월간 탭 주간 브리핑, 보고서 진행 점검·재색인 회귀. ops.reconciliation | C16·I8 | [agg_search_daily.sql](sql/marts/agg_search_daily.sql) |
| **agg_summary_monthly**<br>월간 브리핑 표<br>도메인 · summary | 월(KST) | month | DATE_TRUNC(month, MONTH) / 없음 | staging.int_traffic_person_day (방문), staging.int_traffic_session (세션·채널), staging.dim_member (가입), staging.fct_order (원장), staging.fct_ads_spend (월 광고비), marts.coh_traffic_weekly·agg_revenue_daily·agg_member_subscription_daily·agg_venue_district_daily (W1 리텐션·매출 구성·월말 구독자·월말 공간 — 같은 층 마트를 재사용해 정의를 한 곳에 둔다. 먼저 생성돼야 한다) | 주간·월간 탭 월간 보기의 브리핑 표. 비율은 분자·분모 열로 둔다. 예외: w1_retention 은 화면 계약상 비율(0~1)로도 둔다. 분자·분모는 w1_retained·w1_cohort_size |  | [agg_summary_monthly.sql](sql/marts/agg_summary_monthly.sql) |
| **agg_traffic_channel_daily**<br>세션 채널 마트<br>인증 · traffic | 일(KST) × 세션 채널 3단계 × device_platform × member_seg | 이 여섯 열 | kst_date / channel2, device_platform, member_seg | staging.int_traffic_session (세션 라스트클릭 채널), staging.int_traffic_person_day (기기·회원 세그먼트) | 유입·광고 탭 채널 보기. 광고 세션 비중 = channel1 = 'paid' 의 sessions / 전체 sessions. ops.reconciliation | C5 | [agg_traffic_channel_daily.sql](sql/marts/agg_traffic_channel_daily.sql) |
| **agg_traffic_daily**<br>일 지표 마트<br>인증 · traffic | 일(KST) × channel1 × device_platform × member_seg | 이 네 열 | kst_date / channel1, device_platform, member_seg | staging.int_traffic_person_day | 개요·퍼널·행사·결제(흐름 보기)·회원(회원·구독 보기) 탭 스코어보드와 추이. 세그먼트 조합의 합 = 전체. ops.reconciliation | C3·R4 | [agg_traffic_daily.sql](sql/marts/agg_traffic_daily.sql) |
| **agg_traffic_hourly**<br>시간대 마트<br>도메인 · traffic | 일(KST) × 시(KST, 세션 시작 시) × channel1 × device_platform × member_seg | 이 다섯 열 | kst_date / channel1, device_platform, member_seg | staging.int_traffic_session (세션), staging.int_traffic_person_day (세그먼트: 사람 × 일) | 요일 × 시간대 세션 히트맵, 1일 선택 시 시간별 차트. 세그먼트 필터를 받아야 해서 축을 둔다 |  | [agg_traffic_hourly.sql](sql/marts/agg_traffic_hourly.sql) |
| **agg_traffic_person_daily**<br>사람 × 일 행동 플래그 마트 (기간 고유 사람 수 계산용)<br>인증 · traffic | 사람 × 일(KST). 행동 플래그(비트 1~16384)가 하나도 없는 날(자동 로드만 있는 날)은 뺀다. 상태 비트 32768 만 있는 날도 뺀다 | (person_key, kst_date) | kst_date / person_key | staging.int_traffic_person_day | 대시보드 사람 지표 타일·분해·전기 대비(기간 고유 사람 수). ops.reconciliation | C8 | [agg_traffic_person_daily.sql](sql/marts/agg_traffic_person_daily.sql) |
| **agg_traffic_weekly**<br>주간 활동 마트<br>도메인 · traffic | 주(월요일 시작) × channel1 × device_platform × member_seg | 이 네 열 | week_start / channel1, device_platform, member_seg | staging.int_traffic_person_day, staging.dim_member (가입일) | 주간·월간 탭 주간 보기 — WAU·신규·재방문·주 2일+ 방문. 기간 필터 대신 주차 선택기로 본다. ops.reconciliation (C6·C7 기준값) |  | [agg_traffic_weekly.sql](sql/marts/agg_traffic_weekly.sql) |
| **agg_venue_contract_monthly**<br>파트너 계약 월 흐름 (계약 수·플랜 MRR 다리)<br>인증 · venue | 월(KST) × 요금제(basic / pro / all) | (month, plan) | DATE_TRUNC(month, MONTH) / plan | staging.dim_venue_contract (계약 시작·종료), staging.int_venue_contract_day (날짜별 요금제·요금), staging.fct_venue_contract_change (요금제 변경) | 공간 탭 ARPA·계약 월 해지율·매출 해지율·GRR·NRR, ops.reconciliation | C15 | [agg_venue_contract_monthly.sql](sql/marts/agg_venue_contract_monthly.sql) |
| **agg_venue_district_daily**<br>상권별 공간 등록·파트너 계약 일 마트<br>인증 · venue | 일(KST) × 상권 | (kst_date, region) | kst_date / region | staging.dim_venue (등록일·상권), staging.dim_venue_contract (계약 시작·종료), staging.int_venue_contract_day (활성일 요금제·요금) | 공간 탭 스코어보드·등록/파트너 누적 추이·상권별 표. marts.agg_summary_monthly, ops.reconciliation | C11·C15 | [agg_venue_district_daily.sql](sql/marts/agg_venue_district_daily.sql) |
| **coh_member_subscription_monthly**<br>멤버십 구독 시작 월 코호트 유지<br>도메인 · member | 코호트 월(구독 시작 월) × 경과 월(0~9) | (cohort_month, month_offset) | DATE_TRUNC(cohort_month, MONTH) / 없음 | staging.dim_member_subscription (시작·종료일·스냅샷 기준일) | 회원 탭 구독 보기 코호트 히트맵 |  | [coh_member_subscription_monthly.sql](sql/marts/coh_member_subscription_monthly.sql) |
| **coh_traffic_monthly**<br>월간 리텐션 코호트<br>도메인 · traffic | 코호트 월 × 경과 월 × member_seg | 이 세 열 | DATE_TRUNC(cohort_month, MONTH) / month_offset, member_seg | staging.int_traffic_person_day, staging.dim_member | 월 리텐션 표. 리텐션 = retained / cohort_size (화면에서 나눈다) |  | [coh_traffic_monthly.sql](sql/marts/coh_traffic_monthly.sql) |
| **coh_traffic_weekly**<br>주간 리텐션 코호트<br>인증 · traffic | 코호트 주 × 경과 주 × channel1 × device_platform × member_seg | 이 다섯 열 | cohort_week / week_offset, channel1, device_platform, member_seg | staging.int_traffic_person_day (방문·첫 방문), staging.dim_member (가입일) | 회원 탭 리텐션 곡선, 주간·월간 탭 주간 보기 코호트 히트맵 W1~W12. 리텐션 = retained / cohort_size (화면에서 나눈다). marts.agg_summary_monthly (W1), ops.reconciliation | C4·R1·R2 | [coh_traffic_weekly.sql](sql/marts/coh_traffic_weekly.sql) |
| **coh_venue_contract_monthly**<br>파트너 계약 시작 월 코호트 유지<br>도메인 · venue | 코호트 월(계약 시작 월) × 경과 월(0~12) | (cohort_month, month_offset) | DATE_TRUNC(cohort_month, MONTH) / 없음 | staging.dim_venue_contract (시작일·스냅샷 기준일), staging.int_venue_contract_day (확인일 활성·요금) | 공간 탭 계약 코호트 히트맵 |  | [coh_venue_contract_monthly.sql](sql/marts/coh_venue_contract_monthly.sql) |
| **exp_search_ranker_request**<br>랭킹 A/B 실험 요청 단위 마트<br>인증 · search | 서버 검색 요청 1건 (세션 시작일 2026-06-22 ~ 07-26) | request_id | kst_date / arm | staging.int_search_request | 보고서 실험 설계서(6/22~7/5 기준선)·진행 점검(6/29~7/12 실험 전 비교, 7/13~7/19 배정 점검)·결과 보고(7/13~7/26). ops.reconciliation | I9 | [exp_search_ranker_request.sql](sql/marts/exp_search_ranker_request.sql) |
| **lst_eval_batch_weekly**<br>배치 진척 주간 스냅샷<br>인증 · eval | 주(월요일 시작) × batch_id. 배치 생성 주부터 완료 주(또는 마지막 관측 주)까지 | (week_start, batch_id) | week_start / requester | staging.int_eval_label, raw.eval_batches | 보고서 라벨링 운영 단계 목표 대비 진척·마감 위험 배치·배치 표, 재색인 회귀 단계 대응 주 배치. ops.reconciliation | I7 | [lst_eval_batch_weekly.sql](sql/marts/lst_eval_batch_weekly.sql) |
| **lst_eval_query_batch**<br>배치 검색어별 라벨 관련도<br>인증 · eval | 배치 × 검색어 | (batch_id, query_norm) | 없음 / requester | staging.int_eval_label, raw.eval_tasks·eval_queries·eval_batches | 보고서 재색인 회귀 단계 회귀 검증 결과. ops.reconciliation | C24 | [lst_eval_query_batch.sql](sql/marts/lst_eval_query_batch.sql) |
| **lst_eval_rater_weekly**<br>평가자별 주간 집계<br>도메인 · eval | 주(월요일 시작) × rater_id × requester | 이 세 열 | week_start / rater_id | staging.int_eval_label | 보고서 라벨링 운영 단계 활동 평가자·평가자 표·처리량 × 정확도 산점도·기준 미달 평가자, 평가 지침 개정 단계 |  | [lst_eval_rater_weekly.sql](sql/marts/lst_eval_rater_weekly.sql) |
| **lst_event_daily**<br>행사별 일 마트 (리스트 집계)<br>도메인 · event | 일(KST) × 행사 | (kst_date, event_id) | kst_date / event_id | staging.fct_traffic_event·int_traffic_session (조회 흐름, 세션 시작일·사람 단위), staging.fct_order (원장, 신청일 기준), staging.dim_event (속성) | 행사 리스트, 행사 결제 퍼널 (상세 조회 → 신청 화면 → 신청 → 결제), ops.reconciliation. 세그먼트 축 없음 |  | [lst_event_daily.sql](sql/marts/lst_event_daily.sql) |
| **lst_search_query_daily**<br>검색어별 일 집계<br>도메인 · search | 일(KST) × query_norm × channel1 × device_platform × member_seg | 이 다섯 열 | kst_date / query_norm | staging.int_search_request, raw.eval_queries | 검색 탭 실패 검색어 표, 보고서 실패 검색어 발견·재색인 회귀 |  | [lst_search_query_daily.sql](sql/marts/lst_search_query_daily.sql) |
| **lst_venue_daily**<br>공간별 일 마트 (리스트 집계)<br>도메인 · venue | 일(KST) × 공간 | (kst_date, venue_id) | kst_date / venue_id | staging.fct_traffic_event·int_traffic_session (공간 상세·리뷰 조회, 세션 시작일·사람 단위), staging.fct_order (그 공간 행사의 신청, 신청일 기준), staging.dim_venue | 공간 상위 N 표. 단위가 공간이므로 사람 세그먼트 축이 없다 |  | [lst_venue_daily.sql](sql/marts/lst_venue_daily.sql) |
| **lst_venue_snapshot**<br>공간 목록 (기준일 스냅샷, 리스트 집계)<br>도메인 · venue | 공간 1곳 | venue_id | 없음 / region | staging.dim_venue (속성·파트너 여부·요금제·계약일), staging.dim_event (개최 행사), staging.fct_order (티켓 매출), staging.fct_traffic_event·int_traffic_session (공간 상세 조회 사람) | 공간 탭 서울 분포 지도(좌표·28일 조회·파트너 여부)·상권별 표·파트너 공간 표, ops.reconciliation. 기간 필터를 받지 않는 기준일 고정 표 |  | [lst_venue_snapshot.sql](sql/marts/lst_venue_snapshot.sql) |
| **ml_ranker_feature**<br>순위 모델 피처 중요도<br>인증 · ranker | 피처 1개 | (model_version, feature) | 없음 / 없음 | raw.ml_ranker_features (최종 모델 분할 이득) | 보고서 랭킹 모델 설계·오프라인 평가(피처 중요도). ops.reconciliation | I10 | [ml_ranker_feature.sql](sql/marts/ml_ranker_feature.sql) |
| **ml_ranker_pair_eval**<br>순위 모델 오프라인 평가 쌍<br>인증 · ranker | 검색어 × 후보 1쌍 | (query_norm, item_type, item_id) | 없음 / 없음 | staging.int_ranker_train_pair (정답 등급·교차 검증 묶음·인기), raw.ml_query_parse (해석·v1 일치), raw.ml_ranker_scores (묶음 밖 모델 점수) | 보고서 랭킹 모델 설계·오프라인 평가(방식별 NDCG@10). ops.reconciliation | C23 | [ml_ranker_pair_eval.sql](sql/marts/ml_ranker_pair_eval.sql) |
| **ml_ranker_query_eval**<br>검색어 해석 오프라인 평가 (랭킹 A/B 설계서 기준선 2주)<br>인증 · ranker | 검색어 1개 (2026-06-22 ~ 07-05 요청에 나온 검색어) | query_norm | 없음 / 없음 | staging.int_search_request (기준선 2주 요청, 전부 기존 랭킹), raw.ml_query_parse (새 해석) | 보고서 랭킹 모델 설계·오프라인 평가(기존 0건 중 새 해석이 정식 이름에 연결하는 비율, 해석 뒤 예상 0건). ops.reconciliation | I11 | [ml_ranker_query_eval.sql](sql/marts/ml_ranker_query_eval.sql) |

### ops — 실행 기록·검사·신선도

| 표 | 1행 | 키 | 파티션 / 클러스터 | 원천 | 소비 | 검사 | 파일 |
|---|---|---|---|---|---|---|---|
| **build_log**<br>파이프라인 실행 기록 (없을 때만 만든다. 기록은 누적된다)<br>운영 · ops | 실행 1회 × 단계(SQL 파일 1개) | (run_id, step, step_name) | DATE(started_at) / 없음 | load_all.sh 가 단계마다 1행 추가 | 파이프라인 상태 확인, bigquery/README.md 마지막 실행 요약 |  | [00_ops_tables.sql](sql/00_ops_tables.sql) |
| **freshness**<br>표별 신선도 (전체 교체)<br>운영 · ops | 표 1개 | (dataset_name, table_name) | 없음 / 없음 | 각 데이터셋 __TABLES__ (행 수·변경 시각), INFORMATION_SCHEMA.PARTITIONS (마지막 파티션) | 파이프라인 상태 확인 (화면 소비 없음) |  | [09_freshness.sql](sql/09_freshness.sql) |
| **reconciliation**<br>대조·범위·무결성 검사 결과 (행 추가)<br>운영 · ops | 실행 1회 × 검사 항목 | (run_id, check_id) | DATE(checked_at) / 없음 | raw.db_payments·db_applications·db_subscriptions·db_venues, staging.fct_traffic_event·int_traffic_session·int_traffic_person_day·fct_order·fct_ads_spend·dim_venue_contract, marts.agg_traffic_daily·coh_traffic_weekly·agg_traffic_channel_daily·agg_traffic_weekly·agg_funnel_audience_weekly·agg_funnel_path_weekly·agg_traffic_person_daily, marts.agg_revenue_daily·agg_member_subscription_daily·agg_venue_district_daily·lst_event_daily·lst_venue_snapshot·agg_venue_contract_monthly, raw.search_log·search_click_log·eval_queries·eval_labels·eval_tasks·eval_batches, staging.int_search_request·int_eval_label, marts.agg_search_daily·exp_search_ranker_request·agg_eval_ops_weekly·lst_eval_batch_weekly·lst_eval_query_batch, staging.int_ranker_train_pair, raw.ml_query_parse·ml_ranker_scores·ml_ranker_features, marts.ml_ranker_pair_eval·ml_ranker_query_eval·ml_ranker_feature | load_all.sh 8단계(차단 검사가 하나라도 실패하면 exit 1), dashboard/scripts/extract.py(마지막 실행에 차단 실패가 있거나 그 뒤 1~7단계가 다시 돌았으면 추출 거부) |  | [reconciliation.sql](checks/reconciliation.sql) |

## 계보

원천 주석에서 뽑은 간선. 점선은 검사(ops.reconciliation)가 읽는 층 — 표별 대상은 검사 절의 대상 표 열.

```mermaid
flowchart LR
  subgraph raw
    raw_ga4_events["ga4_events"]
    raw_db_members["db_members"]
    raw_db_venues["db_venues"]
    raw_db_events["db_events"]
    raw_db_applications["db_applications"]
    raw_db_payments["db_payments"]
    raw_db_venue_contracts["db_venue_contracts"]
    raw_db_venue_contract_changes["db_venue_contract_changes"]
    raw_db_subscriptions["db_subscriptions"]
    raw_ads_spend["ads_spend"]
    raw_search_log["search_log"]
    raw_search_click_log["search_click_log"]
    raw_eval_raters["eval_raters"]
    raw_eval_batches["eval_batches"]
    raw_eval_queries["eval_queries"]
    raw_eval_tasks["eval_tasks"]
    raw_eval_labels["eval_labels"]
    raw_ml_query_parse["ml_query_parse"]
    raw_ml_ranker_scores["ml_ranker_scores"]
    raw_ml_ranker_features["ml_ranker_features"]
  end
  subgraph staging
    staging_map_revenue_fee_rate["map_revenue_fee_rate"]
    staging_map_traffic_channel["map_traffic_channel"]
    staging_fct_traffic_event["fct_traffic_event"]
    staging_int_traffic_session["int_traffic_session"]
    staging_dim_member_subscription["dim_member_subscription"]
    staging_int_traffic_person_day["int_traffic_person_day"]
    staging_dim_member["dim_member"]
    staging_dim_event["dim_event"]
    staging_dim_venue["dim_venue"]
    staging_dim_venue_contract["dim_venue_contract"]
    staging_fct_ads_spend["fct_ads_spend"]
    staging_fct_order["fct_order"]
    staging_fct_venue_contract_change["fct_venue_contract_change"]
    staging_int_venue_contract_day["int_venue_contract_day"]
    staging_int_eval_label["int_eval_label"]
    staging_int_search_request["int_search_request"]
    staging_int_ranker_train_pair["int_ranker_train_pair"]
  end
  subgraph marts
    marts_agg_ads_campaign_daily["agg_ads_campaign_daily"]
    marts_agg_eval_ops_weekly["agg_eval_ops_weekly"]
    marts_agg_funnel_audience_weekly["agg_funnel_audience_weekly"]
    marts_agg_funnel_daily["agg_funnel_daily"]
    marts_agg_funnel_path_weekly["agg_funnel_path_weekly"]
    marts_agg_member_subscription_daily["agg_member_subscription_daily"]
    marts_agg_revenue_daily["agg_revenue_daily"]
    marts_agg_search_daily["agg_search_daily"]
    marts_agg_summary_monthly["agg_summary_monthly"]
    marts_agg_traffic_channel_daily["agg_traffic_channel_daily"]
    marts_agg_traffic_daily["agg_traffic_daily"]
    marts_agg_traffic_hourly["agg_traffic_hourly"]
    marts_agg_traffic_person_daily["agg_traffic_person_daily"]
    marts_agg_traffic_weekly["agg_traffic_weekly"]
    marts_agg_venue_contract_monthly["agg_venue_contract_monthly"]
    marts_agg_venue_district_daily["agg_venue_district_daily"]
    marts_coh_member_subscription_monthly["coh_member_subscription_monthly"]
    marts_coh_traffic_monthly["coh_traffic_monthly"]
    marts_coh_traffic_weekly["coh_traffic_weekly"]
    marts_coh_venue_contract_monthly["coh_venue_contract_monthly"]
    marts_exp_search_ranker_request["exp_search_ranker_request"]
    marts_lst_eval_batch_weekly["lst_eval_batch_weekly"]
    marts_lst_eval_query_batch["lst_eval_query_batch"]
    marts_lst_eval_rater_weekly["lst_eval_rater_weekly"]
    marts_lst_event_daily["lst_event_daily"]
    marts_lst_search_query_daily["lst_search_query_daily"]
    marts_lst_venue_daily["lst_venue_daily"]
    marts_lst_venue_snapshot["lst_venue_snapshot"]
    marts_ml_ranker_feature["ml_ranker_feature"]
    marts_ml_ranker_pair_eval["ml_ranker_pair_eval"]
    marts_ml_ranker_query_eval["ml_ranker_query_eval"]
  end
  subgraph ops
    ops_build_log["build_log"]
    ops_freshness["freshness"]
    ops_reconciliation["reconciliation"]
  end
  staging_dim_venue --> raw_ml_query_parse
  staging_int_ranker_train_pair --> raw_ml_query_parse
  staging_int_search_request --> raw_ml_query_parse
  staging_dim_event --> raw_ml_ranker_scores
  staging_dim_venue --> raw_ml_ranker_scores
  staging_int_ranker_train_pair --> raw_ml_ranker_scores
  staging_dim_event --> raw_ml_ranker_features
  staging_dim_venue --> raw_ml_ranker_features
  staging_int_ranker_train_pair --> raw_ml_ranker_features
  raw_ga4_events --> staging_map_traffic_channel
  raw_ga4_events --> staging_fct_traffic_event
  staging_fct_traffic_event --> staging_int_traffic_session
  staging_map_traffic_channel --> staging_int_traffic_session
  raw_db_payments --> staging_dim_member_subscription
  raw_db_subscriptions --> staging_dim_member_subscription
  raw_db_members --> staging_int_traffic_person_day
  staging_dim_member_subscription --> staging_int_traffic_person_day
  staging_int_traffic_session --> staging_int_traffic_person_day
  raw_db_members --> staging_dim_member
  staging_int_traffic_session --> staging_dim_member
  raw_db_events --> staging_dim_event
  raw_db_venues --> staging_dim_event
  staging_fct_order --> staging_dim_event
  raw_db_events --> staging_dim_venue
  raw_db_venues --> staging_dim_venue
  staging_dim_venue_contract --> staging_dim_venue
  staging_int_venue_contract_day --> staging_dim_venue
  raw_db_venue_contracts --> staging_dim_venue_contract
  raw_ads_spend --> staging_fct_ads_spend
  raw_db_applications --> staging_fct_order
  raw_db_events --> staging_fct_order
  raw_db_payments --> staging_fct_order
  staging_int_venue_contract_day --> staging_fct_order
  staging_map_revenue_fee_rate --> staging_fct_order
  raw_db_venue_contract_changes --> staging_fct_venue_contract_change
  staging_dim_venue_contract --> staging_fct_venue_contract_change
  staging_dim_venue_contract --> staging_int_venue_contract_day
  staging_fct_venue_contract_change --> staging_int_venue_contract_day
  raw_eval_batches --> staging_int_eval_label
  raw_eval_labels --> staging_int_eval_label
  raw_eval_raters --> staging_int_eval_label
  raw_eval_tasks --> staging_int_eval_label
  raw_search_click_log --> staging_int_search_request
  raw_search_log --> staging_int_search_request
  staging_fct_traffic_event --> staging_int_search_request
  staging_int_traffic_person_day --> staging_int_search_request
  staging_int_traffic_session --> staging_int_search_request
  staging_dim_event --> staging_int_ranker_train_pair
  staging_fct_order --> staging_int_ranker_train_pair
  staging_int_eval_label --> staging_int_ranker_train_pair
  staging_fct_ads_spend --> marts_agg_ads_campaign_daily
  staging_int_traffic_session --> marts_agg_ads_campaign_daily
  staging_int_eval_label --> marts_agg_eval_ops_weekly
  staging_dim_member --> marts_agg_funnel_audience_weekly
  staging_int_traffic_person_day --> marts_agg_funnel_audience_weekly
  staging_int_traffic_session --> marts_agg_funnel_audience_weekly
  staging_int_traffic_person_day --> marts_agg_funnel_daily
  staging_dim_member --> marts_agg_funnel_path_weekly
  staging_fct_traffic_event --> marts_agg_funnel_path_weekly
  staging_int_traffic_person_day --> marts_agg_funnel_path_weekly
  staging_int_traffic_session --> marts_agg_funnel_path_weekly
  staging_dim_member_subscription --> marts_agg_member_subscription_daily
  staging_fct_order --> marts_agg_member_subscription_daily
  staging_fct_order --> marts_agg_revenue_daily
  staging_int_venue_contract_day --> marts_agg_revenue_daily
  staging_int_search_request --> marts_agg_search_daily
  marts_agg_member_subscription_daily --> marts_agg_summary_monthly
  marts_agg_revenue_daily --> marts_agg_summary_monthly
  marts_agg_venue_district_daily --> marts_agg_summary_monthly
  marts_coh_traffic_weekly --> marts_agg_summary_monthly
  staging_dim_member --> marts_agg_summary_monthly
  staging_fct_ads_spend --> marts_agg_summary_monthly
  staging_fct_order --> marts_agg_summary_monthly
  staging_int_traffic_person_day --> marts_agg_summary_monthly
  staging_int_traffic_session --> marts_agg_summary_monthly
  staging_int_traffic_person_day --> marts_agg_traffic_channel_daily
  staging_int_traffic_session --> marts_agg_traffic_channel_daily
  staging_int_traffic_person_day --> marts_agg_traffic_daily
  staging_int_traffic_person_day --> marts_agg_traffic_hourly
  staging_int_traffic_session --> marts_agg_traffic_hourly
  staging_int_traffic_person_day --> marts_agg_traffic_person_daily
  staging_dim_member --> marts_agg_traffic_weekly
  staging_int_traffic_person_day --> marts_agg_traffic_weekly
  staging_dim_venue_contract --> marts_agg_venue_contract_monthly
  staging_fct_venue_contract_change --> marts_agg_venue_contract_monthly
  staging_int_venue_contract_day --> marts_agg_venue_contract_monthly
  staging_dim_venue --> marts_agg_venue_district_daily
  staging_dim_venue_contract --> marts_agg_venue_district_daily
  staging_int_venue_contract_day --> marts_agg_venue_district_daily
  staging_dim_member_subscription --> marts_coh_member_subscription_monthly
  staging_dim_member --> marts_coh_traffic_monthly
  staging_int_traffic_person_day --> marts_coh_traffic_monthly
  staging_dim_member --> marts_coh_traffic_weekly
  staging_int_traffic_person_day --> marts_coh_traffic_weekly
  staging_dim_venue_contract --> marts_coh_venue_contract_monthly
  staging_int_venue_contract_day --> marts_coh_venue_contract_monthly
  staging_int_search_request --> marts_exp_search_ranker_request
  raw_eval_batches --> marts_lst_eval_batch_weekly
  staging_int_eval_label --> marts_lst_eval_batch_weekly
  raw_eval_batches --> marts_lst_eval_query_batch
  raw_eval_queries --> marts_lst_eval_query_batch
  raw_eval_tasks --> marts_lst_eval_query_batch
  staging_int_eval_label --> marts_lst_eval_query_batch
  staging_int_eval_label --> marts_lst_eval_rater_weekly
  staging_dim_event --> marts_lst_event_daily
  staging_fct_order --> marts_lst_event_daily
  staging_fct_traffic_event --> marts_lst_event_daily
  staging_int_traffic_session --> marts_lst_event_daily
  raw_eval_queries --> marts_lst_search_query_daily
  staging_int_search_request --> marts_lst_search_query_daily
  staging_dim_venue --> marts_lst_venue_daily
  staging_fct_order --> marts_lst_venue_daily
  staging_fct_traffic_event --> marts_lst_venue_daily
  staging_int_traffic_session --> marts_lst_venue_daily
  staging_dim_event --> marts_lst_venue_snapshot
  staging_dim_venue --> marts_lst_venue_snapshot
  staging_fct_order --> marts_lst_venue_snapshot
  staging_fct_traffic_event --> marts_lst_venue_snapshot
  staging_int_traffic_session --> marts_lst_venue_snapshot
  raw_ml_ranker_features --> marts_ml_ranker_feature
  raw_ml_query_parse --> marts_ml_ranker_pair_eval
  raw_ml_ranker_scores --> marts_ml_ranker_pair_eval
  staging_int_ranker_train_pair --> marts_ml_ranker_pair_eval
  raw_ml_query_parse --> marts_ml_ranker_query_eval
  staging_int_search_request --> marts_ml_ranker_query_eval
  raw -.-> ops_reconciliation
  staging -.-> ops_reconciliation
  marts -.-> ops_reconciliation
```

## 실행 순서

`load_all.sh` 단계와 파일. 단계 안에서는 위에서 아래 순서로 돈다.

| 단계 | 표 | 파일 |
|---|---|---|
| 0 | ops 표 준비 | [sql/00_ops_tables.sql](sql/00_ops_tables.sql) |
| 1 | raw.ga4_events | [schema/ga4_events.json](schema/ga4_events.json) |
| 1 | raw.db_members | [schema/db_members.json](schema/db_members.json) |
| 1 | raw.db_venues | [schema/db_venues.json](schema/db_venues.json) |
| 1 | raw.db_events | [schema/db_events.json](schema/db_events.json) |
| 1 | raw.db_applications | [schema/db_applications.json](schema/db_applications.json) |
| 1 | raw.db_payments | [schema/db_payments.json](schema/db_payments.json) |
| 1 | raw.db_venue_contracts | [schema/db_venue_contracts.json](schema/db_venue_contracts.json) |
| 1 | raw.db_venue_contract_changes | [schema/db_venue_contract_changes.json](schema/db_venue_contract_changes.json) |
| 1 | raw.db_subscriptions | [schema/db_subscriptions.json](schema/db_subscriptions.json) |
| 1 | raw.ads_spend | [schema/ads_spend.json](schema/ads_spend.json) |
| 1 | raw.search_log | [schema/search_log.json](schema/search_log.json) |
| 1 | raw.search_click_log | [schema/search_click_log.json](schema/search_click_log.json) |
| 1 | raw.eval_raters | [schema/eval_raters.json](schema/eval_raters.json) |
| 1 | raw.eval_batches | [schema/eval_batches.json](schema/eval_batches.json) |
| 1 | raw.eval_queries | [schema/eval_queries.json](schema/eval_queries.json) |
| 1 | raw.eval_tasks | [schema/eval_tasks.json](schema/eval_tasks.json) |
| 1 | raw.eval_labels | [schema/eval_labels.json](schema/eval_labels.json) |
| 1 | raw.ml_query_parse | [schema/ml_query_parse.json](schema/ml_query_parse.json) |
| 1 | raw.ml_ranker_scores | [schema/ml_ranker_scores.json](schema/ml_ranker_scores.json) |
| 1 | raw.ml_ranker_features | [schema/ml_ranker_features.json](schema/ml_ranker_features.json) |
| 2 | staging.map_traffic_channel | [sql/01_map_traffic_channel.sql](sql/01_map_traffic_channel.sql) |
| 2 | staging.map_revenue_fee_rate | [sql/01_map_revenue_fee_rate.sql](sql/01_map_revenue_fee_rate.sql) |
| 3 | staging.fct_traffic_event | [sql/02_fct_traffic_event.sql](sql/02_fct_traffic_event.sql) |
| 4 | staging.int_traffic_session | [sql/03_int_traffic_session.sql](sql/03_int_traffic_session.sql) |
| 5 | staging.dim_member_subscription | [sql/04_dim_member_subscription.sql](sql/04_dim_member_subscription.sql) |
| 5 | staging.int_traffic_person_day | [sql/04_int_traffic_person_day.sql](sql/04_int_traffic_person_day.sql) |
| 6 | staging.dim_member | [sql/05_dim_member.sql](sql/05_dim_member.sql) |
| 6 | staging.dim_venue_contract | [sql/06_dim_venue_contract.sql](sql/06_dim_venue_contract.sql) |
| 6 | staging.fct_venue_contract_change | [sql/06_fct_venue_contract_change.sql](sql/06_fct_venue_contract_change.sql) |
| 6 | staging.int_venue_contract_day | [sql/06_int_venue_contract_day.sql](sql/06_int_venue_contract_day.sql) |
| 6 | staging.fct_order | [sql/06_fct_order.sql](sql/06_fct_order.sql) |
| 6 | staging.dim_event | [sql/06_dim_event.sql](sql/06_dim_event.sql) |
| 6 | staging.dim_venue | [sql/06_dim_venue.sql](sql/06_dim_venue.sql) |
| 6 | staging.fct_ads_spend | [sql/06_fct_ads_spend.sql](sql/06_fct_ads_spend.sql) |
| 6 | staging.int_search_request | [sql/07_int_search_request.sql](sql/07_int_search_request.sql) |
| 6 | staging.int_eval_label | [sql/07_int_eval_label.sql](sql/07_int_eval_label.sql) |
| 6 | staging.int_ranker_train_pair | [sql/08_int_ranker_train_pair.sql](sql/08_int_ranker_train_pair.sql) |
| 7 | marts.agg_traffic_daily | [sql/marts/agg_traffic_daily.sql](sql/marts/agg_traffic_daily.sql) |
| 7 | marts.agg_traffic_hourly | [sql/marts/agg_traffic_hourly.sql](sql/marts/agg_traffic_hourly.sql) |
| 7 | marts.agg_traffic_channel_daily | [sql/marts/agg_traffic_channel_daily.sql](sql/marts/agg_traffic_channel_daily.sql) |
| 7 | marts.agg_ads_campaign_daily | [sql/marts/agg_ads_campaign_daily.sql](sql/marts/agg_ads_campaign_daily.sql) |
| 7 | marts.lst_event_daily | [sql/marts/lst_event_daily.sql](sql/marts/lst_event_daily.sql) |
| 7 | marts.lst_venue_daily | [sql/marts/lst_venue_daily.sql](sql/marts/lst_venue_daily.sql) |
| 7 | marts.agg_funnel_daily | [sql/marts/agg_funnel_daily.sql](sql/marts/agg_funnel_daily.sql) |
| 7 | marts.coh_traffic_weekly | [sql/marts/coh_traffic_weekly.sql](sql/marts/coh_traffic_weekly.sql) |
| 7 | marts.coh_traffic_monthly | [sql/marts/coh_traffic_monthly.sql](sql/marts/coh_traffic_monthly.sql) |
| 7 | marts.agg_traffic_weekly | [sql/marts/agg_traffic_weekly.sql](sql/marts/agg_traffic_weekly.sql) |
| 7 | marts.agg_revenue_daily | [sql/marts/agg_revenue_daily.sql](sql/marts/agg_revenue_daily.sql) |
| 7 | marts.agg_member_subscription_daily | [sql/marts/agg_member_subscription_daily.sql](sql/marts/agg_member_subscription_daily.sql) |
| 7 | marts.agg_venue_district_daily | [sql/marts/agg_venue_district_daily.sql](sql/marts/agg_venue_district_daily.sql) |
| 7 | marts.lst_venue_snapshot | [sql/marts/lst_venue_snapshot.sql](sql/marts/lst_venue_snapshot.sql) |
| 7 | marts.agg_summary_monthly | [sql/marts/agg_summary_monthly.sql](sql/marts/agg_summary_monthly.sql) |
| 7 | marts.agg_venue_contract_monthly | [sql/marts/agg_venue_contract_monthly.sql](sql/marts/agg_venue_contract_monthly.sql) |
| 7 | marts.coh_venue_contract_monthly | [sql/marts/coh_venue_contract_monthly.sql](sql/marts/coh_venue_contract_monthly.sql) |
| 7 | marts.coh_member_subscription_monthly | [sql/marts/coh_member_subscription_monthly.sql](sql/marts/coh_member_subscription_monthly.sql) |
| 7 | marts.agg_funnel_audience_weekly | [sql/marts/agg_funnel_audience_weekly.sql](sql/marts/agg_funnel_audience_weekly.sql) |
| 7 | marts.agg_funnel_path_weekly | [sql/marts/agg_funnel_path_weekly.sql](sql/marts/agg_funnel_path_weekly.sql) |
| 7 | marts.agg_traffic_person_daily | [sql/marts/agg_traffic_person_daily.sql](sql/marts/agg_traffic_person_daily.sql) |
| 7 | marts.agg_search_daily | [sql/marts/agg_search_daily.sql](sql/marts/agg_search_daily.sql) |
| 7 | marts.lst_search_query_daily | [sql/marts/lst_search_query_daily.sql](sql/marts/lst_search_query_daily.sql) |
| 7 | marts.exp_search_ranker_request | [sql/marts/exp_search_ranker_request.sql](sql/marts/exp_search_ranker_request.sql) |
| 7 | marts.agg_eval_ops_weekly | [sql/marts/agg_eval_ops_weekly.sql](sql/marts/agg_eval_ops_weekly.sql) |
| 7 | marts.lst_eval_rater_weekly | [sql/marts/lst_eval_rater_weekly.sql](sql/marts/lst_eval_rater_weekly.sql) |
| 7 | marts.lst_eval_batch_weekly | [sql/marts/lst_eval_batch_weekly.sql](sql/marts/lst_eval_batch_weekly.sql) |
| 7 | marts.lst_eval_query_batch | [sql/marts/lst_eval_query_batch.sql](sql/marts/lst_eval_query_batch.sql) |
| 7 | marts.ml_ranker_pair_eval | [sql/marts/ml_ranker_pair_eval.sql](sql/marts/ml_ranker_pair_eval.sql) |
| 7 | marts.ml_ranker_query_eval | [sql/marts/ml_ranker_query_eval.sql](sql/marts/ml_ranker_query_eval.sql) |
| 7 | marts.ml_ranker_feature | [sql/marts/ml_ranker_feature.sql](sql/marts/ml_ranker_feature.sql) |
| 8 | ops.reconciliation | [checks/reconciliation.sql](checks/reconciliation.sql) |
| 9 | ops.freshness | [sql/09_freshness.sql](sql/09_freshness.sql) |

## 검사

[checks/reconciliation.sql](checks/reconciliation.sql), 8단계. 대조·무결성은 차단 검사다. 하나라도 통과하지 못하면 `load_all.sh` 가 exit 1 로 멈추고, `dashboard/scripts/extract.py` 는 마지막 실행에 차단 실패가 있거나 그 뒤 1~7단계가 다시 돌았으면 추출을 거부한다. 범위는 경보 검사다. 결과를 기록하고 범위 밖 건수만 출력한다. ID 는 추가된 순서이고 표는 목적별로 묶었다.

### 원천 정합: 원장과 로그·마트가 같은가 (차단 11개)

| ID | 종류 | 이름 | 통과 기준 | 대상 표 | 최근 관측 | 판정 |
|---|---|---|---|---|---|---|
| C1a | 대조 | 결제 건수: 로그 vs 원장 | 0 | fct_traffic_event | 0.0 | 통과 |
| C1b | 대조 | 결제 금액: 로그 vs 원장 | 0 | fct_traffic_event | 0.0 | 통과 |
| C2 | 대조 | 신청 건수: 로그 vs 원장 | 0 | fct_traffic_event | 0.0 | 통과 |
| C12a | 대조 | 신청 건수 전 기간: 일 마트(로그) vs 행사 마트(원장) | 0 |  | 0.0 | 통과 |
| C12b | 대조 | 결제 금액 전 기간: 일 마트(로그) vs 행사 마트(원장) | 0 |  | 0.0 | 통과 |
| C9 | 대조 | 티켓 결제 금액: 매출 마트 vs 결제 원장 | 0 | fct_order, agg_revenue_daily | 0.0 | 통과 |
| C14 | 대조 | 수수료 매출: 매출 마트 vs 주문 원장 | 0 | fct_order, agg_revenue_daily | 0.0 | 통과 |
| C10 | 대조 | 일별 활성 구독자: 구독 마트 vs 구독 원장 | 0 | db_subscriptions, agg_member_subscription_daily | 0.0 | 통과 |
| C11 | 대조 | 등록 공간 누적: 상권 마트 vs 공간 원장 | 0 | agg_venue_district_daily | 0.0 | 통과 |
| C13 | 대조 | 기준일 파트너 공간: 상권 마트 vs 공간 스냅샷 | 0 |  | 0.0 | 통과 |
| C15 | 대조 | 월말 계약: 계약 월 마트 vs 계약 차원 | 0 | agg_venue_contract_monthly, agg_venue_district_daily | 0.0 | 통과 |

### 층 보존: 층을 지나며 빠지거나 겹친 행이 없는가 (차단 14개)

| ID | 종류 | 이름 | 통과 기준 | 대상 표 | 최근 관측 | 판정 |
|---|---|---|---|---|---|---|
| C3 | 대조 | 일 방문 사람: 마트 합 vs 중간 표 | 0 | agg_traffic_daily | 0.0 | 통과 |
| C4 | 대조 | 주간 코호트 크기: 0주차 vs 첫 방문 | 0 | coh_traffic_weekly | 0.0 | 통과 |
| C5 | 대조 | 채널 합: 세션 채널 마트 vs 세션 표 | 0 | agg_traffic_channel_daily | 0.0 | 통과 |
| C6 | 대조 | 오디언스 퍼널: 신규 + 재방문 vs WAU | 0 | agg_funnel_audience_weekly | 0.0 | 통과 |
| C7 | 대조 | 경로 1단계 세션 vs 주간 방문 세션 | 0 | agg_funnel_path_weekly | 0.0 | 통과 |
| C8 | 대조 | 사람 마트 방문 고유 vs 일 마트 방문 사람 | 0 | agg_traffic_person_daily | 0.0 | 통과 |
| C16 | 대조 | 검색 요청: 서버 로그 vs 중간 표 vs 일 마트 (+ 날짜별 불일치 일수) | 0 | int_search_request, agg_search_daily | 0.0 | 통과 |
| C17 | 대조 | 세션 대표 행: 대표 검색 행 수 vs 검색이 있었던 세션 수 | 0 | int_search_request | 0.0 | 통과 |
| C21 | 대조 | 검색 클릭: 서버 클릭 로그 클릭 요청 vs 중간 표 클릭 (+ 요청 로그에 없는 클릭) | 0 | int_search_request | 0.0 | 통과 |
| C18 | 대조 | 라벨 수: 원천 vs 평가 운영 주간 마트 | 0 | int_eval_label, agg_eval_ops_weekly | 0.0 | 통과 |
| C19 | 대조 | 정답셋 성분: 원천 재집계 vs 주간 마트 (첫 제출 라벨 수 + 정답 수) | 0 | int_eval_label, agg_eval_ops_weekly | 0.0 | 통과 |
| C22 | 대조 | 순위 모델 채점: 해석된 검색어의 학습 쌍 vs 채점 결과 (+ 키 불일치) | 0 | int_ranker_train_pair | 0.0 | 통과 |
| C23 | 대조 | 순위 모델 평가 마트: 학습 쌍 vs ml_ranker_pair_eval (행 + 정답 등급 합) | 0 | int_ranker_train_pair, ml_ranker_pair_eval | 0.0 | 통과 |
| C24 | 대조 | 배치 검색어 관련도: 원천 완료 과제·관련 과제 vs lst_eval_query_batch | 0 | lst_eval_query_batch | 0.0 | 통과 |

### 무결성: 규칙을 어긴 행이 0인가 (차단 12개)

| ID | 종류 | 이름 | 통과 기준 | 대상 표 | 최근 관측 | 판정 |
|---|---|---|---|---|---|---|
| I1 | 무결성 | 기기당 회원 1명 | 0 | int_traffic_session | 0.0 | 통과 |
| I2 | 무결성 | 채널 매핑 누락 세션 | 0 | int_traffic_session | 0.0 | 통과 |
| I3 | 무결성 | event_date = KST 날짜 | 0 | fct_traffic_event | 0.0 | 통과 |
| I4 | 무결성 | 행사 원장에 없는 신청 | 0 | fct_order | 0.0 | 통과 |
| I5 | 무결성 | 클릭 판정: 결과 0건이거나 순위 1~10 밖인데 클릭 | 0 | int_search_request | 0.0 | 통과 |
| I6 | 무결성 | 검색 요청 세그먼트 누락 | 0 | int_search_request | 0.0 | 통과 |
| I7 | 무결성 | 과제당 평가자 초과·배치 완료 > 목표 | 0 | int_eval_label, lst_eval_batch_weekly | 0.0 | 통과 |
| I8 | 무결성 | 검색 지표 관계식: result = searches − zero, clicked ≤ result (일 마트 행마다) | 0 | agg_search_daily | 0.0 | 통과 |
| I9 | 무결성 | 랭킹 배정·기간 경계: 7/13 전 v2·7/27 이후 v1·A/B 기간 배정과 다른 버전 | 0 | int_search_request, exp_search_ranker_request | 0.0 | 통과 |
| I10 | 무결성 | 순위 모델 산출 짝: 버전 둘 이상·중요도 합 ≠ 1·해석 표에 없는 검색 로그 검색어 | 0 | ml_ranker_feature | 0.0 | 통과 |
| I11 | 무결성 | 검색어 해석: 새 해석 의도 ≠ 검색 로그 의도 분류 + 해석 평가 마트 요청 ≠ 기준선 요청 | 0 | ml_ranker_query_eval | 0.0 | 통과 |
| C20 | 대조 | 실패 출처 편입 검색어가 직전 7일 실패 조건(20건 이상·0건 30% 이상)을 만족 | 0 |  | 0.0 | 통과 |

### 지표 범위: 지표가 상식 범위 안인가 (경보 10개)

| ID | 종류 | 이름 | 통과 기준 | 대상 표 | 최근 관측 | 판정 |
|---|---|---|---|---|---|---|
| R1 | 범위 | 신규 방문자 W1 리텐션 | 0.15 ~ 0.30 | coh_traffic_weekly | 0.2274 | 통과 |
| R2 | 범위 | W4 리텐션 | 0.08 ~ 0.18 | coh_traffic_weekly | 0.09 | 통과 |
| R3 | 범위 | 방문 → 가입 전환 (기간 누적 사람) | 0.06 ~ 0.12 | int_traffic_person_day | 0.1049 | 통과 |
| R4 | 범위 | 행사 상세 조회 → 신청 (사람 × 일) | 0.03 ~ 0.15 | agg_traffic_daily | 0.0791 | 통과 |
| R5 | 범위 | 신청 → 결제 완료 (유료 행사) | 0.55 ~ 0.75 | fct_order | 0.7154 | 통과 |
| R6 | 범위 | 취소율 (신청 대비) | 0.05 ~ 0.12 | fct_order | 0.0778 | 통과 |
| R7 | 범위 | 광고 세션 비중 (집행일, 자동 로드 제외) | 0.10 ~ 0.30 | int_traffic_session | 0.1583 | 통과 |
| R8 | 범위 | 자동 로드 세션 비중 | 0.05 ~ 0.10 | int_traffic_session | 0.072 | 통과 |
| R9 | 범위 | 세션 시작일과 다른 날의 신청 (자정 넘긴 세션) | 0 ~ 0.02 |  | 0.0058 | 통과 |
| R12 | 범위 | GA search 이벤트 수집률 (서버 요청 중 같은 search_id 의 GA 이벤트가 있는 비중) | 0.97 ~ 0.995 | int_search_request | 0.9845 | 통과 |

## 마지막 실행

검사 run `20261103T063711Z` (2026-11-03 15:37 KST): 차단 37/37 통과, 경보 10개 중 범위 밖 0

단계별 마지막 기록 (`ops.build_log`, 시각 KST):

| 단계 | 표 | run | 종료 | 초 | 행 | 처리 바이트 | 상태 |
|---|---|---|---|---:|---:|---:|---|
| 1 | raw | 20261023T042223Z | 2026-10-23 13:22 | 18 | 13,348 | 0 | ok |
| 2 | staging.map_traffic_channel | 20261101T183142Z | 2026-11-02 03:32 | 33 | 21 | 257,336,992 | ok |
| 2 | staging.map_revenue_fee_rate | 20261101T183142Z | 2026-11-02 03:33 | 15 | 3 | 0 | ok |
| 3 | staging.fct_traffic_event | 20261101T183142Z | 2026-11-02 03:33 | 20 | 9,504,245 | 2,498,608,894 | ok |
| 4 | staging.int_traffic_session | 20261101T183142Z | 2026-11-02 03:33 | 16 | 1,473,330 | 1,496,480,699 | ok |
| 5 | staging.dim_member_subscription | 20261101T183142Z | 2026-11-02 03:34 | 12 | 2,443 | 1,013,765 | ok |
| 5 | staging.int_traffic_person_day | 20261101T183142Z | 2026-11-02 03:34 | 16 | 894,797 | 249,258,371 | ok |
| 6 | staging.dim_member | 20261101T183142Z | 2026-11-02 03:34 | 6 | 22,008 | 148,383,070 | ok |
| 6 | staging.dim_venue_contract | 20261101T183142Z | 2026-11-02 03:34 | 11 | 201 | 11,066 | ok |
| 6 | staging.fct_venue_contract_change | 20261101T183142Z | 2026-11-02 03:35 | 5 | 15 | 5,907 | ok |
| 6 | staging.int_venue_contract_day | 20261101T183142Z | 2026-11-02 03:35 | 10 | 31,575 | 10,394 | ok |
| 6 | staging.fct_order | 20261101T183142Z | 2026-11-02 03:35 | 9 | 72,400 | 7,297,778 | ok |
| 6 | staging.dim_event | 20261101T183142Z | 2026-11-02 03:35 | 5 | 2,811 | 4,004,488 | ok |
| 6 | staging.dim_venue | 20261101T183142Z | 2026-11-02 03:35 | 14 | 1,800 | 974,824 | ok |
| 6 | staging.fct_ads_spend | 20261101T183142Z | 2026-11-02 03:36 | 9 | 153 | 11,299 | ok |
| 6 | staging.int_search_request | 20261101T183142Z | 2026-11-02 03:36 | 11 | 73,116 | 352,887,822 | ok |
| 6 | staging.int_eval_label | 20261101T183142Z | 2026-11-02 03:36 | 7 | 116,664 | 7,514,701 | ok |
| 6 | staging.int_ranker_train_pair | 20261103T032512Z | 2026-11-03 12:25 | 5 | 11,195 | 3,565,152 | ok |
| 7 | marts.agg_traffic_daily | 20261101T183142Z | 2026-11-02 03:36 | 8 | 4,141 | 96,014,807 | ok |
| 7 | marts.agg_traffic_hourly | 20261101T183142Z | 2026-11-02 03:36 | 9 | 82,446 | 130,576,017 | ok |
| 7 | marts.agg_traffic_channel_daily | 20261101T183142Z | 2026-11-02 03:37 | 9 | 21,241 | 166,460,644 | ok |
| 7 | marts.agg_ads_campaign_daily | 20261101T183142Z | 2026-11-02 03:37 | 9 | 153 | 56,496,122 | ok |
| 7 | marts.lst_event_daily | 20261101T183142Z | 2026-11-02 03:37 | 12 | 43,664 | 680,581,275 | ok |
| 7 | marts.lst_venue_daily | 20261101T183142Z | 2026-11-02 03:37 | 9 | 175,573 | 647,072,578 | ok |
| 7 | marts.agg_funnel_daily | 20261101T183142Z | 2026-11-02 03:37 | 9 | 20,705 | 31,589,423 | ok |
| 7 | marts.coh_traffic_weekly | 20261101T183142Z | 2026-11-02 03:38 | 7 | 5,167 | 38,812,166 | ok |
| 7 | marts.coh_traffic_monthly | 20261101T183142Z | 2026-11-02 03:38 | 6 | 140 | 25,400,191 | ok |
| 7 | marts.agg_traffic_weekly | 20261101T183142Z | 2026-11-02 03:38 | 7 | 592 | 48,654,933 | ok |
| 7 | marts.agg_revenue_daily | 20261101T183142Z | 2026-11-02 03:38 | 9 | 1,712 | 6,185,797 | ok |
| 7 | marts.agg_member_subscription_daily | 20261101T183142Z | 2026-11-02 03:38 | 9 | 294 | 4,126,505 | ok |
| 7 | marts.agg_venue_district_daily | 20261101T183142Z | 2026-11-02 03:39 | 10 | 3,640 | 1,042,067 | ok |
| 7 | marts.agg_summary_monthly | 20261101T183142Z | 2026-11-02 03:39 | 6 | 13 | 57,429,770 | ok |
| 7 | marts.agg_venue_contract_monthly | 20261101T183142Z | 2026-11-02 03:39 | 7 | 39 | 968,861 | ok |
| 7 | marts.coh_venue_contract_monthly | 20261101T183142Z | 2026-11-02 03:39 | 5 | 78 | 762,624 | ok |
| 7 | marts.coh_member_subscription_monthly | 20261101T183142Z | 2026-11-02 03:39 | 5 | 45 | 42,624 | ok |
| 7 | marts.agg_funnel_audience_weekly | 20261101T183142Z | 2026-11-02 03:39 | 6 | 11,230 | 92,464,297 | ok |
| 7 | marts.agg_funnel_path_weekly | 20261101T183142Z | 2026-11-02 03:40 | 7 | 83,713 | 748,949,132 | ok |
| 7 | marts.agg_traffic_person_daily | 20261101T183142Z | 2026-11-02 03:40 | 10 | 805,771 | 57,510,275 | ok |
| 7 | marts.agg_search_daily | 20261101T183142Z | 2026-11-02 03:40 | 15 | 11,118 | 4,441,408 | ok |
| 7 | marts.lst_search_query_daily | 20261101T183142Z | 2026-11-02 03:40 | 9 | 43,066 | 4,276,849 | ok |
| 7 | marts.exp_search_ranker_request | 20261101T183142Z | 2026-11-02 03:40 | 6 | 12,323 | 1,352,381 | ok |
| 7 | marts.agg_eval_ops_weekly | 20261101T183142Z | 2026-11-02 03:41 | 6 | 88 | 8,461,025 | ok |
| 7 | marts.lst_eval_rater_weekly | 20261101T183142Z | 2026-11-02 03:41 | 7 | 480 | 7,411,049 | ok |
| 7 | marts.lst_eval_batch_weekly | 20261101T183142Z | 2026-11-02 03:41 | 7 | 59 | 1,753,035 | ok |
| 7 | marts.ml_ranker_pair_eval | 20261101T184603Z | 2026-11-02 03:46 | 6 | 11,195 | 1,388,595 | ok |
| 7 | marts.ml_ranker_query_eval | 20261101T184603Z | 2026-11-02 03:46 | 5 | 505 | 174,925 | ok |
| 7 | marts.ml_ranker_feature | 20261101T184603Z | 2026-11-02 03:46 | 5 | 14 | 873 | ok |
| 7 | marts.lst_venue_snapshot | 20261103T032512Z | 2026-11-03 12:25 | 8 | 1,800 | 644,329,399 | ok |
| 7 | marts.lst_eval_query_batch | 20261103T063658Z | 2026-11-03 15:37 | 5 | 5,132 | 4,777,151 | ok |
| 8 | ops.reconciliation | 20261103T063711Z | 2026-11-03 15:37 | 7 | 0 | 786,941,995 | ok |
| 9 | ops.freshness | 20261103T063738Z | 2026-11-03 15:37 | 11 | 68 | 31,461,634 | ok |

