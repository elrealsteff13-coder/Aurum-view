// Sistema de niveles y experiencia (XP) de AURUM.
// Todo es local: el progreso vive en S.xp, junto al resto de los datos, así que se guarda en
// IndexedDB (con respaldo en localStorage) y viaja en la exportación/importación JSON.
//
// Reglas de seguridad contra XP duplicada:
//  - La XP solo se concede en EVENTOS concretos (crear un movimiento, crear una meta, completarla,
//    abrir Estadísticas, cerrar un mes con presupuesto). Nunca al renderizar ni al cargar la página.
//  - Cada concesión usa una clave única en S.xp.claimed: editar, recargar o repetir no la repite.
//  - Cada acción tiene un tope diario (y algunas, mensual, semanal o de por vida).
//  - Importar copias JSON no pasa por aquí: no concede XP.
import './progress.css'

/* ====================== Niveles ====================== */
export const MAX_LEVEL = 20
export const LEVEL_NAMES = [
  'Principiante', 'Aprendiz', 'Organizado', 'Ahorrador', 'Explorador',
  'Estratega', 'Experto', 'Maestro', 'Sabio', 'Gran Maestro',
  'Visionario', 'Guardián', 'Arquitecto', 'Mentor', 'Eminencia',
  'Magnate', 'Soberano', 'Titán', 'Ícono', 'Leyenda de Aurum',
]

/** XP que hay que reunir para pasar del nivel n al n+1: 50 + 22·(n−1) + 4·(n−1)², redondeado a múltiplos de 5.
 *  Los primeros niveles llegan rápido (50, 75, 110…) y el crecimiento es cuadrático, no exponencial. */
export const stepXP = (n: number) => Math.round((50 + 22 * (n - 1) + 4 * (n - 1) ** 2) / 5) * 5

/** THRESH[n] = XP total necesaria para alcanzar el nivel n (THRESH[1] = 0). */
export const THRESH: number[] = [0, 0]
for (let n = 1; n < MAX_LEVEL; n++) THRESH[n + 1] = THRESH[n] + stepXP(n)

export function levelInfo(total: number) {
  let n = 1
  while (n < MAX_LEVEL && total >= THRESH[n + 1]) n++
  const max = n >= MAX_LEVEL
  const into = total - THRESH[n]
  const need = max ? 0 : THRESH[n + 1] - THRESH[n]
  return {
    n, name: LEVEL_NAMES[n - 1], max, into, need,
    left: max ? 0 : need - into,
    pct: max ? 100 : Math.max(0, Math.min(100, (into / need) * 100)),
    nextName: max ? '' : LEVEL_NAMES[n],
  }
}

/* ====================== Reglas de XP ====================== */
export type Kind = 'ingreso' | 'gasto' | 'meta' | 'metaOk' | 'pres' | 'stats'
const KINDS: Kind[] = ['ingreso', 'gasto', 'meta', 'metaOk', 'pres', 'stats']

export const RULES: Record<Kind, { xp: number; label: string; limit: string; perDay?: number; life?: number }> = {
  ingreso: { xp: 10, perDay: 5, label: 'Registrar un ingreso', limit: 'hasta 5 al día' },
  gasto: { xp: 5, perDay: 5, label: 'Registrar un gasto', limit: 'hasta 5 al día (se premia el registro, no el gasto)' },
  meta: { xp: 20, perDay: 3, life: 10, label: 'Crear una meta de ahorro', limit: 'hasta 3 al día y 10 en total' },
  metaOk: { xp: 50, perDay: 2, label: 'Completar una meta de ahorro', limit: 'una vez por meta, hasta 2 al día' },
  pres: { xp: 30, label: 'Cumplir un presupuesto mensual', limit: 'una vez por mes cerrado' },
  stats: { xp: 15, label: 'Consultar tus estadísticas', limit: 'una vez por semana' },
}
const WINDOW_DAYS = 31 // un movimiento solo da XP si su fecha es de hoy o de los últimos 31 días (nunca futura)
const MAX_LOG = 100

