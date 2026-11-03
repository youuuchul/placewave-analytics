"""BigQuery 마트 → dashboard/public/data/ 분할 추출기.

marts 데이터셋의 표 29개를 개인 GCP 래퍼(scripts/bq.sh)로 읽어 분할 파일로 쓴다.
조회는 SELECT 뿐이며 표를 만들거나 바꾸지 않는다. 마트가 적재된 뒤에 실행한다.
마지막 검사 실행(ops.reconciliation)에 차단 검사 실패가 있거나 그 뒤 마트가 다시 만들어졌으면 추출하지 않는다.

    uv run dashboard/scripts/extract.py
    uv run dashboard/scripts/extract.py --from-json /tmp/sample.json   # BigQuery 없이 합친 JSON 을 분할만

출력(계약은 docs/dashboard.md §4):
    index.json                     meta + files + 첫 화면 표(고정 이름)
    <표>.<해시8>.json              지연 표(행 배열)
    agg_traffic_person_daily.<해시8>.bin         행당 8바이트 고정 바이너리
    agg_traffic_person_daily.<해시8>.pdz         위 바이너리의 gzip -9(전송용, 로더가 브라우저에서 푼다)
    agg_traffic_person_daily.meta.<해시8>.json   base_date·codes·rows·비트 배치
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import re
import subprocess
import sys
from array import array
from datetime import UTC, date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BQ = ROOT / "scripts" / "bq.sh"
DATASET = "marts"

SEG = ["channel1", "device_platform", "member_seg"]

# 화면이 필요할 때 따로 받는 표. 나머지 표는 index.json 에 넣는다.
LAZY = [
    "agg_traffic_hourly",
    "agg_traffic_channel_daily",
    "lst_venue_daily",
    "lst_event_daily",
    "agg_funnel_path_weekly",
    "agg_search_daily",
    "lst_search_query_daily",
    "exp_search_ranker_request",
    "ml_ranker_pair_eval",
    "lst_eval_query_batch",
]

# agg_traffic_person_daily.bin 비트 배치: (필드, 워드, 시작 비트, 비트 수). 리틀엔디언 Uint32 2개 = 행당 8바이트.
PD_BITS = [("pk", 0, 0, 20), ("d", 0, 20, 9), ("c", 0, 29, 1), ("p", 0, 30, 2), ("m", 1, 0, 1), ("f", 1, 1, 16)]
HASHED = re.compile(r"^[a-z_]+(\.meta)?\.[0-9a-f]{8}\.(json|bin|pdz)$")

# 표 이름 → (열 목록, 정렬 열). 열 이름은 docs/architecture.md §2 marts 와 docs/dashboard.md 계약을 따른다.
TABLES: dict[str, tuple[list[str], list[str]]] = {
    "ml_ranker_pair_eval": (
        [
            "query_norm",
            "query_intent",
            "query_term",
            "fold",
            "item_type",
            "item_id",
            "label",
            "n_labels",
            "popularity",
            "is_v1_match",
            "model_score",
            "rank_popularity",
            "rank_model",
        ],
        ["query_norm", "item_type", "item_id"],
    ),
    "ml_ranker_query_eval": (
        ["query_norm", "query_intent", "query_term", "is_v1_match", "requests", "zero_results"],
        ["query_norm"],
    ),
    "ml_ranker_feature": (
        ["model_version", "feature", "feature_group", "gain", "gain_share", "splits"],
        ["feature"],
    ),
    "agg_search_daily": (
        [
            "kst_date",
            "query_intent",
            "ranker_version",
            *SEG,
            "searches",
            "zero_result_searches",
            "result_searches",
            "clicked_searches",
            "first_click_position_sum",
            "first_click_position_sq_sum",
            "top3_clicks",
            "reformulated_searches",
            "search_sessions",
            "search_sessions_applied",
            "latency_ms_sum",
            "ga_logged_searches",
        ],
        ["kst_date", "query_intent", "ranker_version"],
    ),
    "lst_search_query_daily": (
        [
            "kst_date",
            "query_norm",
            *SEG,
            "query_intent",
            "searches",
            "zero_result_searches",
            "result_searches",
            "clicked_searches",
            "reformulated_searches",
            "eval_dates",
        ],
        ["kst_date", "query_norm"],
    ),
    "exp_search_ranker_request": (
        [
            "kst_date",
            "request_id",
            "client_id",
            "person_id",
            "arm",
            "ranker_version",
            "query_intent",
            *SEG,
            "is_zero_result",
            "is_clicked",
            "first_click_position",
            "is_reformulated",
            "latency_ms",
            "is_session_first",
            "did_session_apply",
        ],
        ["kst_date", "request_id"],
    ),
    "agg_eval_ops_weekly": (
        [
            "week_start",
            "requester",
            "rater_group",
            "guideline_version",
            "labels",
            "rework_labels",
            "handle_seconds",
            "gold_labels",
            "gold_correct",
            "final_labels",
            "label_pairs",
            "agree_pairs",
            "labels_g0",
            "labels_g1",
            "labels_g2",
            "labels_g3",
            "tasks_completed",
        ],
        ["week_start", "requester", "rater_group", "guideline_version"],
    ),
    "lst_eval_rater_weekly": (
        [
            "week_start",
            "rater_id",
            "requester",
            "rater_group",
            "labels",
            "rework_labels",
            "handle_seconds",
            "gold_labels",
            "gold_correct",
            "label_pairs",
            "agree_pairs",
        ],
        ["week_start", "rater_id", "requester"],
    ),
    "lst_eval_batch_weekly": (
        [
            "week_start",
            "batch_id",
            "requester",
            "purpose",
            "guideline_version",
            "priority",
            "created_date",
            "due_date",
            "as_of_date",
            "target_tasks",
            "done_tasks",
            "done_in_week",
            "remaining_tasks",
            "recent_done_14d",
            "days_to_due",
        ],
        ["week_start", "batch_id"],
    ),
    "lst_eval_query_batch": (
        [
            "batch_id",
            "requester",
            "purpose",
            "created_date",
            "query_norm",
            "query_source",
            "tasks",
            "relevant_tasks",
            "top3_tasks",
            "top3_relevant_tasks",
        ],
        ["batch_id", "query_norm"],
    ),
    "agg_traffic_daily": (
        [
            "kst_date",
            *SEG,
            "persons",
            "new_persons",
            "sessions",
            "engaged_sessions",
            "explorers",
            "detail_viewers",
            "signups",
            "apply_viewers",
            "applies",
            "payers",
            "pay_count",
            "pay_amount",
            "cancels",
            "subscribers",
            "sub_payers",
        ],
        ["kst_date"],
    ),
    "agg_traffic_hourly": (
        ["kst_date", "kst_hour", *SEG, "persons", "sessions", "applies", "pay_count"],
        ["kst_date", "kst_hour"],
    ),
    "agg_traffic_channel_daily": (
        [
            "kst_date",
            "channel1",
            "channel2",
            "channel3",
            "device_platform",
            "member_seg",
            "sessions",
            "persons",
            "new_persons",
            "signups",
            "applies",
            "payers",
            "pay_amount",
        ],
        ["kst_date"],
    ),
    "agg_ads_campaign_daily": (
        [
            "kst_date",
            "campaign_id",
            "campaign_name",
            "spend",
            "impressions",
            "clicks",
            "sessions",
            "persons",
            "new_persons",
            "active_persons",
            "signups",
            "applies",
            "payers",
            "pay_amount",
        ],
        ["kst_date", "campaign_id"],
    ),
    "lst_event_daily": (
        [
            "kst_date",
            "event_id",
            "event_name",
            "venue_name",
            "event_type",
            "price_tier",
            "detail_viewers",
            "applies",
            "pay_count",
            "pay_amount",
            "cancels",
        ],
        ["kst_date", "event_id"],
    ),
    "lst_venue_daily": (
        ["kst_date", "venue_id", "venue_name", "region", "genre", "detail_viewers", "applies", "pay_count"],
        ["kst_date", "venue_id"],
    ),
    "agg_funnel_daily": (["kst_date", "step", *SEG, "persons"], ["kst_date"]),
    "coh_traffic_weekly": (
        ["cohort_week", "week_offset", *SEG, "cohort_size", "retained"],
        ["cohort_week", "week_offset"],
    ),
    "coh_traffic_monthly": (
        ["cohort_month", "month_offset", "member_seg", "cohort_size", "retained"],
        ["cohort_month", "month_offset"],
    ),
    "agg_traffic_weekly": (
        ["week_start", *SEG, "wau", "new_persons", "returning_persons", "two_plus_days"],
        ["week_start"],
    ),
    "agg_funnel_audience_weekly": (
        ["week_start", "audience_id", "step", *SEG, "persons"],
        ["week_start", "audience_id"],
    ),
    "agg_funnel_path_weekly": (
        ["week_start", *SEG, "step", "from_screen", "to_screen", "sessions"],
        ["week_start", "step"],
    ),
    "agg_summary_monthly": (
        [
            "month",
            "persons",
            "new_persons",
            "signups",
            "applies",
            "pay_count",
            "pay_amount",
            "cancels",
            "w1_retention",
            "top_channel",
            "gmv_amount",
            "fee_amount",
            "membership_amount",
            "partner_plan_amount",
            "platform_revenue",
            "ad_spend",
            "active_subscribers_eom",
            "partner_total_eom",
            "registered_total_eom",
        ],
        ["month"],
    ),
    "agg_revenue_daily": (
        [
            "kst_date",
            "kind",
            "fee_tier",
            "pay_count",
            "gmv_amount",
            "paid_amount",
            "discount_amount",
            "refund_count",
            "refund_amount",
            "net_amount",
            "payers",
        ],
        ["kst_date", "kind", "fee_tier"],
    ),
    "agg_member_subscription_daily": (
        [
            "kst_date",
            "active_subscribers",
            "new_subscribers",
            "churned_subscribers",
            "mrr",
            "subscriber_ticket_payers",
            "subscriber_ticket_amount",
            "discount_amount",
        ],
        ["kst_date"],
    ),
    "agg_venue_district_daily": (
        [
            "kst_date",
            "region",
            "registered_total",
            "partner_total",
            "new_registered",
            "new_contracts",
            "churned_contracts",
            "mrr_basic",
            "mrr_pro",
        ],
        ["kst_date", "region"],
    ),
    "lst_venue_snapshot": (
        [
            "venue_id",
            "name",
            "region",
            "district",
            "lat",
            "lng",
            "genre",
            "venue_type",
            "capacity_band",
            "registered_date",
            "is_partner",
            "plan",
            "contract_start_date",
            "contract_end_date",
            "events_365d",
            "ticket_amount_365d",
            "detail_viewers_28d",
            "status",
            "as_of_date",
        ],
        ["venue_id"],
    ),
    "agg_venue_contract_monthly": (
        [
            "month",
            "plan",
            "contracts_bom",
            "new_contracts",
            "churned_contracts",
            "upgrades",
            "downgrades",
            "contracts_eom",
            "mrr_bom",
            "mrr_new",
            "mrr_expansion",
            "mrr_contraction",
            "mrr_churn",
            "mrr_eom",
            "arpa",
        ],
        ["month", "plan"],
    ),
    "coh_venue_contract_monthly": (
        ["cohort_month", "month_offset", "cohort_size", "retained", "mrr_retained"],
        ["cohort_month", "month_offset"],
    ),
    "coh_member_subscription_monthly": (
        ["cohort_month", "month_offset", "cohort_size", "retained"],
        ["cohort_month", "month_offset"],
    ),
}

STRING_COLS = {
    "kst_date",
    "cohort_week",
    "week_start",
    "cohort_month",
    "month",
    "step",
    "channel1",
    "channel2",
    "channel3",
    "device_platform",
    "member_seg",
    "campaign_id",
    "campaign_name",
    "event_name",
    "venue_name",
    "event_type",
    "price_tier",
    "region",
    "genre",
    "top_channel",
    "audience_id",
    "from_screen",
    "to_screen",
    "kind",
    "fee_tier",
    "name",
    "district",
    "venue_type",
    "capacity_band",
    "registered_date",
    "plan",
    "contract_start_date",
    "contract_end_date",
    "status",
    "as_of_date",
    "query_intent",
    "ranker_version",
    "query_norm",
    "first_eval_date",
    "first_failed_eval_date",
    "eval_dates",
    "requester",
    "rater_group",
    "guideline_version",
    "rater_id",
    "batch_id",
    "purpose",
    "query_source",
    "created_date",
    "due_date",
    "request_id",
    "client_id",
    "person_id",
    "arm",
    "query_term",
    "item_type",
    "model_version",
    "feature",
    "feature_group",
}
FLOAT_COLS = {"w1_retention", "lat", "lng", "model_score", "gain", "gain_share"}
BOOL_COLS = {
    "is_partner",
    "is_zero_result",
    "is_clicked",
    "is_reformulated",
    "is_session_first",
    "did_session_apply",
    "is_v1_match",
}
MONTH_COLS = {"cohort_month", "month"}
# 표마다 타입이 다른 열: agg_funnel_path_weekly.step 은 정수 1~4 (agg_funnel_daily.step 은 문자열)
INT_OVERRIDE: dict[str, set[str]] = {"agg_funnel_path_weekly": {"step"}}


def query(sql: str) -> list[dict]:
    """bq.sh 래퍼로 SELECT 를 실행하고 JSON 행을 돌려준다.

    Args:
        sql: 표준 SQL SELECT 문.

    Returns:
        행 목록. bq JSON 출력은 모든 값을 문자열로 준다.
    """
    res = subprocess.run(
        [str(BQ), "query", "--format=json", "--max_rows=2000000", "--quiet", sql],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(res.stdout or "[]")


def coerce(col: str, value: str | None, table: str = "") -> object:
    """bq 문자열 값을 계약 타입으로 바꾼다.

    Args:
        col: 열 이름.
        value: bq 가 준 값.
        table: 표 이름. INT_OVERRIDE 판정에 쓴다.

    Returns:
        문자열·정수·실수·불리언 또는 None.
    """
    if value is None:
        return None
    if col in INT_OVERRIDE.get(table, set()):
        return int(value)
    if col in MONTH_COLS:
        return str(value)[:7]
    if col in STRING_COLS:
        return str(value)
    if col in FLOAT_COLS:
        return float(value)
    if col in BOOL_COLS:
        return str(value).lower() == "true"
    return int(value)


def agg_traffic_person_daily() -> dict:
    """marts.agg_traffic_person_daily 를 열 배열 형식으로 압축한다.

    d 는 base_date 로부터의 일수, c·p·m 은 codes 의 인덱스, f 는 플래그 비트 정수다.

    Returns:
        {"base_date", "cols", "codes", "rows"} 사전.
    """
    rows = query(
        "SELECT CAST(kst_date AS STRING) AS kst_date, person_key, channel1, device_platform, member_seg, flags "
        f"FROM {DATASET}.agg_traffic_person_daily ORDER BY kst_date, person_key"
    )
    if not rows:
        raise SystemExit("agg_traffic_person_daily 가 비어 있다 — 마트 적재를 먼저 확인")
    codes = {
        "c": sorted({r["channel1"] for r in rows}),
        "p": sorted({r["device_platform"] for r in rows}),
        "m": sorted({r["member_seg"] for r in rows}),
    }
    idx = {k: {v: i for i, v in enumerate(vs)} for k, vs in codes.items()}
    base = date.fromisoformat(rows[0]["kst_date"])
    packed = [
        [
            int(r["person_key"]),
            (date.fromisoformat(r["kst_date"]) - base).days,
            idx["c"][r["channel1"]],
            idx["p"][r["device_platform"]],
            idx["m"][r["member_seg"]],
            int(r["flags"]),
        ]
        for r in rows
    ]
    return {"base_date": base.isoformat(), "cols": ["pk", "d", "c", "p", "m", "f"], "codes": codes, "rows": packed}


def check_gate() -> None:
    """마지막 검사 실행이 화면에 올릴 마트를 보증하는지 확인한다.

    대조·무결성(차단) 검사가 하나라도 실패했거나, 검사 기록이 없거나, 그 검사 뒤 load_all.sh 1~7단계가
    다시 돌았으면 추출하지 않고 끝낸다. 범위(경보) 검사는 범위 밖 항목만 출력한다.
    """
    rows = query(
        "WITH r AS (SELECT * FROM ops.reconciliation WHERE run_id = (SELECT MAX(run_id) FROM ops.reconciliation)) "
        "SELECT ANY_VALUE(run_id) AS run_id, COUNTIF(category != 'range') AS blocking, "
        "STRING_AGG(IF(category != 'range' AND NOT passed, check_id, NULL), ' ' ORDER BY check_id) AS failed, "
        "STRING_AGG(IF(category = 'range' AND NOT passed, check_id, NULL), ' ' ORDER BY check_id) AS warned, "
        "(SELECT COUNT(*) FROM ops.build_log WHERE SAFE_CAST(step AS INT64) BETWEEN 1 AND 7 "
        "AND started_at > (SELECT MAX(checked_at) FROM r)) AS rebuilt "
        "FROM r"
    )
    g = rows[0] if rows else {}
    run_id, failed, warned = g.get("run_id"), g.get("failed") or "", g.get("warned") or ""
    blocking, rebuilt = int(g.get("blocking") or 0), int(g.get("rebuilt") or 0)
    if run_id is None or blocking == 0:
        raise SystemExit("ops.reconciliation 에 검사 기록이 없다. load_all.sh 8단계를 먼저 실행")
    if failed:
        raise SystemExit(f"검사 run {run_id} 차단 검사 실패({failed}). 원인을 고쳐 다시 적재·검사한 뒤 추출")
    if rebuilt:
        raise SystemExit(f"검사 run {run_id} 뒤에 1~7단계가 {rebuilt}번 다시 돌았다. load_all.sh 8단계를 다시 실행")
    print(f"검사 run {run_id}: 차단 {blocking}/{blocking} 통과, 경보 범위 밖 {warned or '없음'}")


def fetch() -> dict:
    """검사 게이트를 확인한 뒤 마트를 읽어 합친 사전(meta + 표 + agg_traffic_person_daily)을 만든다.

    Returns:
        {"meta", <표>: 행 배열, "agg_traffic_person_daily": 열 배열 사전}.
    """
    check_gate()
    out: dict[str, object] = {}
    for table, (cols, order) in TABLES.items():
        ints = INT_OVERRIDE.get(table, set())
        select = ", ".join(f"CAST({c} AS STRING) AS {c}" if c in STRING_COLS and c not in ints else c for c in cols)
        sql = f"SELECT {select} FROM {DATASET}.{table} ORDER BY {', '.join(order)}"
        rows = query(sql)
        out[table] = [{c: coerce(c, r.get(c), table) for c in cols} for r in rows]
        print(f"{table:22s} {len(out[table]):>8,d}")

    out["agg_traffic_person_daily"] = agg_traffic_person_daily()
    print(f"{'agg_traffic_person_daily':22s} {len(out['agg_traffic_person_daily']['rows']):>8,d}")

    dates = [r["kst_date"] for r in out["agg_traffic_daily"]]
    if not dates:
        raise SystemExit("agg_traffic_daily 가 비어 있다 — 마트 적재를 먼저 확인")
    meta = {
        "to_date": max(dates),
        "from_date": min(dates),
        "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "source": "bigquery",
        "tables": {k: len(v["rows"]) if isinstance(v, dict) else len(v) for k, v in out.items()},
    }
    return {"meta": meta, **out}


def pack_person_day(pd: dict) -> tuple[bytes, dict]:
    """열 배열 agg_traffic_person_daily 를 행당 8바이트 바이너리와 메타로 바꾼다.

    Args:
        pd: {"base_date", "cols", "codes", "rows"} 사전. rows 는 날짜·사람 키 순.

    Returns:
        (바이너리, 메타 사전).
    """
    ix = {c: pd["cols"].index(c) for c in ("pk", "d", "c", "p", "m", "f")}
    words = array("I")
    if words.itemsize != 4:
        raise SystemExit("array('I') 가 4바이트가 아니다")
    for r in pd["rows"]:
        w = [0, 0]
        for name, wi, lo, n in PD_BITS:
            v = r[ix[name]]
            if not 0 <= v < (1 << n):
                raise SystemExit(f"agg_traffic_person_daily.{name}={v} 가 {n}비트를 넘는다 — PD_BITS 를 늘린다")
            w[wi] |= v << lo
        words.extend(w)
    if sys.byteorder == "big":
        words.byteswap()
    meta = {
        "base_date": pd["base_date"],
        "codes": pd["codes"],
        "rows": len(pd["rows"]),
        "row_bytes": 8,
        "layout": [{"field": f, "word": w, "shift": lo, "bits": n} for f, w, lo, n in PD_BITS],
    }
    return words.tobytes(), meta


def dump(obj: object) -> bytes:
    """계약 JSON 직렬화(공백 없음, 한글 그대로)."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def hashed(stem: str, body: bytes, ext: str) -> str:
    """내용 해시 8자리를 붙인 파일 이름."""
    return f"{stem}.{hashlib.sha256(body).hexdigest()[:8]}.{ext}"


