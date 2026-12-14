"""검색 시연의 브라우저 엔진(dashboard/src/lib/searchDemo.ts)이 원본 파이썬과 같은 결과를 내는지 대조한다.

기준은 원본 코드다: ranker/query.py(해석) · ranker/features.py(피처) · lightgbm 으로 읽은 ranker/artifacts/model.txt.
마트의 rank_model 은 교차 검증 묶음 밖 점수라 최종 모델 순위와 다를 수 있어 비교 기준으로 쓰지 않는다.

대조 항목(하나라도 어긋나면 exit 1)
    1 해석     검색 로그·학습 쌍의 검색어 전부: 정식 이름·의도 유형·기존 랭킹 일치 여부가 raw.ml_query_parse 와 같다
    2 학습 쌍  학습 쌍 전부를 같은 model.txt 로 채점: 검색어 안 순위가 같고 점수 차이가 TOLERANCE 안이다
               + 같은 쌍을 그 검색어의 묶음 모델로 채점: 원본 = 엔진이고, train.py 의 묶음 밖 점수(ml_ranker_scores.csv)와 같다
    3 검색     같은 검색어 전부 + 손으로 넣는 변형: 해석 규칙, 채점 묶음, 결과 수, 상위 10 의 후보·순서, NDCG@10 이 같다
    4 시연 NDCG 가 학습 내 값이 아닌지: 라벨 있는 정식 이름 검색어의 시연 NDCG 평균을 교차 검증 평균과 나란히 출력

실행(레포 루트, 먼저 ranker.export_demo 로 번들을 만든다):
    uv run --group ml python -m ranker.test_demo_parity            BigQuery 에서 raw.ml_query_parse 를 읽는다
    uv run --group ml python -m ranker.test_demo_parity --cache    지난번 받은 입력으로
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import subprocess
from collections import defaultdict

from ranker.export_demo import DEST, build, load_inputs
from ranker.train import OUT, ROOT, bq_rows

logger = logging.getLogger("placewave.ranker.parity")

ENGINE = ROOT / "dashboard" / "scripts" / "demo_engine.mjs"
TOLERANCE = 1e-9
# 검색 로그에 없는 입력 모양: 대문자·앞뒤 공백·구분자·한 글자·빈 값·공간명 앞 두 글자·사전에 없는 오타
EXTRA = [
    "EDM",
    " 연남 ",
    "홍대 합정 연남",
    "홍대/합정/연남",
    "K-POP",
    "재",
    "",
    "   ",
    "am",
    "Am",
    "금빛",
    "zzzz",
    "edmm",
    "루프탑",
]
PARSE_SQL = "SELECT query_norm, query_term, query_intent, v1_match FROM raw.ml_query_parse ORDER BY query_norm"


def load_parse(cache: bool) -> list[dict[str, str]]:
    """raw.ml_query_parse(검색어별 해석 결과)를 BigQuery(또는 지난번 받은 CSV)에서 읽는다."""
    path = OUT / "demo_parse.csv"
    if cache and path.exists():
        with open(path, encoding="utf-8") as f:
            return list(csv.DictReader(f))
    rows = bq_rows(PARSE_SQL)
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    return rows


def run_engine(payload: dict[str, object]) -> dict[str, list]:
    """node 로 브라우저 엔진을 돌린다."""
    res = subprocess.run(
        ["node", str(ENGINE)], input=json.dumps(payload, ensure_ascii=False), check=True, capture_output=True, text=True
    )
    return json.loads(res.stdout)


def order(rows: list[dict[str, object]], score: list[float]) -> list[int]:
    """점수 내림차순, 동점은 (item_type, item_id) 오름차순인 행 번호."""
    return sorted(range(len(rows)), key=lambda k: (-score[k], rows[k]["item_type"], rows[k]["item_id"]))


def tops(side: dict[str, object]) -> list[tuple[object, object, object]]:
    """상위 목록의 (종류, id, 정답 등급)."""
    return [(h["item_type"], h["item_id"], h["label"]) for h in side["top"]]


def main() -> None:
    """세 항목을 대조하고 불일치 수를 낸다."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cache", action="store_true", help="data/model/demo_*.csv 가 있으면 BigQuery 대신 읽는다")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    data = load_inputs(a.cache)
    demo, bundle = build(data)
    on_disk = json.loads((DEST / "search_demo.json").read_text(encoding="utf-8"))
    stale = [k for k, v in bundle.items() if json.loads(json.dumps(v)) != on_disk.get(k)]
    fold_dir = ROOT / "ranker" / "artifacts" / "folds"
    stale_folds = [
        k for k in range(bundle["folds"]) if (DEST / f"fold_{k}.txt").read_bytes() != (fold_dir / f"fold_{k}.txt").read_bytes()
    ]
    if stale_folds:
        stale = [*stale, *[f"fold_{k}.txt" for k in stale_folds]]
    if stale or (DEST / "model.txt").read_bytes() != (ROOT / "ranker" / "artifacts" / "model.txt").read_bytes():
        raise SystemExit(f"번들이 지금 입력과 다름: {stale or 'model.txt'}. ranker.export_demo 를 다시 실행한다")

    parse = load_parse(a.cache)
    queries = [p["query_norm"] for p in parse]
    by_q: dict[str, list[tuple[str, int]]] = defaultdict(list)
    for r in data["pairs"]:
        by_q[r["query_norm"]].append((r["item_type"], int(r["item_id"])))
    missing = sorted(set(by_q) - set(queries))
    if missing:
        raise SystemExit(f"학습 쌍 검색어가 raw.ml_query_parse 에 없음: {missing[:5]}")

    groups = []
    for q, items in by_q.items():
        term, intent = demo.parser.resolve(q)
        groups.append({"q": q, "term": term, "intent": intent, "items": items})
    # 묶음 모델 채점용: 같은 쌍을 그 검색어(정식 이름 라벨 키)의 묶음 모델로
    with open(OUT / "ml_ranker_scores.csv", encoding="utf-8") as f:
        oof = {(r["query_norm"], r["item_type"], int(r["item_id"])): float(r["model_score"]) for r in csv.DictReader(f)}
    fold_groups = [
        {**g, "fold": demo.folds[g["q"]]} for g in groups if g["intent"] != "other" and g["q"] in demo.folds
    ]
    out = run_engine({"queries": queries + EXTRA, "pairs": groups + fold_groups})
    fold_out = out["scores"][len(groups) :]
    out["scores"] = out["scores"][: len(groups)]
    fails: list[str] = []

    # 1 해석: 원본 = 브라우저 엔진 = raw.ml_query_parse
    for p, got in zip(parse, out["search"], strict=False):
        q = p["query_norm"]
        term, intent = demo.parser.resolve(q)
        want = (p["query_term"] or None, p["query_intent"], p["v1_match"] == "true")
        if (term, intent, demo.parser.exact(q)) != want:
            fails.append(f"해석 원본≠마트 {q!r}: {(term, intent, demo.parser.exact(q))} ≠ {want}")
        if (got["term"], got["intent"], got["exact"]) != want:
            fails.append(f"해석 엔진≠마트 {q!r}: {(got['term'], got['intent'], got['exact'])} ≠ {want}")

    # 2 학습 쌍: 같은 model.txt 로 채점한 점수와 검색어 안 순위
    n_pairs = 0
    worst = 0.0
    for g, got in zip(groups, out["scores"], strict=True):
        rows = [
            {"item_type": t, "item_id": i, "venue_id": demo.items.events[i]["venue_id"] if t == "event" else i,
             "popularity": demo.popularity.get((t, i), 0)}
            for t, i in g["items"]
        ]  # fmt: skip
        if g["intent"] == "other":
            continue
        want = demo.scores(rows, g["term"], g["intent"])
        n_pairs += len(rows)
        worst = max(worst, max(abs(x - y) for x, y in zip(want, got, strict=True)))
        if order(rows, want) != order(rows, got):
            fails.append(f"학습 쌍 순위 {g['q']!r}")
    if worst > TOLERANCE:
        fails.append(f"학습 쌍 점수 차이 최대 {worst:.3e} > {TOLERANCE:.0e}")

    # 2b 묶음 모델: 원본 = 엔진 = train.py 묶음 밖 점수(소수 6자리)
    worst_fold = worst_oof = 0.0
    for g, got in zip(fold_groups, fold_out, strict=True):
        rows = [
            {"item_type": t, "item_id": i, "venue_id": demo.items.events[i]["venue_id"] if t == "event" else i,
             "popularity": demo.popularity.get((t, i), 0)}
            for t, i in g["items"]
        ]  # fmt: skip
        want = demo.scores(rows, g["term"], g["intent"], g["fold"])
        worst_fold = max(worst_fold, max(abs(x - y) for x, y in zip(want, got, strict=True)))
        for (t, i), w in zip(g["items"], want, strict=True):
            worst_oof = max(worst_oof, abs(w - oof[(g["q"], t, i)]))
    if worst_fold > TOLERANCE:
        fails.append(f"묶음 모델 점수 차이 최대 {worst_fold:.3e} > {TOLERANCE:.0e}")
    if worst_oof > 1e-6:
        fails.append(f"묶음 모델 점수 ≠ ml_ranker_scores.csv (최대 {worst_oof:.3e})")

    # 3 검색: 결과 수 · 상위 10 · NDCG@10
    n_top = 0
    for q, got in zip(queries + EXTRA, out["search"], strict=True):
        want = demo.search(q)
        if (want["term"], want["intent"], want["exact"], want["label_key"], want["rule"], want["held_out_fold"]) != (
            got["term"], got["intent"], got["exact"], got["label_key"], got["rule"], got["held_out_fold"],
        ):  # fmt: skip
            fails.append(f"검색 해석 {q!r}")
            continue
        for side in ("before", "after"):
            w, g = want[side], got[side]
            if w["count"] != g["count"] or w["labeled"] != g["labeled"] or w["grades"] != g["grades"] or tops(w) != tops(g):
                fails.append(f"검색 {side} 순위 {q!r}: 결과 수 {w['count']} · {g['count']}")
            if (w["ndcg"] is None) != (g["ndcg"] is None) or (
                w["ndcg"] is not None and abs(w["ndcg"] - g["ndcg"]) > TOLERANCE
            ):
                fails.append(f"검색 {side} NDCG {q!r}: {w['ndcg']} ≠ {g['ndcg']}")
            n_top += len(w["top"])

    # 4 시연 NDCG(정식 이름 검색어, 묶음 모델) 평균
    demo_nd = [demo.search(q) for q in sorted(demo.labels) if demo.parser.explain(q)[2] == "canonical"]
    after = [r["after"]["ndcg"] for r in demo_nd if r["label_key"] and r["after"]["ndcg"] is not None]
    before = [r["before"]["ndcg"] for r in demo_nd if r["label_key"] and r["before"]["ndcg"] is not None]
    logger.info(
        "시연 NDCG@10 평균(라벨 있는 정식 이름 검색어 %d개, 학습에서 뺀 묶음 모델) 기존 %.4f · 새 %.4f",
        len(after), sum(before) / max(len(before), 1), sum(after) / max(len(after), 1),
    )  # fmt: skip
    logger.info(
        "해석 %d개 · 학습 쌍 %d쌍(검색어 %d개, 점수 차이 최대 %.1e) · 묶음 모델 %d개 검색어(엔진 차이 %.1e · 묶음 밖 점수 차이 %.1e)"
        " · 검색 %d개(상위 결과 %d행) · 불일치 %d",
        len(parse), n_pairs, len(groups), worst, len(fold_groups), worst_fold, worst_oof,
        len(queries) + len(EXTRA), n_top, len(fails),
    )  # fmt: skip
    for f in fails[:30]:
        logger.info("  %s", f)
    raise SystemExit(1 if fails else 0)


if __name__ == "__main__":
    main()