/* ====================== Recompensas ====================== */
export interface Reward { lvl: number; id: string; kind: 'title' | 'badge' | 'frame' | 'effect' | 'special' | 'gold'; icon: string; name: string; desc: string; title?: string }
export const REWARDS: Reward[] = [
  { lvl: 2, id: 'title-aprendiz', kind: 'title', icon: 'tag', title: 'Aprendiz', name: 'Título “Aprendiz”', desc: 'Puedes mostrarlo bajo tu nivel.' },
  { lvl: 3, id: 'badge-brote', kind: 'badge', icon: 'medal', name: 'Insignia “Brote”', desc: 'Una pequeña estrella acompaña a tu emblema.' },
  { lvl: 5, id: 'frame', kind: 'frame', icon: 'frame', name: 'Marco decorativo', desc: 'Un doble aro ornamental rodea tu emblema.' },
  { lvl: 7, id: 'effect', kind: 'effect', icon: 'spark', name: 'Destello de experto', desc: 'Un brillo suave recorre tu emblema y tu barra.' },
  { lvl: 10, id: 'aura', kind: 'special', icon: 'flame', title: 'Gran Maestro', name: 'Aura dorada y título “Gran Maestro”', desc: 'Tu emblema se rodea de un halo dorado.' },
  { lvl: 15, id: 'gold-badge', kind: 'gold', icon: 'gem', name: 'Insignia dorada', desc: 'Tu emblema se forja en oro.' },
  { lvl: 20, id: 'title-legend', kind: 'title', icon: 'crown', title: 'Leyenda de Aurum', name: 'Título “Leyenda de Aurum”', desc: 'El rango más alto de Aurum, con corona.' },
]
export const rewardsAt = (lvl: number) => REWARDS.filter((r) => r.lvl === lvl)

/* ====================== Logros ====================== */
interface Ach { id: string; icon: string; name: string; desc: string; test: (X: any) => boolean }
const lvlOf = (X: any) => levelInfo(X.total).n
export const ACHIEVEMENTS: Ach[] = [
  { id: 'first-in', icon: 'up', name: 'Primer ingreso', desc: 'Registra tu primer ingreso.', test: (X) => X.cnt.ingreso >= 1 },
  { id: 'first-out', icon: 'down', name: 'Primer gasto', desc: 'Registra tu primer gasto.', test: (X) => X.cnt.gasto >= 1 },
  { id: 'first-goal', icon: 'target', name: 'Con un objetivo', desc: 'Crea tu primera meta de ahorro.', test: (X) => X.cnt.meta >= 1 },
  { id: 'goal-done', icon: 'trophy', name: 'Meta cumplida', desc: 'Completa una meta de ahorro.', test: (X) => X.cnt.metaOk >= 1 },
  { id: 'goals-3', icon: 'trophy', name: 'Ahorrador nato', desc: 'Completa 3 metas de ahorro.', test: (X) => X.cnt.metaOk >= 3 },
  { id: 'budget-ok', icon: 'shield', name: 'Presupuesto cumplido', desc: 'Cierra un mes dentro de tus presupuestos.', test: (X) => X.cnt.pres >= 1 },
  { id: 'analyst', icon: 'chart', name: 'Analista', desc: 'Consulta tus estadísticas.', test: (X) => X.cnt.stats >= 1 },
  { id: 'log-25', icon: 'check', name: 'Constancia', desc: 'Suma 25 movimientos con XP.', test: (X) => X.cnt.ingreso + X.cnt.gasto >= 25 },
  { id: 'log-100', icon: 'check', name: 'Disciplina', desc: 'Suma 100 movimientos con XP.', test: (X) => X.cnt.ingreso + X.cnt.gasto >= 100 },
  { id: 'lvl-5', icon: 'star', name: 'Explorador', desc: 'Llega al nivel 5.', test: (X) => lvlOf(X) >= 5 },
  { id: 'lvl-10', icon: 'flame', name: 'Camino de maestro', desc: 'Llega al nivel 10.', test: (X) => lvlOf(X) >= 10 },
  { id: 'lvl-20', icon: 'crown', name: 'Leyenda', desc: 'Llega al nivel 20.', test: (X) => lvlOf(X) >= 20 },
]

/* ====================== Estado (S.xp) ====================== */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const ymOf = (d: Date) => iso(d).slice(0, 7)
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
function parseISO(s: any): Date | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || ''))
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null
}
function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  const y = t.getUTCFullYear()
  return `${y}-W${pad(Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7))}`
}

export const blankXP = () => ({
  v: 1,
  total: 0,
  log: [] as any[],                       // historial reciente (máx. 100)
  claimed: {} as Record<string, number>,  // claves ya premiadas (anti-duplicados)
  day: { d: '', n: {} as Record<string, number>, sig: [] as string[] }, // contadores del día
  life: { meta: 0 },                      // contadores de por vida (topes)
  cnt: { ingreso: 0, gasto: 0, meta: 0, metaOk: 0, pres: 0, stats: 0 } as Record<string, number>,
  ach: {} as Record<string, number>,      // logros desbloqueados → fecha
  bm: {} as Record<string, number>,       // meses en los que hubo presupuestos activos
  title: 'auto',                          // título mostrado ('auto' = nombre del rango)
  sound: true,                            // sonido al subir de nivel
  since: Date.now(),
})

/** Valida y normaliza S.xp (datos antiguos, ausentes, importados o mal formados). Devuelve true si algo cambió.
 *  Un usuario que ya tenía datos y no tenía S.xp arranca en nivel 1 con 0 XP: no se toca nada más de S. */
