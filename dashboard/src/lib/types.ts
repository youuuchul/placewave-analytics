export type Channel1 = 'paid' | 'non_paid'
export type Platform = 'ios' | 'android' | 'web'
export type MemberSeg = 'member' | 'guest'

export interface Seg {
  channel1: Channel1
  device_platform: Platform
  member_seg: MemberSeg
}

export interface DailyMetric extends Seg {
  kst_date: string
  persons: number
  new_persons: number
  sessions: number
  engaged_sessions: number
  explorers: number
  detail_viewers: number
  signups: number
  apply_viewers: number
  applies: number
  payers: number
  pay_count: number
  pay_amount: number
  cancels: number
  subscribers?: number
  sub_payers?: number
}

export interface HourlyMetric extends Seg {
  kst_date: string
  kst_hour: number
  persons: number
  sessions: number
  applies: number
  pay_count: number
}

export interface DailyChannel extends Seg {
  kst_date: string
  channel2: string
  channel3: string
  sessions: number
  persons: number
  new_persons: number
  signups: number
  applies: number
  payers: number
  pay_amount: number
}

export interface DailyAd {
  kst_date: string
  campaign_id: string
  campaign_name: string
  spend: number
  impressions: number
  clicks: number
  sessions: number
  persons: number
  active_persons: number
  signups: number
  applies: number
  payers: number
  pay_amount: number
  new_persons?: number
}

export interface DailyEvent {
  kst_date: string
  event_id: number
  event_name: string
  venue_name: string
  event_type: string
  price_tier: string
  detail_viewers: number
  applies: number
  pay_count: number
  pay_amount: number
  cancels: number
}

export interface DailyVenue {
  kst_date: string
  venue_id: number
  venue_name: string
  region: string
  genre: string
  detail_viewers: number
  applies: number
  pay_count: number
}

export type FunnelStep = 'landing' | 'detail' | 'signup' | 'apply_view' | 'payment'

export interface FunnelDaily extends Seg {
  kst_date: string
  step: FunnelStep
  persons: number
}

export interface WeeklyCohort extends Seg {
  cohort_week: string
  week_offset: number
  cohort_size: number
  retained: number
}

export interface MonthlyCohort {
  cohort_month: string
  month_offset: number
  member_seg: MemberSeg
  cohort_size: number
  retained: number
}

export interface WeeklyActivity extends Seg {
  week_start: string
  wau: number
  new_persons: number
  returning_persons: number
  two_plus_days: number
}

export interface MonthlySummary {
  month: string
  persons: number
  new_persons: number
  signups: number
  applies: number
  pay_count: number
  pay_amount: number
  cancels: number
  w1_retention: number | null
  top_channel: string | null
  gmv_amount?: number
  fee_amount?: number
  membership_amount?: number
  partner_plan_amount?: number
  platform_revenue?: number
  ad_spend?: number
  active_subscribers_eom?: number
  partner_total_eom?: number
  registered_total_eom?: number
}

export type RevenueKind = 'ticket' | 'membership' | 'partner_plan'
export type FeeTier = 'none' | 'basic' | 'pro'

/**
 * 티켓 행: gmv − discount = paid(환불 주문 제외), net = 수수료, pay_count 는 환불 포함(실결제 = pay_count − refund_count).
 * 멤버십·파트너 플랜 행: gmv 없음(null), net = 매출.
 */
export interface DailyRevenue {
  kst_date: string
  kind: RevenueKind
  fee_tier: FeeTier | null
  pay_count: number
  gmv_amount: number | null
  paid_amount: number
  discount_amount: number
  refund_count: number
  refund_amount: number
  net_amount: number
  payers: number
}

export type ContractPlan = 'basic' | 'pro' | 'all'

export interface MonthlyContract {
  month: string
  plan: ContractPlan
  contracts_bom: number
  new_contracts: number
  churned_contracts: number
  upgrades: number
  downgrades: number
  contracts_eom: number
  mrr_bom: number
  mrr_new: number
  mrr_expansion: number
  mrr_contraction: number
  mrr_churn: number
  mrr_eom: number
  arpa: number | null
}

