// 검색 시연 엔진(src/lib/searchDemo.ts)을 node 로 돌린다. ranker/test_demo_parity.py 가 원본 파이썬 결과와 대조할 때 부른다.
//   표준 입력  {"queries": ["edm", ...], "pairs": [{"term": "일렉트로닉", "intent": "genre", "fold": 2 | null, "items": [["venue", 101], ...]}]}
//   표준 출력  {"search": [SearchResult...], "scores": [[점수...], ...]}
import { readFileSync } from 'node:fs'
import { buildEngine } from '../src/lib/searchDemo.ts'

const DEMO = new URL('../public/demo/', import.meta.url).pathname
const bundle = JSON.parse(readFileSync(`${DEMO}search_demo.json`, 'utf8'))
const folds = Array.from({ length: bundle.folds }, (_, k) => readFileSync(`${DEMO}fold_${k}.txt`, 'utf8'))
const engine = buildEngine(bundle, readFileSync(`${DEMO}model.txt`, 'utf8'), folds)
const input = JSON.parse(readFileSync(0, 'utf8'))
process.stdout.write(
  JSON.stringify({
    search: (input.queries ?? []).map((q) => engine.search(q)),
    scores: (input.pairs ?? []).map((p) => engine.score(p.term, p.intent, p.items, p.fold ?? null)),
  }),
)