export function ensureXP(S: any): boolean {
  const before = JSON.stringify(S.xp)
  const x = S.xp && typeof S.xp === 'object' && !Array.isArray(S.xp) ? S.xp : {}
  const out = blankXP()
  const int = (v: any, max: number) => Math.max(0, Math.min(max, Math.floor(+v) || 0))
  out.total = int(x.total, 1e7)
  out.since = +x.since > 0 ? +x.since : Date.now()
  out.sound = x.sound !== false
  out.log = (Array.isArray(x.log) ? x.log : [])
    .filter((e: any) => e && KINDS.includes(e.type) && +e.xp > 0 && +e.ts > 0)
    .slice(0, MAX_LOG)
    .map((e: any) => ({ id: String(e.id || uid()).slice(0, 30), ts: +e.ts, xp: int(e.xp, 1000), type: e.type, label: String(e.label || '').slice(0, 80) }))
  if (x.claimed && typeof x.claimed === 'object' && !Array.isArray(x.claimed)) {
    Object.entries(x.claimed).filter(([k, v]) => k.length <= 80 && +v > 0).sort((a: any, b: any) => b[1] - a[1]).slice(0, 1500)
      .forEach(([k, v]: any) => (out.claimed[k] = +v))
  }
  const dy = x.day && typeof x.day === 'object' ? x.day : {}
  out.day = {
    d: parseISO(dy.d) ? dy.d : '',
    n: Object.fromEntries(KINDS.map((k) => [k, int(dy.n && dy.n[k], 1000)]).filter(([, v]) => (v as number) > 0)),
    sig: (Array.isArray(dy.sig) ? dy.sig : []).filter((s: any) => typeof s === 'string' && s.length <= 140).slice(-60),
  }
  out.life = { meta: int(x.life && x.life.meta, 1e5) }
  KINDS.forEach((k) => (out.cnt[k] = int(x.cnt && x.cnt[k], 1e6)))
  ACHIEVEMENTS.forEach((a) => { if (x.ach && +x.ach[a.id] > 0) out.ach[a.id] = +x.ach[a.id] })
  if (x.bm && typeof x.bm === 'object') Object.keys(x.bm).filter((k) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k)).forEach((k) => (out.bm[k] = 1))
  const lv = levelInfo(out.total).n
  const t = REWARDS.find((r) => r.id === x.title && r.title && r.lvl <= lv)
  out.title = t ? t.id : 'auto'
  S.xp = out
  return before !== JSON.stringify(out)
}

/* ====================== Concesión de XP ====================== */
export interface XpResult { gained: number; labels: string[]; ups: number[]; ach: string[] }
export function mergeRes(a: XpResult | null, b: XpResult | null): XpResult | null {
  if (!a) return b
  if (!b) return a
  return { gained: a.gained + b.gained, labels: [...a.labels, ...b.labels], ups: [...new Set([...a.ups, ...b.ups])].sort((x, y) => x - y), ach: [...a.ach, ...b.ach] }
}

function newAchievements(X: any, now: number): string[] {
  const got: string[] = []
  ACHIEVEMENTS.forEach((a) => { if (!X.ach[a.id] && a.test(X)) { X.ach[a.id] = now; got.push(a.id) } })
  return got
}

function grant(X: any, kind: Kind, key: string, label: string, sig: string | null, now: Date): XpResult {
  const ts = now.getTime(), xp = RULES[kind].xp
  const before = levelInfo(X.total).n
  X.claimed[key] = ts
  X.day.n[kind] = (X.day.n[kind] || 0) + 1
  if (sig) X.day.sig.push(sig)
  if (kind === 'meta') X.life.meta++
  X.cnt[kind]++
  X.total += xp
  X.log.unshift({ id: uid(), ts, xp, type: kind, label: label.slice(0, 80) })
  X.log.length = Math.min(X.log.length, MAX_LOG)
  const after = levelInfo(X.total).n
  const ups: number[] = []
  for (let n = before + 1; n <= after; n++) ups.push(n)
  return { gained: xp, labels: [label], ups, ach: newAchievements(X, ts) }
}

function today(X: any, now: Date) {
  const d = iso(now)
  if (X.day.d !== d) X.day = { d, n: {}, sig: [] } // nuevo día: contadores a cero
  return d
}

/** Concede XP por un evento. Devuelve null si no corresponde (validación fallida, tope alcanzado o ya premiado).
 *  Se llama SOLO al crear algo nuevo: nunca al editar, importar, renderizar o recargar. */
