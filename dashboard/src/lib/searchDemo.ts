/**
 * 검색 시연 엔진: 입력 검색어 하나를 브라우저에서 해석·채점해 기존 랭킹과 새 랭킹 결과를 낸다.
 *
 * ranker/query.py(해석) · ranker/features.py(피처) · LightGBM model.txt(트리 평가) · ranker/demo.py(후보·정렬·NDCG)를
 * 그대로 옮긴 것이다. 규칙을 바꿀 때는 파이썬 쪽을 먼저 고치고 ranker/test_demo_parity.py 로 두 쪽 결과가 같은지 확인한다.
 * 이 파일은 node 로도 그대로 돌린다(dashboard/scripts/demo_engine.mjs). 그래서 다른 모듈을 가져오지 않는다.
 */

export interface DemoBundle {
  model_version: string
  label_cutoff: string
  top: number
  features: string[]
  categories: Record<string, string[]>
  genres: string[]
  event_types: string[]
  regions: { name: string; centers: [number, number][] }[]
  synonyms: { genre: Record<string, string[]>; event_type: Record<string, string[]> }
  /** [venue_id, 공간명, 상권, 장르, 공간 유형, 위도, 경도, 폐업 0/1, 인기] */
  venues: [number, string, string, string, string, number, number, number, number][]
  /** [event_id, 행사명, venue_id, 행사 유형, 인기] */
  events: [number, string, number, string, number][]
  /** 검색어 → [행사 0/1, id, 정답 등급] */
  labels: Record<string, [number, number, number][]>
  examples: { q: string; kind: 'linked' | 'order' | 'unresolved' }[]
  worse: { q: string; kind: 'worse' } | null
}

export type Intent = 'genre' | 'region' | 'event_type' | 'venue_name' | 'other'
export type ItemType = 'venue' | 'event'

export interface Hit {
  item_type: ItemType
  item_id: number
  name: string
  genre: string
  venue_type: string
  event_type: string | null
  /** 순위 모델 점수. 기존 랭킹은 null */
  score: number | null
  /** 정답 등급 0~3. 라벨이 없으면 null */
  label: number | null
}

export interface Side {
  count: number
  /** 라벨 있는 후보만 순서대로 놓고 센 NDCG@10. 라벨이 없거나 관련 후보가 없으면 null */
  ndcg: number | null
  top: Hit[]
}

export interface SearchResult {
  q: string
  term: string | null
  intent: Intent
  exact: boolean
  label_key: string | null
  before: Side
  after: Side
}

interface Venue {
  id: number
  name: string
  head: string
  region: string
  genre: string
  type: string
  lat: number
  lng: number
  closed: boolean
  pop: number
}
interface Event {
  id: number
  name: string
  venue: number
  type: string
  pop: number
}
interface Cand {
  item_type: ItemType
  item_id: number
  venue_id: number
  popularity: number
  keyword: boolean
}

// ---------- 해석 (ranker/query.py) ----------

const MIN_PREFIX = 2

