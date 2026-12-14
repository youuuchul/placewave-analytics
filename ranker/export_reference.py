"""보고서 '검색 로그·테이블' · '클릭 모델' 단계가 보여 줄 참고 데이터를 내보낸다.

손으로 적지 않는다: 로그 예시 행은 원본 로그에서 규칙으로 고르고, 클릭 모델 숫자는 생성기 상수를 그대로 읽는다.
    로그 예시   A/B 첫날(SAMPLE_DATE, KST) 요청 중 기존 랭킹 0건 SAMPLE_N 개 + 새 랭킹 클릭 있는 요청 SAMPLE_N 개(시각순)
    클릭 모델   generator/search_engine.py 의 EXAMINE · ATTRACT · NOISE · FLOOR · LATENCY_MEDIAN

실행(레포 루트):
    python -m ranker.export_reference data/raw
출력:
    dashboard/public/demo/search_reference.json
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from generator import search_engine as se

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "dashboard" / "public" / "demo" / "search_reference.json"
SAMPLE_DATE = "2026-07-13"
SAMPLE_N = 3
KST = timezone(timedelta(hours=9))


def kst_date(ts: str) -> str:
    return datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(KST).date().isoformat()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("raw", type=Path)
    a = ap.parse_args()

    clicks: dict[str, list[dict]] = {}
    n_clicks = 0
    with open(a.raw / "search_click_log.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            n_clicks += 1
            clicks.setdefault(r["request_id"], []).append(r)

    zero, clicked, n_search = [], [], 0
    with gzip.open(a.raw / "search_log.ndjson.gz", "rt", encoding="utf-8") as f:
        for line in f:
            n_search += 1
            r = json.loads(line)
            if kst_date(r["requested_at"]) != SAMPLE_DATE:
                continue
            if r["ranker_version"] == "v1" and r["results_count"] == 0 and len(zero) < SAMPLE_N:
                zero.append(r)
            elif r["ranker_version"] == "v2" and r["request_id"] in clicks and len(clicked) < SAMPLE_N:
                clicked.append(r)
    picked = sorted(zero + clicked, key=lambda r: r["requested_at"])
    search_rows = [
        {
            "request_id": r["request_id"],
            "requested_at": r["requested_at"],
            "query_raw": r["query_raw"],
            "query_intent": r["query_intent"],
            "ranker_version": r["ranker_version"],
            "results_count": r["results_count"],
            "results_top3": [[x["position"], x["item_type"], x["item_id"]] for x in r["results"][:3]],
            "latency_ms": r["latency_ms"],
        }
        for r in picked
    ]
    click_rows = [
        {k: c[k] for k in ("request_id", "clicked_at", "position", "item_type", "item_id")}
        for r in picked
        for c in clicks.get(r["request_id"], [])
    ]
    out = {
        "sample_date": SAMPLE_DATE,
        "rows": {"search_log": n_search, "search_click_log": n_clicks},
        "search_log": search_rows,
        "search_click_log": click_rows,
        "click_model": {
            "top_n": se.TOP_N,
            "examine": [round(x, 4) for x in se.EXAMINE],
            "attract": {str(k): v for k, v in se.ATTRACT.items()},
            "noise": se.NOISE,
            "floor": se.FLOOR,
            "latency_median": se.LATENCY_MEDIAN,
        },
    }
    DEST.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{DEST.relative_to(ROOT)}: 검색 {len(search_rows)}행 · 클릭 {len(click_rows)}행 (원본 {n_search:,} · {n_clicks:,})")


if __name__ == "__main__":
    main()
