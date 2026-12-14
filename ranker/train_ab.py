"""A/B 실험군에 실제로 꽂는 순위 모델(포트폴리오 이후 재현 실험). 포트폴리오 모델(artifacts/model.txt)은 건드리지 않는다.

포트폴리오의 A/B(2026-07-13 ~ 07-26)는 생성기가 새 랭킹을 '참 관련도 + 잡음'으로 흉내 냈다(generator/search_engine.py NOISE).
이 스크립트는 같은 7/6 전 라벨로 모델을 학습해 생성기 실험군에 그대로 꽂을 수 있게 한다(generator/model_arm.py).

데이터 정돈: 라벨 생성기 버그(ranker/label_audit.py)로 정식 이름이 아닌 검색어(공간 전체 상호)의 라벨은 참 등급 0 위에
평가자 잡음만 얹힌 값이다. 이 검색어들을 학습에서 뺀다. 나머지 설정(피처 14개 · LambdaRank · 하이퍼파라미터 · 반복 200)은 train.py 와 같다.

출력:
    ranker/artifacts_ab/model.txt          정돈한 라벨 전체로 맞춘 모델
    ranker/artifacts_ab/model_card.json    정돈 내역 · 교차 검증 NDCG@10(정돈 데이터 기준) · 범주 사전

실행(레포 루트):
    uv run --group ml python -m ranker.train_ab --cache
"""

from __future__ import annotations

import argparse
import json
import logging
from collections import Counter
from pathlib import Path

import lightgbm as lgb

from ranker.features import NAMES
from ranker.query import QueryParser
from ranker.train import CUTOFF, NAMES_FILE, PARAMS, ROUNDS, cross_scores, evaluate, fit, load_inputs, prepare, rankings, resolved

logger = logging.getLogger("placewave.ranker.ab")

DEST = Path(__file__).resolve().parent / "artifacts_ab"
VERSION_AB = f"ltr-ab-{CUTOFF}"


def main() -> None:
    """정돈한 라벨로 교차 검증·최종 학습을 하고 모델을 쓴다."""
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
    rows_all, x_all, vocab, _, _ = prepare(data)
    rule = {q: parser.explain(q)[2] for q in {r["query_norm"] for r in rows_all}}
    keep = [i for i, r in enumerate(rows_all) if rule[r["query_norm"]] == "canonical"]
    dropped = Counter(rule[r["query_norm"]] for r in rows_all if rule[r["query_norm"]] != "canonical")
    rows = [rows_all[i] for i in keep]
    x = x_all[keep]
    full = list(range(len(NAMES)))

    metrics = evaluate(rows, rankings(rows, cross_scores(x, rows, full)))
    model = fit(x, rows, full, resolved(rows))
    logger.info(
        "정돈: 쌍 %d → %d(뺀 규칙 %s) · 교차 검증 NDCG@10 기존 정렬 %.4f · 모델 %.4f (검색어 %d)",
        len(rows_all), len(rows), dict(dropped), metrics["popularity"]["all"], metrics["model"]["all"], metrics["model_n"]["all"],
    )  # fmt: skip
    DEST.mkdir(parents=True, exist_ok=True)
    model.save_model(str(DEST / "model.txt"))
    card = {
        "model_version": VERSION_AB,
        "framework": f"LightGBM {lgb.__version__} (lambdarank)",
        "label_cutoff": CUTOFF,
        "cleaning": {"rule": "정식 이름 검색어만(라벨 생성기 버그 검색어 제외)", "pairs_before": len(rows_all),
                     "pairs_after": len(rows), "dropped_pairs_by_rule": dict(dropped)},  # fmt: skip
        "params": PARAMS,
        "rounds": ROUNDS,
        "metrics_cv": metrics,
        "categories": vocab,
    }
    (DEST / "model_card.json").write_text(json.dumps(card, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    logger.info("→ %s", DEST)


if __name__ == "__main__":
    main()