/** 소문자로 바꾸고 공백·구분자(·, /)를 지운다. */
export function normalize(q: string): string {
  return q.trim().toLowerCase().replace(/[\s·/]+/g, '')
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// ---------- 모델 (LightGBM 텍스트 모델) ----------

interface Tree {
  leaves: number
  feature: Int32Array
  threshold: Float64Array
  decision: Int32Array
  left: Int32Array
  right: Int32Array
  value: Float64Array
  catBound: Int32Array
  catBits: Uint32Array
}

/** model.txt 의 트리들을 읽는다. 필요한 줄이 없으면 오류를 낸다. */
export function parseModel(text: string): { features: string[]; trees: Tree[] } {
  const head = text.split('\nTree=')[0]
  const names = /^feature_names=(.*)$/m.exec(head)?.[1]
  if (!names) throw new Error('model.txt: feature_names 없음')
  const trees: Tree[] = []
  for (const block of text.split('\nTree=').slice(1)) {
    const body = block.split('\nend of trees')[0]
    const kv = new Map<string, string>()
    for (const line of body.split('\n')) {
      const i = line.indexOf('=')
      if (i > 0) kv.set(line.slice(0, i), line.slice(i + 1))
    }
    const nums = (k: string) => (kv.get(k) ?? '').split(' ').filter(Boolean).map(Number)
    const leaves = Number(kv.get('num_leaves'))
    const value = Float64Array.from(nums('leaf_value'))
    if (!leaves || value.length !== leaves) throw new Error('model.txt: 트리 형식이 다름')
    trees.push({
      leaves,
      feature: Int32Array.from(nums('split_feature')),
      threshold: Float64Array.from(nums('threshold')),
      decision: Int32Array.from(nums('decision_type')),
      left: Int32Array.from(nums('left_child')),
      right: Int32Array.from(nums('right_child')),
      value,
      catBound: Int32Array.from(nums('cat_boundaries')),
      catBits: Uint32Array.from(nums('cat_threshold')),
    })
  }
  if (!trees.length) throw new Error('model.txt: 트리 없음')
  return { features: names.split(' '), trees }
}

const ZERO = 1e-35

/** 트리 하나의 잎 값. 분기 규칙은 LightGBM Tree::NumericalDecision · CategoricalDecision 과 같다. */
function leaf(t: Tree, x: Float64Array): number {
  if (t.leaves === 1) return t.value[0]
  let node = 0
  while (node >= 0) {
    const d = t.decision[node]
    let v = x[t.feature[node]]
    let goLeft: boolean
    if (d & 1) {
      const c = Number.isNaN(v) ? -1 : Math.trunc(v)
      if (c < 0) goLeft = false
      else {
        const k = t.threshold[node]
        const lo = t.catBound[k]
        const word = c >>> 5
        goLeft = word < t.catBound[k + 1] - lo && ((t.catBits[lo + word] >>> (c & 31)) & 1) === 1
      }
    } else {
      const missing = (d >> 2) & 3
      if (Number.isNaN(v) && missing !== 2) v = 0
      if ((missing === 1 && Math.abs(v) <= ZERO) || (missing === 2 && Number.isNaN(v))) goLeft = (d & 2) !== 0
      else goLeft = v <= t.threshold[node]
    }
    node = goLeft ? t.left[node] : t.right[node]
  }
  return t.value[~node]
}

// ---------- 피처 (ranker/features.py) ----------

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const p1 = rad(lat1)
  const p2 = rad(lat2)
  const dp = p2 - p1
  const dl = rad(lng2 - lng1)
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 6371.0 * 2 * Math.asin(Math.sqrt(a))
}

// ---------- NDCG (ranker/train.py) ----------

function dcg(labels: number[], k: number): number {
  let v = 0
  for (let i = 0; i < Math.min(k, labels.length); i++) v += (2 ** labels[i] - 1) / Math.log2(i + 2)
  return v
}

/** 이상적 DCG 가 0(관련 후보 없음)이면 null, 보여 준 결과가 없으면 0. */
function ndcg(order: number[], labels: number[], k: number): number | null {
  const ideal = dcg([...labels].sort((a, b) => b - a), k)
  if (ideal === 0) return null
  return order.length ? dcg(order, k) / ideal : 0
}

// ---------- 엔진 ----------

export interface Engine {
  bundle: DemoBundle
  resolve: (q: string) => { term: string | null; intent: Intent }
  exact: (q: string) => boolean
  /** 정식 이름과 의도를 주고 (종류, id) 쌍들을 채점한다. 원본과 점수를 대조할 때 쓴다. */
  score: (term: string | null, intent: Intent, pairs: [ItemType, number][]) => number[]
  search: (q: string) => SearchResult
}

