// 빌드 전 검사: 검색 시연이 쓰는 입력 데이터와 모델 파일이 있고 서로 맞는지 본다. 어긋나면 exit 1 로 빌드를 멈춘다.
// 파일은 레포 루트에서 `uv run --group ml python -m ranker.export_demo` 로 만든다.
import { existsSync, readFileSync } from 'node:fs'

const DEMO = new URL('../public/demo/', import.meta.url).pathname
const fail = (msg) => {
  console.error(`검색 시연 파일 검사 실패: ${msg}`)
  process.exit(1)
}
for (const f of ['search_demo.json', 'model.txt']) if (!existsSync(DEMO + f)) fail(`public/demo/${f} 없음`)
const bundle = JSON.parse(readFileSync(`${DEMO}search_demo.json`, 'utf8'))
const model = readFileSync(`${DEMO}model.txt`, 'utf8')
if (!bundle.model_version) fail('search_demo.json 에 model_version 없음')
for (const k of ['venues', 'events', 'examples']) if (!bundle[k]?.length) fail(`search_demo.json 의 ${k} 가 비어 있음`)
const names = /^feature_names=(.*)$/m.exec(model)?.[1]
if (names !== bundle.features.join(' ')) fail('model.txt 와 search_demo.json 의 피처 목록이 다름')
if (!bundle.folds) fail('search_demo.json 에 folds(교차 검증 묶음 수) 없음')
for (let k = 0; k < bundle.folds; k++) {
  const f = `fold_${k}.txt`
  if (!existsSync(DEMO + f)) fail(`public/demo/${f} 없음(ranker.folds → ranker.export_demo)`)
  if (/^feature_names=(.*)$/m.exec(readFileSync(DEMO + f, 'utf8'))?.[1] !== names) fail(`${f} 의 피처 목록이 model.txt 와 다름`)
}
console.log(`검색 시연 파일 확인 · ${bundle.model_version} · 공간 ${bundle.venues.length} · 행사 ${bundle.events.length}`)
