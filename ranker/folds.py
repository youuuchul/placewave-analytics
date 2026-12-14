"""교차 검증 묶음 모델 내보내기: 오프라인 NDCG@10(0.873)을 만든 5개 묶음 모델을 그대로 다시 맞춰 파일로 쓴다.

검색 시연은 라벨 있는 검색어를 '그 검색어를 학습에서 뺀 묶음 모델'로 채점해 NDCG 를 보여 준다.
최종 모델(model.txt)은 모든 검색어로 학습해 시연 NDCG 가 학습 내 값이 되기 때문이다.

이 스크립트는 train.py 의 함수(prepare · fit · resolved)를 그대로 쓰고, 다시 맞춘 묶음 모델의 점수가
train.py 가 낸 묶음 밖 점수(data/model/ml_ranker_scores.csv)와 같은지 확인한 뒤에만 파일을 쓴다.
model.txt · 모델 카드 · CSV 는 건드리지 않는다.

출력:
    ranker/artifacts/folds/fold_{0..4}.txt   묶음 k 를 뺀 학습 모델
    ranker/artifacts/folds/folds.json        검색어 → 묶음 번호, 모델 버전

실행(레포 루트):
    uv run --group ml python -m ranker.folds --cache
"""

from __future__ import annotations

import argparse
import csv
import json
import logging

import numpy as np

from ranker.features import NAMES
from ranker.train import ART, FOLDS, OUT, VERSION, fit, load_inputs, prepare, resolved

logger = logging.getLogger("placewave.ranker.folds")

DEST = ART / "folds"
TOLERANCE = 1e-6  # 내보낸 점수가 소수 6자리라 반올림 오차까지 허용


def main() -> None:
    """묶음 모델을 다시 맞추고, 묶음 밖 점수가 train.py 산출과 같을 때만 쓴다."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cache", action="store_true", help="data/model/input_*.csv 가 있으면 BigQuery 대신 읽는다")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    rows, x, _, _, _ = prepare(load_inputs(a.cache))
    full = list(range(len(NAMES)))
    with open(OUT / "ml_ranker_scores.csv", encoding="utf-8") as f:
        want = {(r["query_norm"], r["item_type"], int(r["item_id"])): float(r["model_score"]) for r in csv.DictReader(f)}

    models = []
    worst = 0.0
    for k in range(FOLDS):
        model = fit(x, rows, full, [i for i in resolved(rows) if int(rows[i]["fold"]) != k])
        idx = resolved(rows, k)
        for i, p in zip(idx, model.predict(x[np.ix_(idx, full)]), strict=True):
            r = rows[i]
            worst = max(worst, abs(float(p) - want[(r["query_norm"], r["item_type"], int(r["item_id"]))]))
        models.append(model)
    if worst > TOLERANCE:
        raise SystemExit(f"묶음 모델 점수가 ml_ranker_scores.csv 와 다름(최대 차이 {worst:.2e}). train.py 를 먼저 다시 실행한다")

    DEST.mkdir(parents=True, exist_ok=True)
    for k, m in enumerate(models):
        m.save_model(str(DEST / f"fold_{k}.txt"))
    folds = {r["query_norm"]: int(r["fold"]) for r in rows}
    (DEST / "folds.json").write_text(
        json.dumps({"model_version": VERSION, "folds": FOLDS, "query_fold": dict(sorted(folds.items()))}, ensure_ascii=False)
        + "\n",
        encoding="utf-8",
    )
    logger.info("묶음 모델 %d개 · 검색어 %d개 · 묶음 밖 점수 최대 차이 %.1e → %s", FOLDS, len(folds), worst, DEST)


if __name__ == "__main__":
    main()