export function buildEngine(bundle: DemoBundle, modelText: string): Engine {
  const model = parseModel(modelText)
  if (model.features.join(' ') !== bundle.features.join(' ')) throw new Error('모델과 번들의 피처 목록이 다름')
  const top = bundle.top

  const venues = new Map<number, Venue>()
  for (const [id, name, region, genre, type, lat, lng, closed, pop] of bundle.venues)
    venues.set(id, { id, name, head: name.split(' ')[0], region, genre, type, lat, lng, closed: closed === 1, pop })
  const events = new Map<number, Event>()
  const byVenue = new Map<number, number[]>()
  const hosts = new Set<string>()
  for (const [id, name, venue, type, pop] of bundle.events) {
    events.set(id, { id, name, venue, type, pop })
    byVenue.set(venue, [...(byVenue.get(venue) ?? []), id])
    hosts.add(`${venue}|${type}`)
  }
  const venueIds = [...venues.keys()].sort((a, b) => a - b)
  const openIds = venueIds.filter((id) => !venues.get(id)!.closed)
  const firstByHead = new Map<string, number>()
  for (const id of venueIds) {
    const h = venues.get(id)!.head
    if (!firstByHead.has(h)) firstByHead.set(h, id)
  }
  const centers = new Map(bundle.regions.map((r) => [r.name, r.centers]))
  const regions = bundle.regions.map((r) => r.name)

  // QueryParser.__post_init__ 과 같은 순서로 사전을 만든다(먼저 들어간 것이 이기는 곳은 setDefault).
  const canon = new Map<string, string>()
  const setDefault = (k: string, v: string) => void (canon.has(k) || canon.set(k, v))
  for (const g of bundle.genres) {
    canon.set(normalize(g), g)
    for (const t of bundle.synonyms.genre[g] ?? []) canon.set(normalize(t), g)
  }
  for (const e of bundle.event_types) {
    canon.set(normalize(e), e)
    for (const t of bundle.synonyms.event_type[e] ?? []) canon.set(normalize(t), e)
  }
  for (const r of regions) {
    canon.set(normalize(r), r)
    for (const part of r.split('·')) setDefault(normalize(part), r)
  }
  const names = bundle.venues.map((v) => v[1])
  const headsAll = names.map((n) => n.split(' ')[0])
  names.forEach((full, i) => setDefault(normalize(full), headsAll[i]))
  for (const h of headsAll) setDefault(normalize(h), h)
  const headMap = new Map<string, string>()
  for (const h of headsAll) headMap.set(normalize(h), h)
  const heads = [...headMap].sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]))
  const v1Exact = new Set([...bundle.genres, ...regions, ...bundle.event_types, ...headsAll, ...names].map((x) => x.toLowerCase()))

  const intentOf = (term: string): Intent =>
    bundle.genres.includes(term) ? 'genre' : regions.includes(term) ? 'region' : bundle.event_types.includes(term) ? 'event_type' : 'venue_name'

  const resolve = (q: string): { term: string | null; intent: Intent } => {
    const k = normalize(q)
    if (!k) return { term: null, intent: 'other' }
    const hit = canon.get(k)
    if (hit !== undefined) return { term: hit, intent: intentOf(hit) }
    if (k.length >= MIN_PREFIX) for (const [nk, h] of heads) if (nk.startsWith(k)) return { term: h, intent: 'venue_name' }
    return { term: null, intent: 'other' }
  }
  const exact = (q: string) => v1Exact.has(q.trim().toLowerCase())

  const catIndex = new Map(Object.entries(bundle.categories).map(([k, vals]) => [k, new Map(vals.map((v, i) => [v, i]))]))
  const code = (feature: string, value: string) => catIndex.get(feature)!.get(value) ?? -1

  /** row_features + encode: 쌍 하나의 피처 벡터(범주형은 범주 사전의 정수 코드, 모르는 값 −1). */
  const featuresOf = (c: Cand, term: string | null, intent: Intent): Float64Array => {
    const v = venues.get(c.venue_id)!
    const etype = c.item_type === 'event' ? events.get(c.item_id)!.type : ''
    const qTerm = intent === 'genre' || intent === 'region' || intent === 'event_type' ? (term ?? '') : intent === 'venue_name' ? '공간명' : '해석 못 함'
    let dist = NaN
    const cs = term ? centers.get(term) : undefined
    if (intent === 'region' && term && term !== '기타' && cs?.length) dist = Math.min(...cs.map(([la, ln]) => haversineKm(v.lat, v.lng, la, ln)))
    const named = intent === 'venue_name' ? venues.get(firstByHead.get(term ?? '') ?? -1) : undefined
    const b = (x: boolean) => (x ? 1 : 0)
    return Float64Array.from([
      code('query_intent', intent),
      code('query_term', qTerm),
      code('item_type', c.item_type),
      code('item_genre', v.genre),
      code('item_venue_type', v.type),
      code('item_event_type', etype || '없음'),
      b(intent === 'genre' && v.genre === term),
      b(intent === 'region' && v.region === term),
      dist,
      b(intent === 'event_type' && etype === term),
      b(intent === 'event_type' && hosts.has(`${c.venue_id}|${term}`)),
      b(intent === 'venue_name' && v.head === term),
      b(named !== undefined && v.region === named.region && v.genre === named.genre),
      Math.log1p(c.popularity),
    ])
  }
  const predict = (x: Float64Array) => {
    let s = 0
    for (const t of model.trees) s += leaf(t, x)
    return s
  }

  /** ranker/demo.py Demo.candidates 와 같은 규칙·같은 순서. */
  const candidates = (term: string, intent: Intent): Cand[] => {
    const out: Cand[] = []
    const addVenue = (id: number, keyword: boolean) =>
      out.push({ item_type: 'venue', item_id: id, venue_id: id, popularity: venues.get(id)!.pop, keyword })
    const addEvent = (id: number, keyword: boolean) => {
      const e = events.get(id)!
      out.push({ item_type: 'event', item_id: id, venue_id: e.venue, popularity: e.pop, keyword })
    }
    if (intent === 'genre' || intent === 'region') {
      for (const id of openIds) {
        if (venues.get(id)![intent] !== term) continue
        addVenue(id, true)
        for (const e of byVenue.get(id) ?? []) addEvent(e, true)
      }
    } else if (intent === 'event_type') {
      for (const id of openIds) {
        if (hosts.has(`${id}|${term}`)) addVenue(id, false)
        for (const e of byVenue.get(id) ?? []) if (events.get(e)!.type === term) addEvent(e, true)
      }
    } else if (intent === 'venue_name') {
      const named = venues.get(firstByHead.get(term) ?? -1)
      for (const id of openIds) {
        const v = venues.get(id)!
        if (v.head === term) {
          addVenue(id, true)
          for (const e of byVenue.get(id) ?? []) addEvent(e, true)
        } else if (named && v.region === named.region && v.genre === named.genre) addVenue(id, false)
      }
    }
    return out
  }

  const labelMaps = new Map<string, Map<string, number>>()
  const labelsOf = (key: string | null): Map<string, number> => {
    if (!key) return new Map()
    let m = labelMaps.get(key)
    if (!m) {
      m = new Map((bundle.labels[key] ?? []).map(([e, id, g]) => [`${e ? 'event' : 'venue'}:${id}`, g]))
      labelMaps.set(key, m)
    }
    return m
  }
  const byTypeId = (a: Cand, b: Cand) => cmp(a.item_type, b.item_type) || a.item_id - b.item_id

  const hitOf = (c: Cand, score: number | null, label: number | null): Hit => {
    const v = venues.get(c.venue_id)!
    const e = c.item_type === 'event' ? events.get(c.item_id)! : null
    return { item_type: c.item_type, item_id: c.item_id, name: e ? e.name : v.name, genre: v.genre, venue_type: v.type, event_type: e ? e.type : null, score, label }
  }

  const search = (q: string): SearchResult => {
    const { term, intent } = resolve(q)
    const isExact = exact(q)
    const cands = term === null ? [] : candidates(term, intent)
    const key = term !== null && bundle.labels[term.toLowerCase()] ? term.toLowerCase() : null
    const labels = labelsOf(key)
    const all = [...labels.values()]

    const side = (rows: Cand[], scores: Map<Cand, number> | null): Side => {
      const ranked = [...rows].sort((a, b) => (scores ? scores.get(b)! - scores.get(a)! : b.popularity - a.popularity) || byTypeId(a, b))
      const shown = ranked.flatMap((c) => {
        const g = labels.get(`${c.item_type}:${c.item_id}`)
        return g === undefined ? [] : [g]
      })
      return {
        count: rows.length,
        ndcg: labels.size ? ndcg(shown, all, top) : null,
        top: ranked.slice(0, top).map((c) => hitOf(c, scores ? scores.get(c)! : null, labels.get(`${c.item_type}:${c.item_id}`) ?? null)),
      }
    }
    const scores = new Map(cands.map((c) => [c, predict(featuresOf(c, term, intent))]))
    return {
      q,
      term,
      intent,
      exact: isExact,
      label_key: key,
      before: side(isExact ? cands.filter((c) => c.keyword) : [], null),
      after: side(cands, scores),
    }
  }

  const score = (term: string | null, intent: Intent, pairs: [ItemType, number][]) =>
    pairs.map(([t, id]) => {
      const venue_id = t === 'event' ? events.get(id)!.venue : id
      return predict(featuresOf({ item_type: t, item_id: id, venue_id, popularity: (t === 'event' ? events.get(id)!.pop : venues.get(id)!.pop) ?? 0, keyword: false }, term, intent))
    })

  return { bundle, resolve, exact, score, search }
}
