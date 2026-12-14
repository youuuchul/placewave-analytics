"""새 랭킹(v2)을 학습한 LightGBM 순위 모델로 실제 정렬하는 검색 엔진 부품(포트폴리오 이후 재현 실험).

기본 생성기는 v2 를 '참 관련도 ≥ 1 인 후보를 참 관련도 + 잡음(σ 1.4)으로 정렬'로 흉내 낸다(search_engine.SearchEngine.search).
참 관련도를 후보 거르기와 정렬에 직접 쓰므로 실제 검색 시스템이 아니다. 이 부품은 v2 의 그 단계를 바꾼다.

    후보   해석된 정식 이름과 원장 속성이 맞는 후보(ranker/demo.py Demo.candidates 와 같은 규칙), 그날 보이는 것만
    정렬   ranker/features.py 피처 14개 → 학습한 model.txt 점수 내림차순, 동점은 (종류, id) 오름차순
    클릭   그대로(생성기 클릭 모델이 보인 결과의 참 관련도로 누른다)
참 관련도는 클릭 모델(사용자 반응)에만 쓰고, 후보·순위에는 쓰지 않는다. 난수를 쓰지 않는다.
인기 피처는 학습과 같은 7/6 전 티켓 신청 수(data/model/demo_popularity.csv, ranker.export_demo 캐시)다.
"""

from __future__ import annotations

import csv
import json
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import lightgbm as lgb  # noqa: E402

from ranker.features import Items, encode, row_features  # noqa: E402

POPULARITY = ROOT / "data" / "model" / "demo_popularity.csv"


class ModelArm:
    """정식 이름별 후보·점수를 한 번 계산해 두고, 날짜마다 보이는 후보만 골라 상위 N 을 낸다."""

    def __init__(self, cat: object, model_dir: Path, top_n: int) -> None:
        card = json.loads((model_dir / "model_card.json").read_text(encoding="utf-8"))
        self.version = card["model_version"]
        self.vocab = card["categories"]
        self.booster = lgb.Booster(model_file=str(model_dir / "model.txt"))
        self.cat = cat
        self.top_n = top_n
        pop: dict[tuple[str, int], int] = defaultdict(int)
        with open(POPULARITY, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pop[("event", int(r["event_id"]))] += int(r["n"])
                pop[("venue", int(r["venue_id"]))] += int(r["n"])
        self.pop = pop
        venues = {
            int(cat.venue_id[i]): {
                "venue_name": str(cat.v_name[i]),
                "region": str(cat.v_region[i]),
                "genre": str(cat.v_genre[i]),
                "venue_type": str(cat.v_type[i]),
                "lat": float(cat.v_lat[i]),
                "lng": float(cat.v_lng[i]),
            }
            for i in range(len(cat.venue_id))
        }
        events = {
            int(cat.event_id[j]): {"venue_id": int(cat.venue_id[cat.e_venue_idx[j]]), "event_type": str(cat.e_type[j])}
            for j in range(len(cat.event_id))
        }
        self.items = Items(venues, events, dict(cat.regions))
        self.by_venue: dict[int, list[int]] = defaultdict(list)
        for j in range(len(cat.event_id)):
            self.by_venue[int(cat.e_venue_idx[j])].append(j)
        self.cache: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}

    def _prepare(self, term: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """정식 이름의 후보 (is_event, 원장 인덱스, 점수). 후보 순서는 (종류, id) 오름차순."""
        cat = self.cat
        it = cat.intent(term)
        heads = cat.v_name_head
        cands: list[tuple[str, int]] = []  # (종류, 원장 인덱스)
        hosts = {(int(cat.e_venue_idx[j]), str(cat.e_type[j])) for j in range(len(cat.event_id))}
        if it in ("genre", "region"):
            attr = cat.v_genre if it == "genre" else cat.v_region
            for i in np.flatnonzero(attr == term):
                cands.append(("venue", int(i)))
                cands += [("event", j) for j in self.by_venue[int(i)]]
        elif it == "event_type":
            for i in range(len(cat.venue_id)):
                if (i, term) in hosts:
                    cands.append(("venue", i))
            cands += [("event", int(j)) for j in np.flatnonzero(cat.e_type == term)]
        else:
            hit = np.flatnonzero(heads == term)
            ref = int(hit[np.argmin(cat.venue_id[hit])]) if len(hit) else None
            for i in range(len(cat.venue_id)):
                if heads[i] == term:
                    cands.append(("venue", i))
                    cands += [("event", j) for j in self.by_venue[i]]
                elif ref is not None and cat.v_region[i] == cat.v_region[ref] and cat.v_genre[i] == cat.v_genre[ref]:
                    cands.append(("venue", i))
        rows = []
        for t, k in cands:
            if t == "venue":
                vid = int(cat.venue_id[k])
                rows.append({"item_type": "venue", "item_id": vid, "venue_id": vid, "popularity": self.pop.get(("venue", vid), 0)})
            else:
                eid = int(cat.event_id[k])
                vid = int(cat.venue_id[cat.e_venue_idx[k]])
                rows.append({"item_type": "event", "item_id": eid, "venue_id": vid, "popularity": self.pop.get(("event", eid), 0)})
        if rows:
            x, _ = encode([row_features(r, term, it, self.items) for r in rows], self.vocab)
            score = self.booster.predict(x)
        else:
            score = np.array([])
        is_event = np.array([t == "event" for t, _ in cands], dtype=bool)
        idx = np.array([k for _, k in cands], dtype=int)
        ids = np.array([r["item_id"] for r in rows], dtype=int)
        order = np.lexsort((ids, is_event, -np.round(score, 9))) if len(rows) else np.array([], dtype=int)
        out = (is_event[order], idx[order], score[order] if len(rows) else score)
        self.cache[term] = out
        return out

    def search(self, canonical: str, d: date) -> tuple[int, list[tuple[int, str, int, int]]]:
        """그날 보이는 후보 수와 상위 N [(순위, 종류, id, 참 관련도)]. 참 관련도는 클릭 모델 입력으로만 돌려준다."""
        cat = self.cat
        is_event, idx, _ = self.cache.get(canonical) or self._prepare(canonical)
        vvis, evis = cat.visible(d)
        vis = np.zeros(len(idx), dtype=bool)
        vis[is_event] = evis[idx[is_event]]
        vis[~is_event] = vvis[idx[~is_event]]
        shown_e, shown_i = is_event[vis], idx[vis]
        vg, eg = cat.grades(canonical)
        top = []
        for pos, (e, k) in enumerate(zip(shown_e[: self.top_n], shown_i[: self.top_n], strict=True), 1):
            if e:
                top.append((pos, "event", int(cat.event_id[k]), int(eg[k])))
            else:
                top.append((pos, "venue", int(cat.venue_id[k]), int(vg[k])))
        return int(vis.sum()), top