def split(data: dict, out_dir: Path) -> None:
    """합친 사전을 index.json + 지연 표 + agg_traffic_person_daily 바이너리로 나눠 쓴다.

    출력 폴더에 남은 이전 해시 파일은 지운다(이번에 쓴 파일과 index.json 만 남긴다).

    Args:
        data: fetch() 또는 합친 JSON 과 같은 모양의 사전.
        out_dir: 출력 폴더.
    """
    blobs: dict[str, bytes] = {}
    files: dict[str, str] = {}
    for key in LAZY:
        if key not in data:
            continue
        body = dump(data[key])
        files[key] = hashed(key, body, "json")
        blobs[files[key]] = body
    if data.get("agg_traffic_person_daily"):
        bin_body, pd_meta = pack_person_day(data["agg_traffic_person_daily"])
        meta_body = dump(pd_meta)
        gz_body = gzip.compress(bin_body, compresslevel=9, mtime=0)
        files["agg_traffic_person_daily"] = hashed("agg_traffic_person_daily", bin_body, "bin")
        files["person_day_gz"] = hashed("agg_traffic_person_daily", gz_body, "pdz")
        files["person_day_meta"] = hashed("agg_traffic_person_daily.meta", meta_body, "json")
        blobs[files["agg_traffic_person_daily"]] = bin_body
        blobs[files["person_day_gz"]] = gz_body
        blobs[files["person_day_meta"]] = meta_body

    index = {"meta": data["meta"], "files": files}
    index.update({k: v for k, v in data.items() if k not in ("meta", "agg_traffic_person_daily", *LAZY)})
    index_body = dump(index)

    out_dir.mkdir(parents=True, exist_ok=True)
    for name, body in blobs.items():
        (out_dir / name).write_bytes(body)
    (out_dir / "index.json").write_bytes(index_body)
    for old in out_dir.iterdir():
        if HASHED.match(old.name) and old.name not in blobs:
            old.unlink()
    for name in ["index.json", *blobs]:
        print(f"{name:40s} {(out_dir / name).stat().st_size / 1e6:6.2f}MB")


def main() -> None:
    """마트(또는 합친 JSON)를 읽어 분할 파일을 쓴다."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(ROOT / "dashboard" / "public" / "data"), help="출력 폴더")
    ap.add_argument("--from-json", help="BigQuery 대신 읽을 합친 JSON(이전 data.json·샘플 생성기 출력)")
    a = ap.parse_args()

    data = json.loads(Path(a.from_json).read_text(encoding="utf-8")) if a.from_json else fetch()
    split(data, Path(a.out))


if __name__ == "__main__":
    main()
