"""검색 시연의 기준 구현: 입력 검색어 하나를 원본 해석·피처·모델로 돌려 기존 랭킹과 새 랭킹 결과를 낸다.

보고서 4단계의 검색어별 비교 카드는 브라우저에서 같은 계산을 한다(dashboard/src/lib/searchDemo.ts).
이 파일은 그 이식본이 맞는지 대조하는 기준이고(ranker/test_demo_parity.py),
예시 검색어를 고르는 데도 쓴다(ranker/export_demo.py).

후보 규칙(전후 공통, 영업 중인 공간과 그 공간의 행사만)
    장르        그 장르의 공간과 그 공간의 행사
    상권        그 상권의 공간과 그 공간의 행사
    행사 유형   그 유형의 행사 + 그 유형 행사를 연 적이 있는 공간
    공간명      첫 단어가 같은 공간과 그 공간의 행사 + 그 공간과 상권·장르가 같은 공간
    글자 일치 후보 = 검색한 이름이 후보의 속성 값과 같은 후보(위에서 '+' 앞까지)

기존 랭킹   정식 이름과 글자가 같을 때만(QueryParser.exact) 글자 일치 후보를 인기 내림차순
새 랭킹     해석(QueryParser.resolve)되면 후보 전체를 순위 모델 점수 내림차순.
            라벨 있는 검색어는 그 검색어를 학습에서 뺀 교차 검증 묶음 모델(artifacts/folds/fold_k.txt)로 채점해
            NDCG 가 학습 내 값이 되지 않게 한다. 라벨 없는 검색어는 최종 모델(model.txt).
동점        (item_type, item_id) 오름차순. ranker/train.py 와 같다

학습 쌍의 후보는 그날 노출된 결과와 평가 확장 후보라 개최일이 지난 행사는 들어가지 않는다.
시연은 날짜가 없어 행사를 개최일로 거르지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import lightgbm as lgb

from ranker.features import Items, encode, row_features
from ranker.query import QueryParser
from ranker.train import ndcg

TOP = 10
Key = tuple[str, int]


@dataclass
class Demo:
    """원장·인기·라벨·모델을 들고 검색어 하나를 처리한다."""

    parser: QueryParser
    items: Items
    booster: lgb.Booster
    vocab: dict[str, list[str]]
    closed: set[int]
    popularity: dict[Key, int]
    labels: dict[str, dict[Key, int]]
    folds: dict[str, int] = field(default_factory=dict)
    fold_boosters: list[lgb.Booster] = field(default_factory=list)
    by_venue: dict[int, list[int]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        for eid in sorted(self.items.events):
            self.by_venue.setdefault(int(self.items.events[eid]["venue_id"]), []).append(eid)

    def candidates(self, term: str, intent: str) -> list[dict[str, object]]:
        """정식 이름의 후보. 각 행에 글자 일치 여부(keyword)를 붙인다."""
        items = self.items
        open_venues = [v for v in sorted(items.venues) if v not in self.closed]
        out: list[dict[str, object]] = []

        def add(item_type: str, item_id: int, venue_id: int, keyword: bool) -> None:
            out.append(
                {
                    "item_type": item_type,
                    "item_id": item_id,
                    "venue_id": venue_id,
                    "popularity": self.popularity.get((item_type, item_id), 0),
                    "keyword": keyword,
                }
            )

        if intent in ("genre", "region"):
            for vid in open_venues:
                if items.venues[vid][intent] == term:
                    add("venue", vid, vid, True)
                    for eid in self.by_venue.get(vid, []):
                        add("event", eid, vid, True)
        elif intent == "event_type":
            for vid in open_venues:
                if (vid, term) in items.hosts:
                    add("venue", vid, vid, False)
                for eid in self.by_venue.get(vid, []):
                    if items.events[eid]["event_type"] == term:
                        add("event", eid, vid, True)
        elif intent == "venue_name":
            named = items.venues.get(items.first_by_head.get(term, -1))
            for vid in open_venues:
                v = items.venues[vid]
                if str(v["venue_name"]).split(" ")[0] == term:
                    add("venue", vid, vid, True)
                    for eid in self.by_venue.get(vid, []):
                        add("event", eid, vid, True)
                elif named is not None and v["region"] == named["region"] and v["genre"] == named["genre"]:
                    add("venue", vid, vid, False)
        return out

    def scores(
        self, rows: list[dict[str, object]], term: str | None, intent: str, fold: int | None = None
    ) -> list[float]:
        """원본 피처(row_features · encode)로 낸 점수. fold 를 주면 그 묶음을 뺀 모델, 아니면 model.txt."""
        if not rows:
            return []
        booster = self.booster if fold is None else self.fold_boosters[fold]
        x, _ = encode([row_features(r, term, intent, self.items) for r in rows], self.vocab)
        return [float(s) for s in booster.predict(x)]

    def label_key(self, term: str | None) -> str | None:
        """정답 등급을 읽을 검색어 = 해석된 정식 이름. 줄임말·전체 상호도 같은 정식 이름의 라벨로 잰다."""
        if term is not None and term.lower() in self.labels:
            return term.lower()
        return None

    def search(self, q: str) -> dict[str, object]:
        """검색어 하나의 기존·새 랭킹 결과(상위 TOP)와 NDCG@10.

        Args:
            q: 사용자가 입력한 검색어.

        Returns:
            해석 결과, 방식별 결과 수·상위 목록·NDCG. NDCG 는 라벨 있는 후보만 순서대로 놓고 센다.
        """
        term, intent, rule = self.parser.explain(q)
        exact = self.parser.exact(q)
        cands = self.candidates(term, intent) if term is not None else []
        key = self.label_key(term)
        labels = self.labels.get(key, {}) if key else {}
        fold = self.folds.get(key) if key else None

        def side(rows: list[dict[str, object]], score: list[float] | None) -> dict[str, object]:
            if score is None:
                order = sorted(
                    range(len(rows)),
                    key=lambda i: (-int(rows[i]["popularity"]), rows[i]["item_type"], int(rows[i]["item_id"])),
                )
            else:
                order = sorted(
                    range(len(rows)), key=lambda i: (-score[i], rows[i]["item_type"], int(rows[i]["item_id"]))
                )
            ranked = [rows[i] for i in order]
            shown = [labels[k] for r in ranked if (k := (str(r["item_type"]), int(r["item_id"]))) in labels]
            return {
                "count": len(rows),
                "labeled": len(shown),
                "grades": [shown.count(g) for g in range(4)],
                "ndcg": ndcg(shown or None, list(labels.values())) if labels else None,
                "top": [
                    {
                        "item_type": rows[i]["item_type"],
                        "item_id": rows[i]["item_id"],
                        "score": None if score is None else score[i],
                        "label": labels.get((str(rows[i]["item_type"]), int(rows[i]["item_id"]))),
                    }
                    for i in order[:TOP]
                ],
            }

        before = [r for r in cands if r["keyword"]] if exact else []
        return {
            "q": q,
            "term": term,
            "intent": intent,
            "exact": exact,
            "label_key": key,
            "rule": rule,
            "held_out_fold": fold,
            "before": side(before, None),
            "after": side(cands, self.scores(cands, term, intent, fold)),
        }