export interface ContractCohort {
  cohort_month: string
  month_offset: number
  cohort_size: number
  retained: number
  mrr_retained: number
}

export interface SubscriptionCohort {
  cohort_month: string
  month_offset: number
  cohort_size: number
  retained: number
}

export interface DailySubscription {
  kst_date: string
  active_subscribers: number
  new_subscribers: number
  churned_subscribers: number
  mrr: number
  subscriber_ticket_payers: number
  subscriber_ticket_amount: number
  discount_amount?: number
}

export interface DailyVenueRegistry {
  kst_date: string
  region: string
  registered_total: number
  partner_total: number
  new_registered: number
  new_contracts: number
  churned_contracts: number
  mrr_basic: number
  mrr_pro: number
}

export interface VenueRegistry {
  venue_id: number
  name: string
  region: string
  district: string
  lat: number
  lng: number
  genre: string
  venue_type: string
  capacity_band: string
  registered_date: string
  is_partner: boolean
  plan: string | null
  contract_start_date: string | null
  contract_end_date: string | null
  events_365d: number
  ticket_amount_365d: number
  detail_viewers_28d: number
  status?: string
  as_of_date?: string
}

export type AudienceId = 'new' | 'returning' | 'paid_inflow' | 'past_payer' | 'apply_no_pay' | 'explorer_only'

export interface WeeklyAudienceFunnel extends Seg {
  week_start: string
  audience_id: AudienceId
  step: FunnelStep
  persons: number
}

export interface WeeklyPath extends Seg {
  week_start: string
  step: number
  from_screen: string
  to_screen: string
  sessions: number
}

export interface DailySearch extends Seg {
  kst_date: string
  query_intent: string
  ranker_version: string
  searches: number
  zero_result_searches: number
  result_searches: number
  clicked_searches: number
  first_click_position_sum: number
  first_click_position_sq_sum: number
  top3_clicks: number
  reformulated_searches: number
  search_sessions: number
  search_sessions_applied: number
  latency_ms_sum: number
  ga_logged_searches: number
}

export interface DailyQuery extends Seg {
  kst_date: string
  query_norm: string
  query_intent: string
  searches: number
  zero_result_searches: number
  result_searches: number
  clicked_searches: number
  reformulated_searches: number
  /** 검색팀 배치(실패·상위·무작위 출처)에 편입된 날 전부, 쉼표 구분 오름차순 */
  eval_dates: string | null
}

/** 순위 모델 오프라인 평가 쌍 (검색어 × 후보). 순위는 결과가 없는 방식이면 null */
export interface RankerEval {
  query_norm: string
  query_intent: string
  query_term: string | null
  fold: number
  item_type: string
  item_id: number
  label: number
  n_labels: number
  popularity: number
  is_v1_match: boolean
  model_score: number | null
  rank_popularity: number | null
  rank_model: number | null
}

/** 검색어 해석 오프라인 평가 (설계서 기준선 2주의 검색어) */
export interface RankerQueryEval {
  query_norm: string
  query_intent: string
  query_term: string | null
  is_v1_match: boolean
  requests: number
  zero_results: number
}

/** 순위 모델 피처 중요도 (최종 모델 분할 이득) */
export interface RankerFeature {
  model_version: string
  feature: string
  feature_group: string
  gain: number
  gain_share: number
  splits: number
}

/** 랭킹 A/B 실험 요청 단위 마트 (세션 시작일 2026-06-22 ~ 07-26). 배정은 기기 해시 규칙을 실험 전 기간에도 붙인 값 */
export interface ExpRankerRequest extends Seg {
  kst_date: string
  request_id: string
  client_id: string
  person_id: string | null
  arm: 'control' | 'treatment'
  ranker_version: string
  query_intent: string
  is_zero_result: boolean
  is_clicked: boolean
  first_click_position: number | null
  is_reformulated: boolean
  latency_ms: number
  is_session_first: boolean
  did_session_apply: boolean
}

