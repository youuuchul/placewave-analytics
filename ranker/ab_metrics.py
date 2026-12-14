"""A/B 기간 검색 지표를 생성기 원천(search_log · search_click_log)에서 바로 계산한다(포트폴리오 이후 재현 실험 비교용).

정의는 마트와 같다(docs/scenario_v3_search_eval.md §5, bigquery/sql/marts/agg_search_daily.sql).
    결과 0건 비율  results_count = 0 인 요청 ÷ 요청
    검색 성공률    결과를 1번 이상 누른 요청 ÷ 요청
    기간·배정      세션 시작일(KST, ga_session_id) 2026-07-13 ~ 07-26, 요청의 ranker_version(v1 대조군 · v2 실험군)
BigQuery 를 거치지 않으므로 마트의 세션 결합(int_traffic_session)은 하지 않는다. 기본 생성 데이터에서 포트폴리오 수치가
그대로 나오는지로 이 계산이 마트와 같은지 먼저 확인한다.

실행(레포 루트):
    python -m ranker.ab_metrics data/raw [다른/raw ...]
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
from collections import Counter
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
AB = (date(2026, 7, 13), date(2026, 7, 26))


def metrics(raw: Path) -> dict[str, dict[str, float]]:
    """랭킹 버전별 요청 수·결과 0건 비율·검색 성공률."""
    clicked = set()
    with open(raw / "search_click_log.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            clicked.add(r["request_id"])
    n: Counter[str] = Counter()
    zero: Counter[str] = Counter()
    ok: Counter[str] = Counter()
    with gzip.open(raw / "search_log.ndjson.gz", "rt", encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            d = datetime.fromtimestamp(int(r["ga_session_id"]), UTC).astimezone(KST).date()
            if not AB[0] <= d <= AB[1]:
                continue
            v = r["ranker_version"]
            n[v] += 1
            zero[v] += int(r["results_count"]) == 0
            ok[v] += r["request_id"] in clicked
    return {v: {"requests": n[v], "zero_rate": zero[v] / n[v], "success_rate": ok[v] / n[v]} for v in sorted(n)}


def main() -> None:
    """폴더마다 대조군·실험군 지표를 출력한다."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("raw", nargs="+", type=Path)
    a = ap.parse_args()
    for raw in a.raw:
        m = metrics(raw)
        print(f"[{raw}]")
        for v, x in m.items():
            print(f"  {v}: 요청 {x['requests']:,} · 결과 0건 {x['zero_rate']:.3f} · 검색 성공률 {x['success_rate']:.3f}")


if __name__ == "__main__":
    main()