export function xpEvent(S: any, kind: Kind, ctx: { mov?: any; goal?: any } = {}, now = new Date()): XpResult | null {
  if (!S || !KINDS.includes(kind) || kind === 'pres') return null
  ensureXP_soft(S)
  const X = S.xp, rule = RULES[kind]
  today(X, now)
  let key = '', label = '', sig: string | null = null

  if (kind === 'ingreso' || kind === 'gasto') {
    const m = ctx.mov
    if (!m || !m.id || m.type !== kind || !(+m.amount > 0) || !isFinite(+m.amount)) return null
    const md = parseISO(m.date)
    if (!md) return null
    const age = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - md.getTime()) / 864e5)
    if (age < 0 || age > WINDOW_DAYS) return null // futuro o demasiado antiguo: sin XP
    key = `mov:${m.id}`
    sig = `m|${m.type}|${(+m.amount).toFixed(2)}|${String(m.desc || '').trim().toLowerCase().slice(0, 40)}|${m.date}`
    label = `${kind === 'ingreso' ? 'Ingreso' : 'Gasto'} registrado · ${String(m.cat || 'Otros').slice(0, 30)}`
  } else if (kind === 'meta' || kind === 'metaOk') {
    const g = ctx.goal
    if (!g || !g.id || !(+g.target > 0)) return null
    if (kind === 'metaOk') {
      if (!(+g.saved >= +g.target)) return null
      key = `goaldone:${g.id}`
      label = `Meta completada · ${String(g.name || '').slice(0, 40)}`
    } else {
      if (!String(g.name || '').trim()) return null
      key = `goal:${g.id}`
      sig = `g|${String(g.name).trim().toLowerCase().slice(0, 40)}|${+g.target}`
      label = `Meta creada · ${String(g.name).slice(0, 40)}`
    }
  } else if (kind === 'stats') {
    if (!Array.isArray(S.movs) || !S.movs.length) return null // sin datos que analizar no hay recompensa
    key = `stats:${isoWeek(now)}`
    label = 'Estadísticas consultadas esta semana'
  }

  if (X.claimed[key]) return null
  if (rule.perDay && (X.day.n[kind] || 0) >= rule.perDay) return null
  if (kind === 'meta' && X.life.meta >= (rule.life as number)) return null
  if (sig && X.day.sig.includes(sig)) return null // mismo movimiento/meta repetido hoy (p. ej. doble clic)
  return grant(X, kind, key, label, sig, now)
}

// Igual que ensureXP, pero sin reescribir si S.xp ya es válido (xpEvent se llama muchas veces).
function ensureXP_soft(S: any) { if (!S.xp || typeof S.xp !== 'object' || !S.xp.claimed || !S.xp.cnt) ensureXP(S) }

/** Mantenimiento al abrir/renderizar: normaliza S.xp, anota el mes con presupuestos activos y
 *  evalúa los meses ya cerrados. Devuelve si algo cambió (para guardar) y la XP concedida, si hubo. */
