"""라벨 생성기 버그 진단: 정식 이름이 아닌 검색어(전체 상호·줄임말·앞부분 등)의 라벨이 0 으로 쏠리는지 본다.

원인: generator/search_eval.py 가 평가 과제의 참 등급을 검색어 원문으로 계산했다(cat.grades(query_raw)).
참 등급 규칙(generator/search_engine.py Catalog.grades)은 정식 이름(공간명 첫 단어·장르·상권·행사 유형)을 받으므로,
'brass signal hall' 처럼 전체 상호나 'edm' 같은 줄임말을 넣으면 공간명 규칙으로 떨어져 모든 후보가 0 이 된다.
라벨은 그 0 에 평가자 잡음이 얹힌 값이다. 검색 엔진(A/B)은 해석 뒤 정식 이름으로 정렬하므로 이 버그와 무관하다.

이 스크립트는 결과를 쓰지 않는다. 출력:
    1 해석 규칙별 검색어 수 · 라벨이 전부 0 인 검색어 수 · 관련 후보가 있어 NDCG 평균에 들어간 검색어 수
    2 교차 검증 NDCG@10: 지금(포트폴리오 0.873) vs 정식 이름 검색어만 남긴 값(버그 영향 제외)

실행(레포 루트):
    uv run --group ml python -m ranker.label_audit --cache
"""

from __future__ import annotations

import argparse
import json
import logging
from collections import Counter, defaultdict

from ranker.features import NAMES
from ranker.query import QueryParser
from ranker.train import NAMES_FILE, cross_scores, evaluate, load_inputs, prepare, rankings

logger = logging.getLogger("placewave.ranker.audit")


def main() -> None:
    """규칙별 라벨 분포와 버그 영향을 뺀 NDCG 를 출력한다."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cache", action="store_true", help="data/model/input_*.csv 가 있으면 BigQuery 대신 읽는다")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    data = load_inputs(a.cache)
    names = json.loads(NAMES_FILE.read_text(encoding="utf-8"))
    parser = QueryParser.load(
        list(names["genres"]),
        list(names["event_types"]),
        [r["name"] for r in names["regions"]],
        [v["venue_name"] for v in data["venues"]],
    )
    labels: dict[str, list[int]] = defaultdict(list)
    for r in data["pairs"]:
        labels[r["query_norm"]].append(int(r["label"]))
    rule = {q: parser.explain(q)[2] for q in labels}

    n, zero, rel = Counter(), Counter(), Counter()
    for q, ls in labels.items():
        n[rule[q]] += 1
        zero[rule[q]] += max(ls) == 0
        rel[rule[q]] += max(ls) > 0
    logger.info("%-12s %6s %10s %12s", "해석 규칙", "검색어", "라벨 전부 0", "NDCG 평균 포함")
    for k in sorted(n, key=lambda k: -n[k]):
        logger.info("%-12s %6d %10d %12d", k, n[k], zero[k], rel[k])

    rows, x, _, _, _ = prepare(data)
    full = list(range(len(NAMES)))
    now = evaluate(rows, rankings(rows, cross_scores(x, rows, full)))
    keep = [r for r in rows if rule[r["query_norm"]] == "canonical"]
    idx = [i for i, r in enumerate(rows) if rule[r["query_norm"]] == "canonical"]
    x_keep = x[idx]
    clean = evaluate(keep, rankings(keep, cross_scores(x_keep, keep, full)))
    for name, m in (("지금(포트폴리오)", now), ("정식 이름 검색어만 학습·평가", clean)):
        logger.info(
            "%-26s 검색어 %3d · 기존 정렬 %.4f · 순위 모델 %.4f · 의도별 %s",
            name,
            m["model_n"]["all"],
            m["popularity"]["all"],
            m["model"]["all"],
            {k: v for k, v in m["model"].items() if k != "all"},
        )


if __name__ == "__main__":
    main()