export interface WeeklyEvalOps {
  week_start: string
  requester: string
  rater_group: string
  guideline_version: string
  labels: number
  rework_labels: number
  handle_seconds: number
  gold_labels: number
  gold_correct: number
  final_labels: number
  label_pairs: number
  agree_pairs: number
  labels_g0: number
  labels_g1: number
  labels_g2: number
  labels_g3: number
  tasks_completed: number
}

export interface WeeklyRater {
  week_start: string
  rater_id: string
  requester: string
  rater_group: string
  labels: number
  rework_labels: number
  handle_seconds: number
  gold_labels: number
  gold_correct: number
  label_pairs: number
  agree_pairs: number
}

export interface WeeklyBatch {
  week_start: string
  batch_id: string
  requester: string
  purpose: string
  guideline_version: string
  priority: number
  created_date: string
  due_date: string
  as_of_date: string
  target_tasks: number
  done_tasks: number
  done_in_week: number
  remaining_tasks: number
  recent_done_14d: number
  days_to_due: number
}

export interface EvalQueryBatch {
  batch_id: string
  requester: string
  purpose: string
  created_date: string
  query_norm: string
  query_source: string
  tasks: number
  relevant_tasks: number
  top3_tasks: number
  top3_relevant_tasks: number
}

export interface Meta {
  to_date: string
  from_date: string
  built_at: string
  source?: string
  tables: Record<string, number>
}

export interface Data {
  meta: Meta
  files: Partial<Record<LazyKey | 'person_day_meta' | 'person_day_gz', string>>
  agg_traffic_daily: DailyMetric[]
  agg_ads_campaign_daily: DailyAd[]
  agg_funnel_daily: FunnelDaily[]
  coh_traffic_weekly: WeeklyCohort[]
  coh_traffic_monthly: MonthlyCohort[]
  agg_traffic_weekly: WeeklyActivity[]
  agg_summary_monthly: MonthlySummary[]
  agg_funnel_audience_weekly?: WeeklyAudienceFunnel[]
  agg_revenue_daily?: DailyRevenue[]
  agg_member_subscription_daily?: DailySubscription[]
  agg_venue_district_daily?: DailyVenueRegistry[]
  lst_venue_snapshot?: VenueRegistry[]
  agg_venue_contract_monthly?: MonthlyContract[]
  coh_venue_contract_monthly?: ContractCohort[]
  coh_member_subscription_monthly?: SubscriptionCohort[]
  agg_eval_ops_weekly?: WeeklyEvalOps[]
  lst_eval_rater_weekly?: WeeklyRater[]
  lst_eval_batch_weekly?: WeeklyBatch[]
  ml_ranker_query_eval?: RankerQueryEval[]
  ml_ranker_feature?: RankerFeature[]
}

export interface LazyTables {
  agg_traffic_hourly: HourlyMetric[]
  agg_traffic_channel_daily: DailyChannel[]
  lst_venue_daily: DailyVenue[]
  lst_event_daily: DailyEvent[]
  agg_funnel_path_weekly: WeeklyPath[]
  agg_search_daily: DailySearch[]
  lst_search_query_daily: DailyQuery[]
  exp_search_ranker_request: ExpRankerRequest[]
  ml_ranker_pair_eval: RankerEval[]
  lst_eval_query_batch: EvalQueryBatch[]
  agg_traffic_person_daily: PersonDay
}

export type LazyKey = keyof LazyTables

/** agg_traffic_person_daily.bin 을 읽은 그대로. 행 i = w[2i], w[2i+1] (비트 배치는 persons.ts). 날짜 순 정렬. */
export interface PersonDay {
  base_date: string
  codes: { c: string[]; p: string[]; m: string[] }
  n: number
  w: Uint32Array
}