export function syncXP(S: any, now = new Date()): { changed: boolean; res: XpResult | null } {
  if (!S) return { changed: false, res: null }
  const snap = JSON.stringify(S.xp)
  ensureXP(S)
  const X = S.xp, cur = ymOf(now), ts = now.getTime()
  let res: XpResult | null = null
  const budgets = Object.entries(S.budgets && typeof S.budgets === 'object' ? S.budgets : {}).filter(([, v]) => +v > 0) as [string, any][]
  if (budgets.length) X.bm[cur] = 1

  // Presupuesto mensual: un mes ya cerrado, con presupuestos activos mientras se usaba la app, da XP
  // una sola vez si hubo ≥5 gastos, se usó algún presupuesto y ninguna categoría con límite se pasó.
  Object.keys(X.bm).filter((k) => k < cur).sort().forEach((k) => {
    const key = `pres:${k}`
    if (X.claimed[key]) return
    X.claimed[key] = ts // se evalúa una única vez, aprobado o no
    const gastos = (S.movs || []).filter((m: any) => m && m.type === 'gasto' && String(m.date).slice(0, 7) === k)
    if (gastos.length < 5 || !budgets.length) return
    const spent = (c: string) => gastos.filter((m: any) => m.cat === c).reduce((s: number, m: any) => s + m.amount, 0)
    const ok = budgets.every(([c, b]) => spent(c) <= +b + 0.001) && budgets.some(([c]) => spent(c) > 0)
    if (!ok) return
    const before = levelInfo(X.total).n
    X.total += RULES.pres.xp
    X.cnt.pres++
    X.log.unshift({ id: uid(), ts, xp: RULES.pres.xp, type: 'pres', label: `Presupuesto cumplido · ${monthName(k)}` })
    X.log.length = Math.min(X.log.length, MAX_LOG)
    const ups: number[] = []
    for (let n = before + 1; n <= levelInfo(X.total).n; n++) ups.push(n)
    res = mergeRes(res, { gained: RULES.pres.xp, labels: [`Presupuesto cumplido · ${monthName(k)}`], ups, ach: [] })
  })
  // Logros por nivel/contadores que pudieran faltar
  const na = newAchievements(X, ts)
  if (na.length) res = mergeRes(res, { gained: 0, labels: [], ups: [], ach: na })
  // Limpieza: meses evaluados con más de 14 meses y claves viejas
  const old = ts - 425 * 864e5
  Object.keys(X.claimed).forEach((k) => { if (X.claimed[k] < old) delete X.claimed[k] })
  Object.keys(X.bm).forEach((k) => { if (new Date(+k.slice(0, 4), +k.slice(5), 1).getTime() < old) delete X.bm[k] })
  return { changed: snap !== JSON.stringify(S.xp), res }
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const monthName = (k: string) => `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`

/* ====================== Iconos y emblema ====================== */
const ICON: Record<string, string> = {
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8 6.8 19.6l1-5.8L3.5 9.7l5.9-.9z"/>',
  crown: '<path d="M4 18h16M5 18L3.5 8l5 4L12 5l3.5 7 5-4L19 18z"/>',
  gem: '<path d="M7 4h10l4 5-9 11L3 9zM3 9h18M9 4L7.5 9 12 20l4.5-11L15 4"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
  frame: '<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><rect x="8" y="8" width="8" height="8" rx="1.5"/>',
  tag: '<path d="M4 7a3 3 0 0 1 3-3h5.5L20 11.5 12.5 19 4 10.5z"/><circle cx="8.2" cy="8.2" r="1"/>',
  medal: '<circle cx="12" cy="14.5" r="5"/><path d="M8.5 3.5L12 9l3.5-5.5M12 12.2v4.6"/>',
  flame: '<path d="M12 3c.8 3.6 5 5.2 5 10a5 5 0 0 1-10 0c0-2 .9-3.2 2-4.2 0 2 1 3 2 3 .3-3-1-5 1-8.8z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>',
  chart: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  trophy: '<path d="M7 4h10v4a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 13v4M8 20h8M10 17h4"/>',
  up: '<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>',
  down: '<path d="M3 7l6 6 4-4 8 9M15 18h6v-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  pres: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  meta: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>',
  metaOk: '<path d="M7 4h10v4a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 13v4M8 20h8M10 17h4"/>',
  ingreso: '<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>',
  gasto: '<path d="M3 7l6 6 4-4 8 9M15 18h6v-6"/>',
  stats: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  sound: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>',
}
const ic = (k: string, cls = '') => `<svg class="xp-ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ''}</svg>`

/** Emblema del nivel. Las recompensas ya desbloqueadas se ven en él: insignia (3), marco (5), destello (7),
 *  aura (10), oro (15) y corona (20). Solo usa variables de tema. */
export function emblem(level: number, size = 96) {
  const cls = ['xp-emb', level >= 3 && 'b-badge', level >= 5 && 'b-frame', level >= 7 && 'b-fx', level >= 10 && 'b-aura', level >= 15 && 'b-gold', level >= 20 && 'b-legend'].filter(Boolean).join(' ')
  const fs = level >= 10 ? 27 : 32
  return `<span class="${cls}" style="--sz:${size}px" role="img" aria-label="Insignia de nivel ${level}"><svg viewBox="0 0 100 100" aria-hidden="true">
    ${level >= 5 ? '<circle class="em-f1" cx="50" cy="50" r="47"/><circle class="em-f2" cx="50" cy="50" r="43"/>' : '<circle class="em-f0" cx="50" cy="50" r="46"/>'}
    <polygon class="em-hex" points="50,15 80.3,32.5 80.3,67.5 50,85 19.7,67.5 19.7,32.5"/>
    <text class="em-n" x="50" y="${50 + fs * 0.36}" text-anchor="middle" font-size="${fs}">${level}</text>
    ${level >= 20 ? '<path class="em-crown" d="M38 13l4 5 8-8 8 8 4-5-2 10H40z"/>' : ''}
    ${level >= 3 ? '<g class="em-badge" transform="translate(76 76)"><circle r="10"/><path d="M0-5.5l1.6 3.4 3.7.5-2.7 2.6.7 3.7L0 3.4l-3.3 1.8.7-3.7-2.7-2.6 3.7-.5z"/></g>' : ''}
  </svg></span>`
}

/* ====================== Tarjeta del dashboard ====================== */
export function progressCardHTML(S: any) {
  ensureXP_soft(S)
  const L = levelInfo(S.xp.total)
  const msg = L.max ? 'Nivel máximo alcanzado' : `${L.left} XP para el nivel ${L.n + 1} · ${L.nextName}`
  return `<button type="button" class="xp-mini${L.n >= 7 ? ' b-fx' : ''}" data-v="prog" aria-label="Mi progreso: nivel ${L.n}, ${L.name}. ${msg}. Abrir">
    <span class="xp-mini-e">${emblem(L.n, 54)}</span>
    <span class="xp-mini-b"><span class="xp-mini-t"><b>Nivel ${L.n} · ${esc(L.name)}</b><small>${S.xp.total.toLocaleString('es-PE')} XP</small></span>
      <span class="xp-bar sm${L.n >= 7 ? ' b-fx' : ''}"><i style="width:${L.pct.toFixed(1)}%"></i></span>
      <small class="xp-mini-s">${msg}</small></span>
    <span class="xp-mini-go" aria-hidden="true">Ver progreso ›</span>
  </button>`
}

/* ====================== Sección "Mi progreso" ====================== */
const fmtDay = (ts: number) => {
  const d = new Date(ts), n = new Date()
  const k = iso(d)
  if (k === iso(n)) return 'Hoy ' + d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })
  if (k === iso(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1))) return 'Ayer'
  return d.toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })
}

