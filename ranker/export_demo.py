"""검색 시연(보고서 4단계 검색어별 비교)이 브라우저에서 쓰는 입력 데이터와 모델 파일을 내보낸다.

번들에 넣는 것은 입력뿐이다: 후보 원장(공간·행사 속성, 좌표), 상권 중심, 동의어 사전, 후보별 인기, 범주 사전, 모델 파일.
정답 등급은 NDCG@10 을 세는 평가용으로만 넣는다. 순위(결과)는 넣지 않고 화면이 입력 검색어로 계산한다.

입력(BigQuery SELECT, scripts/bq.sh):
    staging.dim_venue · dim_event · fct_order · int_ranker_train_pair, marts.ml_ranker_query_eval
출력:
    dashboard/public/demo/search_demo.json   원장·사전·인기·정답 등급·예시 검색어
    dashboard/public/demo/model.txt          ranker/artifacts/model.txt 사본
    dashboard/public/demo/fold_{0..4}.txt    교차 검증 묶음 모델 사본(ranker.folds 가 만든 것, 라벨 있는 검색어 채점용)

예시 검색어는 손으로 적지 않고 규칙으로 고른다(EXAMPLE_* 상수는 규칙의 숫자만).
    연결    기준선 2주에 기존 0건 요청이 많고 새 해석이 정식 이름에 연결하는 검색어 상위 EXAMPLE_LINKED 개
    순서    의도 유형별로 기존에도 결과가 상위 10개 이상 있던 정식 이름 검색어 중
            NDCG@10 이 가장 많이 오른 EXAMPLE_PER_INTENT 개
    한계    기준선 2주에 요청이 가장 많은 해석 못 한 검색어 EXAMPLE_UNRESOLVED 개
    worse   같은 조건에서 NDCG@10 이 가장 많이 내린 검색어 1개(칩에는 넣지 않는다)

실행(레포 루트):
    uv run --group ml python -m ranker.export_demo            BigQuery 에서 읽어 내보내기
    uv run --group ml python -m ranker.export_demo --cache    지난번 받은 입력(data/model/demo_*.csv)으로
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import shutil
from collections import defaultdict

import lightgbm as lgb

from ranker.demo import TOP, Demo
from ranker.features import NAMES, Items
from ranker.query import SYNONYMS, QueryParser
from ranker.train import ART, CUTOFF, FOLDS, NAMES_FILE, OUT, ROOT, VERSION, bq_rows

FOLD_DIR = ART / "folds"

logger = logging.getLogger("placewave.ranker.demo")

DEST = ROOT / "dashboard" / "public" / "demo"
EXAMPLE_LINKED = 3
EXAMPLE_PER_INTENT = 1
EXAMPLE_UNRESOLVED = 1
INTENTS = ("venue_name", "region", "genre", "event_type")

QUERIES = {
    "venues": """SELECT venue_id, venue_name, region, genre, venue_type, lat, lng, status
                 FROM staging.dim_venue ORDER BY venue_id""",
    "events": """SELECT event_id, event_name, venue_id, event_type FROM staging.dim_event ORDER BY event_id""",
    "popularity": f"""SELECT event_id, venue_id, COUNT(*) AS n
                      FROM staging.fct_order
                      WHERE kind = 'ticket' AND applied_date < DATE '{CUTOFF}'
                      GROUP BY 1, 2 ORDER BY 1, 2""",
    "pairs": """SELECT query_norm, item_type, item_id, label, popularity
                FROM staging.int_ranker_train_pair ORDER BY query_norm, item_type, item_id""",
    "baseline": """SELECT query_norm, query_intent, requests, zero_results
                   FROM marts.ml_ranker_query_eval ORDER BY query_norm""",
}


def load_inputs(cache: bool) -> dict[str, list[dict[str, str]]]:
    """입력 다섯 개를 BigQuery(또는 지난번 받은 CSV)에서 읽는다."""
    OUT.mkdir(parents=True, exist_ok=True)
    data: dict[str, list[dict[str, str]]] = {}
    for name, sql in QUERIES.items():
        path = OUT / f"demo_{name}.csv"
        if cache and path.exists():
            with open(path, encoding="utf-8") as f:
                data[name] = list(csv.DictReader(f))
        else:
            data[name] = bq_rows(sql)
            with open(path, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=list(data[name][0]))
                w.writeheader()
                w.writerows(data[name])
        logger.info("입력 %-10s %7d행", name, len(data[name]))
    return data


def build(data: dict[str, list[dict[str, str]]]) -> tuple[Demo, dict[str, object]]:
    """기준 구현(Demo)과 번들 본문(예시 검색어 제외)을 만든다."""
    card = json.loads((ART / "model_card.json").read_text(encoding="utf-8"))
    if card["model_version"] != VERSION:
        raise SystemExit(f"모델 카드 버전 {card['model_version']} ≠ {VERSION}")
    names = json.loads(NAMES_FILE.read_text(encoding="utf-8"))
    syn = {k: v for k, v in json.loads(SYNONYMS.read_text(encoding="utf-8")).items() if not k.startswith("_")}

    venues = {int(v["venue_id"]): v for v in data["venues"]}
    events = {int(e["event_id"]): e for e in data["events"]}
    popularity: dict[tuple[str, int], int] = defaultdict(int)
    for r in data["popularity"]:
        popularity[("event", int(r["event_id"]))] += int(r["n"])
        popularity[("venue", int(r["venue_id"]))] += int(r["n"])
    labels: dict[str, dict[tuple[str, int], int]] = defaultdict(dict)
    for r in data["pairs"]:
        k = (r["item_type"], int(r["item_id"]))
        labels[r["query_norm"]][k] = int(r["label"])
        if popularity.get(k, 0) != int(r["popularity"]):
            raise SystemExit(f"인기 불일치 {r['query_norm']} {k}: {popularity.get(k, 0)} ≠ 학습 쌍 {r['popularity']}")

    fold_file = FOLD_DIR / "folds.json"
    if not fold_file.exists():
        raise SystemExit("묶음 모델이 없음: ranker.folds 를 먼저 실행한다")
    fold_info = json.loads(fold_file.read_text(encoding="utf-8"))
    if fold_info["model_version"] != VERSION or fold_info["folds"] != FOLDS:
        raise SystemExit(f"묶음 모델 버전이 다름: {fold_info['model_version']} ≠ {VERSION}")
    query_fold = {q: int(f) for q, f in fold_info["query_fold"].items() if q in labels}

    centers = Items.region_centers()
    regions = [r["name"] for r in names["regions"]]
    demo = Demo(
        parser=QueryParser.load(
            list(names["genres"]), list(names["event_types"]), regions, [v["venue_name"] for v in data["venues"]]
        ),
        items=Items(venues, events, centers),
        booster=lgb.Booster(model_file=str(ART / "model.txt")),
        vocab=card["categories"],
        closed={vid for vid, v in venues.items() if v["status"] == "closed"},
        popularity=dict(popularity),
        labels=dict(labels),
        folds=query_fold,
        fold_boosters=[lgb.Booster(model_file=str(FOLD_DIR / f"fold_{k}.txt")) for k in range(FOLDS)],
    )
    bundle: dict[str, object] = {
        "model_version": VERSION,
        "label_cutoff": CUTOFF,
        "top": TOP,
        "features": NAMES,
        "categories": card["categories"],
        "genres": list(names["genres"]),
        "event_types": list(names["event_types"]),
        "regions": [{"name": r, "centers": centers[r]} for r in regions],
        "synonyms": syn,
        "venues": [
            [
                vid,
                v["venue_name"],
                v["region"],
                v["genre"],
                v["venue_type"],
                float(v["lat"]),
                float(v["lng"]),
                int(v["status"] == "closed"),
                popularity.get(("venue", vid), 0),
            ]
            for vid, v in sorted(venues.items())
        ],
        "events": [
            [eid, e["event_name"], int(e["venue_id"]), e["event_type"], popularity.get(("event", eid), 0)]
            for eid, e in sorted(events.items())
        ],
        "folds": FOLDS,
        "query_fold": query_fold,
        "labels": {
            q: [[int(t == "event"), i, g] for (t, i), g in sorted(m.items())] for q, m in sorted(labels.items())
        },
    }
    return demo, bundle


def pick_examples(
    demo: Demo, baseline: list[dict[str, str]]
) -> tuple[list[dict[str, str]], dict[str, str] | None, list[list[object]]]:
    """규칙으로 고른 예시 검색어, 가장 나빠진 검색어, 확인용 표(검색어·유형·전후 결과 수·NDCG)."""
    linked = sorted(
        (r for r in baseline if int(r["zero_results"]) > 0 and r["query_intent"] != "other"),
        key=lambda r: (-int(r["zero_results"]), r["query_norm"]),
    )[:EXAMPLE_LINKED]
    unresolved = sorted(
        (r for r in baseline if r["query_intent"] == "other"), key=lambda r: (-int(r["requests"]), r["query_norm"])
    )[:EXAMPLE_UNRESOLVED]

    gains: list[tuple[float, str, str]] = []
    for q in sorted(demo.labels):
        res = demo.search(q)
        b, a = res["before"]["ndcg"], res["after"]["ndcg"]
        if res["label_key"] == q and res["before"]["count"] >= TOP and b is not None and a is not None:
            gains.append((a - b, q, str(res["intent"])))
    ordered: list[str] = []
    for it in INTENTS:
        best = sorted((g for g in gains if g[2] == it), key=lambda g: (-g[0], g[1]))[:EXAMPLE_PER_INTENT]
        ordered += [q for _, q, _ in best]
    worst = min(gains, key=lambda g: (g[0], g[1])) if gains else None

    examples = (
        [{"q": r["query_norm"], "kind": "linked"} for r in linked]
        + [{"q": q, "kind": "order"} for q in ordered]
        + [{"q": r["query_norm"], "kind": "unresolved"} for r in unresolved]
    )
    worse = {"q": worst[1], "kind": "worse"} if worst and worst[0] < 0 else None
    table: list[list[object]] = []
    for ex in [*examples, *([worse] if worse else [])]:
        res = demo.search(ex["q"])
        table.append(
            [
                ex["q"],
                ex["kind"],
                res["term"] or "",
                res["intent"],
                res["before"]["count"],
                res["after"]["count"],
                res["before"]["ndcg"],
                res["after"]["ndcg"],
            ]
        )
    return examples, worse, table


def main() -> None:
    """입력을 읽어 번들과 모델 사본을 쓴다."""
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cache", action="store_true", help="data/model/demo_*.csv 가 있으면 BigQuery 대신 읽는다")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    data = load_inputs(a.cache)
    demo, bundle = build(data)
    examples, worse, table = pick_examples(demo, data["baseline"])
    bundle["examples"] = examples
    bundle["worse"] = worse

    DEST.mkdir(parents=True, exist_ok=True)
    (DEST / "search_demo.json").write_text(
        json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
    )
    shutil.copyfile(ART / "model.txt", DEST / "model.txt")
    for k in range(FOLDS):
        shutil.copyfile(FOLD_DIR / f"fold_{k}.txt", DEST / f"fold_{k}.txt")
    logger.info(
        "공간 %d · 행사 %d · 라벨 검색어 %d · 모델 %s → %s",
        len(bundle["venues"]),
        len(bundle["events"]),
        len(bundle["labels"]),
        VERSION,
        DEST.relative_to(ROOT),
    )
    logger.info(
        "%-22s %-10s %-14s %-10s %5s %5s %8s %8s",
        "검색어",
        "규칙",
        "정식 이름",
        "의도",
        "전",
        "후",
        "전 NDCG",
        "후 NDCG",
    )
    for q, kind, term, intent, nb, na, b, m in table:
        fmt = lambda v: "—" if v is None else f"{v:.3f}"  # noqa: E731
        logger.info("%-22s %-10s %-14s %-10s %5d %5d %8s %8s", q, kind, term, intent, nb, na, fmt(b), fmt(m))


if __name__ == "__main__":
    main()