export function activeTitle(X: any): string {
  const lv = levelInfo(X.total).n
  const r = REWARDS.find((x) => x.id === X.title && x.title && x.lvl <= lv)
  return r ? (r.title as string) : ''
}

export function progressViewHTML(S: any, now = new Date()) {
  ensureXP_soft(S)
  const X = S.xp, L = levelInfo(X.total), fx = L.n >= 7 ? ' b-fx' : ''
  const unlocked = REWARDS.filter((r) => r.lvl <= L.n), locked = REWARDS.filter((r) => r.lvl > L.n)
  const achN = ACHIEVEMENTS.filter((a) => X.ach[a.id]).length
  const title = activeTitle(X)
  const titles = REWARDS.filter((r) => r.title && r.lvl <= L.n)
  const dn = X.day.d === iso(now) ? X.day.n : {}

  const hero = `<div class="card xp-hero${L.n >= 10 ? ' b-aura' : ''}">
    <div class="xp-hero-in">
      <div class="xp-hero-e">${emblem(L.n, 118)}</div>
      <div class="xp-hero-m">
        <div class="xp-kick">NIVEL ${L.n} DE ${MAX_LEVEL}</div>
        <h2 class="xp-rank">${esc(L.name)}</h2>
        ${title && title !== L.name ? `<div class="xp-chip">${ic('tag')}${esc(title)}</div>` : ''}
        <div class="xp-bar${fx}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(L.pct)}" aria-label="Progreso hacia el siguiente nivel"><i style="width:${L.pct.toFixed(1)}%"></i></div>
        <div class="xp-meta"><span>${L.max ? 'Nivel máximo' : `${L.into} / ${L.need} XP`}</span><span>${L.max ? '¡Alcanzaste la cima de Aurum!' : `Faltan <b>${L.left} XP</b> para el nivel ${L.n + 1} · ${esc(L.nextName)}`}</span></div>
      </div>
      <div class="xp-stats">
        <div><b>${X.total.toLocaleString('es-PE')}</b><small>XP total</small></div>
        <div><b>${achN}<i>/${ACHIEVEMENTS.length}</i></b><small>Logros</small></div>
        <div><b>${unlocked.length}<i>/${REWARDS.length}</i></b><small>Recompensas</small></div>
      </div>
    </div></div>`

  const next = locked.slice(0, 3)
  const nextCard = `<div class="card"><h2>Próximas recompensas</h2>${next.length ? next.map((r) => {
    const need = THRESH[r.lvl] - X.total
    return `<div class="xp-rw"><span class="xp-rw-i">${ic(r.icon)}</span><span class="xp-rw-t"><b>${esc(r.name)}</b><small>${esc(r.desc)}</small></span><span class="xp-rw-l"><b>Nivel ${r.lvl}</b><small>${need.toLocaleString('es-PE')} XP</small></span></div>`
  }).join('') : '<div class="empty">¡Desbloqueaste todas las recompensas!</div>'}
    ${unlocked.length ? `<details class="xp-det"><summary class="sub">Recompensas desbloqueadas (${unlocked.length})</summary>${unlocked.map((r) => `<div class="xp-rw on"><span class="xp-rw-i">${ic(r.icon)}</span><span class="xp-rw-t"><b>${esc(r.name)}</b><small>${esc(r.desc)}</small></span><span class="xp-rw-l"><b>Nivel ${r.lvl}</b></span></div>`).join('')}</details>` : ''}
  </div>`

  const rules = (Object.keys(RULES) as Kind[]).map((k) => {
    const r = RULES[k]
    const used = r.perDay ? ` <span class="xp-used">${Math.min(dn[k] || 0, r.perDay)}/${r.perDay} hoy</span>` : ''
    return `<div class="xp-rule"><span class="xp-rw-i">${ic(k)}</span><span class="xp-rw-t"><b>${r.label}</b><small>${r.limit}${used}</small></span><span class="xp-plus">+${r.xp} XP</span></div>`
  }).join('')
  const rulesCard = `<div class="card"><h2>Cómo ganar experiencia</h2>${rules}<p class="sub xp-note">Editar o importar movimientos no da XP, y los movimientos con fecha futura o de hace más de ${WINDOW_DAYS} días tampoco. Aurum premia que registres y cumplas tus metas, nunca que gastes.</p></div>`

  const achCard = `<div class="card"><h2>Logros <span class="sub">· ${achN} de ${ACHIEVEMENTS.length}</span></h2><div class="xp-ach">${ACHIEVEMENTS.map((a) => {
    const on = !!X.ach[a.id]
    return `<div class="xp-a${on ? ' on' : ''}" title="${esc(a.desc)}"><span class="xp-a-i">${ic(on ? a.icon : 'lock')}</span><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></div>`
  }).join('')}</div></div>`

  const logCard = `<div class="card"><h2>Historial de experiencia</h2>${X.log.length ? `<div class="xp-log">${X.log.slice(0, 30).map((e: any) => `<div class="xp-l"><span class="xp-rw-i sm">${ic(e.type)}</span><span class="xp-rw-t"><b>${esc(e.label)}</b><small>${fmtDay(e.ts)}</small></span><span class="xp-plus">+${e.xp}</span></div>`).join('')}</div>` : '<div class="empty">Aún no tienes experiencia.<br>Registra un ingreso o un gasto para ganar tus primeros XP.</div>'}</div>`

  const prefs = `<div class="card"><h2>Preferencias</h2>
    <div class="row xp-pref"><div><label for="xp-title">Título mostrado</label><select id="xp-title"><option value="auto">Según mi rango (${esc(L.name)})</option>${titles.map((t) => `<option value="${t.id}" ${X.title === t.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select></div>
    <div><label>Sonido al subir de nivel</label><button type="button" class="gh xp-snd-b" data-xp-snd aria-pressed="${X.sound}">${ic(X.sound ? 'sound' : 'mute')} ${X.sound ? 'Activado' : 'Desactivado'}</button></div></div>
    <details class="xp-det"><summary class="sub">Ver todos los niveles</summary><div class="xp-ladder">${LEVEL_NAMES.map((nm, i) => {
      const n = i + 1, rw = rewardsAt(n)
      return `<div class="xp-lv${n <= L.n ? ' on' : ''}${n === L.n ? ' cur' : ''}"><b>${n}</b><span>${esc(nm)}${rw.length ? ` <small>· ${rw.map((r) => esc(r.name)).join(', ')}</small>` : ''}</span><small>${THRESH[n].toLocaleString('es-PE')} XP</small></div>`
    }).join('')}</div></details></div>`

  return hero + `<div class="grid c2 xp-g">${nextCard}${rulesCard}</div><div class="grid c2 xp-g">${achCard}${logCard}</div><div class="xp-g">${prefs}</div>`
}

/* ====================== Avisos y celebración ====================== */
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
let popT: any

function xpPop(res: XpResult) {
  let el = document.getElementById('xp-pop')
  if (!el) { el = document.createElement('div'); el.id = 'xp-pop'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el) }
  const names = res.ach.map((id) => ACHIEVEMENTS.find((a) => a.id === id)?.name).filter(Boolean)
  const lbl = res.labels.length === 1 ? esc(res.labels[0]) : ''
  el.innerHTML = (res.gained ? `<div class="xp-pop-x"><b>+${res.gained} XP</b>${lbl ? `<span>${lbl}</span>` : ''}</div>` : '') +
    names.map((n) => `<div class="xp-pop-a">${ic('medal')}Logro desbloqueado · <b>${esc(n)}</b></div>`).join('')
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show')
  clearTimeout(popT); popT = setTimeout(() => el!.classList.remove('show'), names.length ? 3600 : 2400)
}

function chime() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext
    if (!AC) return
    const ctx = new AC(), t0 = ctx.currentTime + 0.03
    ;[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * 0.12
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(ctx.destination)
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9)
      o.start(t); o.stop(t + 0.95)
    })
    setTimeout(() => ctx.close && ctx.close(), 2200)
  } catch (e) { /* sin audio disponible: se ignora */ }
}

function particles() {
  if (calm()) return ''
  const N = 34
  return Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2 + Math.random() * 0.5, r = 90 + Math.random() * 190
    const tx = Math.cos(a) * r, ty = Math.sin(a) * r - 40, d = 1.3 + Math.random() * 1.1, s = 4 + Math.random() * 6
    return `<i class="xp-p ${i % 3 === 0 ? 'ac' : ''}" style="--tx:${tx.toFixed(0)}px;--ty:${ty.toFixed(0)}px;--d:${d.toFixed(2)}s;--s:${s.toFixed(1)}px;--r:${(Math.random() * 540).toFixed(0)}deg;--dl:${(Math.random() * 0.25).toFixed(2)}s"></i>`
  }).join('')
}

export function showLevelUp(S: any, res: XpResult, hooks: { save: () => any }) {
  if (document.querySelector('.xp-ov')) return
  const lvl = res.ups[res.ups.length - 1], L = levelInfo(S.xp.total)
  const nm = LEVEL_NAMES[lvl - 1]
  const rw = res.ups.flatMap(rewardsAt)
  const nxt = REWARDS.find((r) => r.lvl > lvl)
  const ach = res.ach.map((id) => ACHIEVEMENTS.find((a) => a.id === id)?.name).filter(Boolean)
  const prev = document.activeElement as HTMLElement | null
  const ov = document.createElement('div')
  ov.className = 'xp-ov'
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'xp-ov-t')
  ov.innerHTML = `<div class="xp-ov-parts" aria-hidden="true">${particles()}</div>
    <div class="xp-ov-card">
      <div class="xp-ov-k">${res.ups.length > 1 ? `¡Subiste ${res.ups.length} niveles!` : '¡Subiste de nivel!'}</div>
      <div class="xp-ov-e">${emblem(lvl, 132)}</div>
      <h2 id="xp-ov-t">Nivel ${lvl}</h2>
      <div class="xp-ov-r">${esc(nm)}</div>
      <div class="xp-ov-rw">${rw.length ? `<small>${rw.length > 1 ? 'Recompensas desbloqueadas' : 'Recompensa desbloqueada'}</small>${rw.map((r) => `<div class="xp-ov-i">${ic(r.icon)}<span><b>${esc(r.name)}</b><small>${esc(r.desc)}</small></span></div>`).join('')}`
        : `<small>Sigue así</small><div class="xp-ov-i">${nxt ? `${ic(nxt.icon)}<span><b>Próxima recompensa: nivel ${nxt.lvl}</b><small>${esc(nxt.name)}</small></span>` : `${ic('star')}<span><b>Has completado Aurum</b><small>¡Eres una leyenda!</small></span>`}</div>`}
      </div>
      ${ach.length ? `<div class="xp-ov-a">${ic('medal')} Logro desbloqueado · <b>${ach.map(esc).join(', ')}</b></div>` : ''}
      <div class="xp-ov-f"><button type="button" class="gh xp-ov-s" aria-pressed="${S.xp.sound}" title="Activar o desactivar el sonido">${ic(S.xp.sound ? 'sound' : 'mute')}<span>${S.xp.sound ? 'Sonido' : 'Sin sonido'}</span></button>
        <button type="button" class="btn xp-ov-ok">Continuar</button></div>
      <div class="xp-ov-m">${L.max ? 'Nivel máximo' : `${L.left} XP para el nivel ${L.n + 1}`}</div>
    </div>`
  const lock = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  document.body.appendChild(ov)
  const ok = ov.querySelector<HTMLButtonElement>('.xp-ov-ok')!, snd = ov.querySelector<HTMLButtonElement>('.xp-ov-s')!
  const close = () => {
    ov.classList.add('out')
    document.removeEventListener('keydown', key, true)
    setTimeout(() => { ov.remove(); document.body.style.overflow = lock }, calm() ? 0 : 220)
    prev && prev.isConnected && prev.focus && prev.focus()
  }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? snd : ok).focus() } // foco atrapado en la ventana
  }
  document.addEventListener('keydown', key, true)
  ok.onclick = close
  snd.onclick = () => {
    S.xp.sound = !S.xp.sound
    snd.setAttribute('aria-pressed', String(S.xp.sound))
    snd.innerHTML = `${ic(S.xp.sound ? 'sound' : 'mute')}<span>${S.xp.sound ? 'Sonido' : 'Sin sonido'}</span>`
    if (S.xp.sound) chime()
    hooks.save()
  }
  ok.focus()
  if (S.xp.sound) chime()
}

/** Muestra el resultado de una concesión: mini aviso "+XP" o ventana de celebración si subió de nivel.
 *  Los niveles se celebran solo aquí (al ocurrir el evento), así que no reaparecen al recargar. */
export function announce(S: any, res: XpResult | null, hooks: { save: () => any }) {
  if (!res || (!res.gained && !res.ach.length)) return
  if (res.ups.length) setTimeout(() => showLevelUp(S, res, hooks), calm() ? 0 : 450)
  else xpPop(res)
}

/* ====================== Controles de la sección ====================== */
export function initProgress(h: { S: () => any; save: () => any; render: () => void }) {
  // La barra móvil se desplaza (ver progress.css). Como main.ts la repinta entera en cada render,
  // se vuelve a centrar el botón activo para que no "salte" al inicio.
  const nav = document.getElementById('nav')
  if (nav) new MutationObserver(() => {
    const on = nav.querySelector<HTMLElement>('button.on')
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2
  }).observe(nav, { childList: true })
  document.addEventListener('click', async (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-xp-snd]')
    const S = h.S()
    if (!b || !S) return
    ensureXP_soft(S)
    S.xp.sound = !S.xp.sound
    if (S.xp.sound) chime()
    await h.save(); h.render()
  })
  document.addEventListener('change', async (e) => {
    const t = e.target as HTMLSelectElement, S = h.S()
    if (!S || t.id !== 'xp-title') return
    ensureXP_soft(S)
    const lv = levelInfo(S.xp.total).n
    S.xp.title = REWARDS.some((r) => r.id === t.value && r.title && r.lvl <= lv) ? t.value : 'auto'
    await h.save(); h.render()
  })
}
