/**
 * Every visible string of the Research Terminal, in English and Mongolian (charts, legends, tooltips, controls, notes).
 * Quoted report text and note titles are data, not chrome: they are shown as they are written.
 */
import type { VizPayload } from "./deep-viz";

export type Lang = "en" | "mn";
export type ChartId = "surface" | "correlation" | "volatility" | "knowledge" | "radar";
export const CHARTS: ChartId[] = ["surface", "correlation", "volatility", "knowledge", "radar"];

export type Hit =
  | { chart: "surface" | "volatility"; row: number; col: number } // row = chronological anchor index
  | { chart: "correlation"; row: number; col: number } // row = pair timeframe index, col = window index
  | { chart: "knowledge"; node: number }
  | { chart: "radar"; module: number; status: string };

export interface Tx {
  terminal: string;
  terminalSub: string;
  chartNames: Record<ChartId, string>;
  chartShort: Record<ChartId, string>;
  chartBlurb: Record<ChartId, string>;
  chartNote: Record<ChartId, string>;
  controls: {
    view3d: string; view2d: string; play: string; pause: string; reset: string; fullscreen: string; exitFullscreen: string;
    height: string; colour: string; sameAsHeight: string; events: string; dates: string; chart: string; group: string; viewMode: string; asof: string;
  };
  gestures: string;
  loading: string;
  noWebgl: string;
  reducedMotion: string;
  particles: string;
  stageLabel: Record<ChartId, string>;
  legend: { low: string; high: string; negative: string; positive: string; noData: string; hole: string; real: string; zero: string; units: string; corrTitle: string; ring: string };
  axes: { timeframe: string; anchor: string; window: string; pairTf: string; bars: (n: number) => string; share: string };
  metrics: Record<string, string>;
  modules: Record<string, string>;
  status: Record<string, string>;
  market: { present: string; excluded: string; "withheld-terms": string; absent: string; title: string; note: string };
  groups: Record<string, string>;
  edgeKinds: { link: string; names: string };
  summary: {
    surface: (cells: number, holes: number, rows: number) => string;
    knowledge: (nodes: number, edges: number, unresolved: number) => string;
    radar: (days: number) => string;
  };
  tip: {
    surfaceCell: (p: { metric: string; value: number; date: string; tf: string; status: string; colour: string | null }) => string;
    surfaceHole: (p: { date: string; tf: string }) => string;
    corrCell: (p: { tf: string; window: number; corr: number; pairs: number; previous: number | null; previousPairs: number | null; status: string }) => string;
    corrHole: (p: { tf: string; window: number; status: string }) => string;
    node: (p: { label: string; group: string; folder: string; status: string | null; degree: number; detail: string | null }) => string;
    radar: (p: { module: string; status: string; count: number; total: number; share: number }) => string;
  };
  table: { show: string; anchorCol: string; missing: string; corrRow: string };
  selected: { title: string; none: string; neighbours: string; clear: string; linked: (n: number) => string };
  nav: { terminal: string; analyses: string; conflicts: string; missing: string; sources: string; evidence: string; census: string; method: string; label: string };
  honest: { title: string; items: string[] };
}

const metricsEn: Record<string, string> = {
  rsi14: "RSI(14)", stochK14: "Stochastic %K(14)", adx14: "ADX(14)", plusDi14: "+DI(14)", minusDi14: "−DI(14)", bollPctB: "Bollinger %B",
  bollBandwidth: "Bollinger bandwidth", atrPctOfClose: "ATR(14) as % of close", roc10Pct: "ROC(10), %", ema20MinusEma50InAtr: "EMA20 − EMA50, in ATR",
  closeMinusEma50InAtr: "Close − EMA50, in ATR", volatilityPercentile: "Volatility percentile (500 bars)", tickVolumeCorr: "Corr(|change|, tick volume), 100 bars",
};
const metricsMn: Record<string, string> = {
  rsi14: "RSI(14)", stochK14: "Стохастик %K(14)", adx14: "ADX(14)", plusDi14: "+DI(14)", minusDi14: "−DI(14)", bollPctB: "Боллинжер %B",
  bollBandwidth: "Боллинжерийн өргөн", atrPctOfClose: "ATR(14), хаалтын хувиар", roc10Pct: "ROC(10), %", ema20MinusEma50InAtr: "EMA20 − EMA50, ATR-ээр",
  closeMinusEma50InAtr: "Хаалт − EMA50, ATR-ээр", volatilityPercentile: "Хэлбэлзлийн хувийн зэрэглэл (500 бар)", tickVolumeCorr: "Корр(|өөрчлөлт|, тикийн эзлэхүүн), 100 бар",
};

const f = (n: number, d = 4) => (Math.abs(n) >= 100 ? n.toFixed(1) : n.toFixed(d).replace(/0+$/, "").replace(/\.$/, ""));
export const fmt = f;

const en: Tx = {
  terminal: "Research Terminal",
  terminalSub: "Historical · descriptive · measured values only",
  chartNames: { surface: "3D Market Surface", correlation: "Intermarket Correlation Matrix", volatility: "Volatility Landscape", knowledge: "Knowledge Network", radar: "Research Coverage Radar" },
  chartShort: { surface: "Market Surface", correlation: "Correlation", volatility: "Volatility", knowledge: "Knowledge", radar: "Coverage" },
  chartBlurb: {
    surface: "One measure on the height axis across the six timeframes and the fixed historical times. Colour can show a second measure.",
    correlation: "Gold–silver return correlation by bar window and pair timeframe at the selected time, with the other markets' availability.",
    volatility: "ATR as a share of the close, with the 500-bar volatility percentile as colour, by timeframe and fixed time.",
    knowledge: "The vault's notes and the links between them, the nine book records, and the research conflicts that name them.",
    radar: "How many module-timeframe-days of the census each module has as ok, partial, missing or withheld.",
  },
  chartNote: {
    surface: "Only the glowing points are measured values. The faces between four neighbouring points are flat; where any corner is missing there is a hole, never an estimate. The time axis is ordinal: the fixed times are not evenly spaced.",
    correlation: "Bar height is the correlation itself (−1 to 1). The ring above a bar marks the previous window's value. Only gold and silver can be paired: the other markets are excluded, withheld or absent.",
    volatility: "Height is the ATR share of the close; colour is the volatility percentile. Both are descriptions of past bars, not forecasts. Missing cells are holes.",
    knowledge: "Positions come from a fixed layout that pulls linked notes together; distance means nothing else. Node size is the number of distinct linked notes. Flowing dots are decoration. Every vault note is a draft or unverified.",
    radar: "Each polygon is one status as a share of that module's census cells. Layers are stacked only so they do not overlap; height carries no value.",
  },
  controls: { view3d: "3D", view2d: "2D", play: "Play", pause: "Pause", reset: "Reset camera", fullscreen: "Fullscreen", exitFullscreen: "Exit fullscreen", height: "Height", colour: "Colour", sameAsHeight: "Same as height", events: "Include the 5 event dates", dates: "Fixed times", chart: "Chart", group: "Show", viewMode: "View", asof: "Selected time" },
  gestures: "Drag to rotate · scroll or pinch to zoom · right-drag or two fingers to pan",
  loading: "Loading the 3D engine…",
  noWebgl: "3D graphics are not available in this browser, so the same data is shown in 2D.",
  reducedMotion: "Reduced motion is on: animation is off. You can still rotate and zoom.",
  particles: "Floating particles and the grid glow are decoration, not data.",
  stageLabel: {
    surface: "Interactive 3D surface of one measure by timeframe and fixed time", correlation: "Interactive 3D bars of gold–silver correlation by window and timeframe",
    volatility: "Interactive 3D landscape of volatility by timeframe and fixed time", knowledge: "Interactive 3D network of vault notes and their links", radar: "Interactive 3D radar of research coverage by module",
  },
  legend: { low: "low", high: "high", negative: "negative", positive: "positive", noData: "no data", hole: "hole = no value at that cell", real: "glowing point = measured value", zero: "zero", units: "unit", corrTitle: "Correlation", ring: "ring = previous window" },
  axes: { timeframe: "Timeframe", anchor: "Fixed time (ordinal)", window: "Window", pairTf: "Pair timeframe", bars: (n) => `${n} bars`, share: "Share of census cells" },
  metrics: metricsEn,
  modules: { technical: "Technical", regime: "Regime", volume: "Volume", microstructure: "Microstructure", intermarket: "Intermarket", fundamental: "Fundamental", sentiment: "Sentiment", quantitative: "Quantitative" },
  status: { ok: "ok", partial: "partial", missing: "missing", "withheld-terms": "withheld (terms)" },
  market: { present: "in the data", excluded: "excluded", "withheld-terms": "withheld (terms)", absent: "not in the data", title: "Market availability", note: "Only markets marked 'in the data' can be paired. The reason is the registry's own wording." },
  groups: { book: "Book records", "book-note": "Book notes", connection: "Knowledge connections", concept: "Concept notes", evidence: "Research and evidence notes", index: "Index notes", template: "Templates", conflict: "Research conflicts (K1–K9)", family: "Project research documents" },
  edgeKinds: { link: "note links to note", names: "conflict record names the book, note or document" },
  summary: {
    surface: (cells, holes, rows) => `${cells} measured values, ${holes} holes, ${rows} fixed times`,
    knowledge: (nodes, edges, unresolved) => `${nodes} nodes, ${edges} links shown; ${unresolved} vault links did not resolve to a note and draw nothing`,
    radar: (days) => `Census of ${days.toLocaleString("en-US")} weekdays; counts are module-timeframe-days`,
  },
  tip: {
    surfaceCell: (p) => `${p.metric} = ${f(p.value)} · ${p.date} · ${p.tf} · section ${p.status}${p.colour ? ` · colour: ${p.colour}` : ""}`,
    surfaceHole: (p) => `${p.date} · ${p.tf}: no value (the data does not cover it)`,
    corrCell: (p) => `${p.tf} · ${p.window}-bar window: correlation ${f(p.corr)} (${p.pairs} pairs)${p.previous !== null ? ` · previous window ${f(p.previous)}${p.previousPairs ? ` (${p.previousPairs} pairs)` : ""}` : ""} · section ${p.status}`,
    corrHole: (p) => `${p.tf} · ${p.window}-bar window: no value · section ${p.status}`,
    node: (p) => `${p.label} · ${p.group}${p.folder ? ` · ${p.folder}` : ""}${p.status ? ` · status: ${p.status}` : ""} · ${p.degree} linked${p.detail ? ` · ${p.detail}` : ""}`,
    radar: (p) => `${p.module} · ${p.status}: ${p.count.toLocaleString("en-US")} of ${p.total.toLocaleString("en-US")} cells (${(p.share * 100).toFixed(1)}%)`,
  },
  table: { show: "Show the numbers as a table", anchorCol: "Fixed time", missing: "missing", corrRow: "Pair timeframe" },
  selected: { title: "Selected node", none: "Tap or click a node to pin it here.", neighbours: "Linked to", clear: "Clear", linked: (n) => `${n} linked` },
  nav: { terminal: "Terminal", analyses: "Eight analyses", conflicts: "Conflicts", missing: "Missing", sources: "Sources", evidence: "Evidence", census: "Census", method: "Method", label: "Sections" },
  honest: {
    title: "How to read this",
    items: [
      "Every value is copied from the reviewed historical report; nothing is estimated, smoothed or scored.",
      "A hole means the data has no value there. It is shown as a hole, never filled.",
      "Colours show magnitude only, not good or bad. Nothing here is a forecast, a signal or a measure of performance.",
      "Animation changes the view (camera, fades, drift), never a value.",
    ],
  },
};

const mn: Tx = {
  terminal: "Судалгааны терминал",
  terminalSub: "Түүхэн · тайлбарлах шинжтэй · зөвхөн хэмжсэн утга",
  chartNames: { surface: "3D зах зээлийн гадаргуу", correlation: "Зах зээл хоорондын корреляцийн матриц", volatility: "Хэлбэлзлийн ландшафт", knowledge: "Мэдлэгийн сүлжээ", radar: "Судалгааны хамрах хүрээний радар" },
  chartShort: { surface: "Гадаргуу", correlation: "Корреляци", volatility: "Хэлбэлзэл", knowledge: "Мэдлэг", radar: "Хамрах хүрээ" },
  chartBlurb: {
    surface: "Нэг хэмжүүрийг өндрийн тэнхлэгт, зургаан timeframe ба тогтсон түүхэн цагуудаар харуулна. Өнгөөр хоёр дахь хэмжүүрийг үзүүлж болно.",
    correlation: "Сонгосон цаг дахь алт–мөнгөний өгөөжийн корреляци: барын цонх ба хослолын timeframe-ээр, бусад зах зээлийн боломжтой эсэхийн хамт.",
    volatility: "ATR-ийн хаалтад эзлэх хувь, өнгөөр 500 барын хэлбэлзлийн хувийн зэрэглэл. Timeframe ба тогтсон цагаар.",
    knowledge: "Vault-ийн тэмдэглэлүүд ба тэдгээрийн хоорондын холбоос, есөн номын бүртгэл, тэдгээрийг нэрлэсэн судалгааны зөрчлүүд.",
    radar: "Модуль бүр census-ийн хэдэн модуль-timeframe-өдрийг ok, partial, missing эсвэл withheld төлөвтэй авсныг харуулна.",
  },
  chartNote: {
    surface: "Зөвхөн гэрэлтэж буй цэгүүд хэмжсэн утга мөн. Дөрвөн зэрэгцээ цэгийн хоорондох талбай хавтгай; нэг буланд нь утга дутвал нүх үлдэнэ, тооцоолж нөхөхгүй. Цагийн тэнхлэг эрэмбийн шинжтэй: тогтсон цагууд жигд зайтай биш.",
    correlation: "Баганын өндөр нь корреляци өөрөө (−1-ээс 1). Баганын дээрх цагираг өмнөх цонхны утгыг заана. Зөвхөн алт ба мөнгийг хослуулж болно: бусад зах зээл хасагдсан, хязгаарлагдсан эсвэл өгөгдөлд байхгүй.",
    volatility: "Өндөр нь ATR-ийн хаалтад эзлэх хувь, өнгө нь хэлбэлзлийн хувийн зэрэглэл. Хоёулаа өнгөрсөн барын тайлбар болохоос урьдчилсан таамаг биш. Дутуу нүд нь нүх хэвээр.",
    knowledge: "Байрлал нь холбогдсон тэмдэглэлүүдийг ойртуулдаг тогтсон байршуулалтаас гарсан; зай өөр утга агуулахгүй. Цэгийн хэмжээ нь холбогдсон өөр тэмдэглэлийн тоо. Урсаж буй цэгүүд чимэглэл. Vault-ийн бүх тэмдэглэл ноорог эсвэл баталгаажаагүй.",
    radar: "Олон өнцөгт бүр нь тухайн модулийн census нүдэн дэх нэг төлөвийн хувь. Давхарга нь давхцахгүйн тулд л өөр өөр түвшинд байгаа; өндөр утга агуулахгүй.",
  },
  controls: { view3d: "3D", view2d: "2D", play: "Тоглуулах", pause: "Зогсоох", reset: "Камерыг анхны байрлалд", fullscreen: "Бүтэн дэлгэц", exitFullscreen: "Бүтэн дэлгэцээс гарах", height: "Өндөр", colour: "Өнгө", sameAsHeight: "Өндөртэй адил", events: "5 онцгой огноог оруулах", dates: "Тогтсон цагууд", chart: "График", group: "Харуулах", viewMode: "Харагдац", asof: "Сонгосон цаг" },
  gestures: "Чирж эргүүлнэ · дугуй эсвэл хоёр хуруугаар томруулна · баруун товч чирэх эсвэл хоёр хуруугаар зөөнө",
  loading: "3D хөдөлгүүрийг ачаалж байна…",
  noWebgl: "Энэ хөтөч 3D график дэмжихгүй тул ижил өгөгдлийг 2D-ээр харуулж байна.",
  reducedMotion: "Хөдөлгөөнийг багасгах тохиргоо идэвхтэй: анимаци унтраастай. Эргүүлэх, томруулах боломжтой хэвээр.",
  particles: "Хөвөх тоосонцор ба торны гэрэлтэлт нь чимэглэл болохоос өгөгдөл биш.",
  stageLabel: {
    surface: "Нэг хэмжүүрийг timeframe ба тогтсон цагаар харуулсан интерактив 3D гадаргуу", correlation: "Алт–мөнгөний корреляцийг цонх ба timeframe-ээр харуулсан интерактив 3D багана",
    volatility: "Хэлбэлзлийг timeframe ба тогтсон цагаар харуулсан интерактив 3D ландшафт", knowledge: "Vault-ийн тэмдэглэл ба тэдгээрийн холбоосын интерактив 3D сүлжээ", radar: "Судалгааны хамрах хүрээг модуль тус бүрээр харуулсан интерактив 3D радар",
  },
  legend: { low: "бага", high: "их", negative: "сөрөг", positive: "эерэг", noData: "өгөгдөлгүй", hole: "нүх = тэр нүдэнд утга байхгүй", real: "гэрэлтэх цэг = хэмжсэн утга", zero: "тэг", units: "нэгж", corrTitle: "Корреляци", ring: "цагираг = өмнөх цонх" },
  axes: { timeframe: "Timeframe", anchor: "Тогтсон цаг (эрэмбийн)", window: "Цонх", pairTf: "Хослолын timeframe", bars: (n) => `${n} бар`, share: "Census нүдний хувь" },
  metrics: metricsMn,
  modules: { technical: "Техник", regime: "Горим", volume: "Эзлэхүүн", microstructure: "Бичил бүтэц", intermarket: "Зах зээл хоорондын", fundamental: "Суурь", sentiment: "Мэдрэмж", quantitative: "Тоон" },
  status: { ok: "бүрэн", partial: "хэсэгчилсэн", missing: "дутуу", "withheld-terms": "хязгаарласан (нөхцөл)" },
  market: { present: "өгөгдөлд байгаа", excluded: "хасагдсан", "withheld-terms": "хязгаарласан (нөхцөл)", absent: "өгөгдөлд байхгүй", title: "Зах зээлийн бэлэн байдал", note: "Зөвхөн «өгөгдөлд байгаа» зах зээлийг хослуулж болно. Шалтгаан нь бүртгэлийн өөрийнх нь үг." },
  groups: { book: "Номын бүртгэл", "book-note": "Номын тэмдэглэл", connection: "Мэдлэгийн холбоос", concept: "Ойлголтын тэмдэглэл", evidence: "Судалгаа ба нотолгооны тэмдэглэл", index: "Индекс тэмдэглэл", template: "Загвар", conflict: "Судалгааны зөрчил (K1–K9)", family: "Төслийн судалгааны баримт" },
  edgeKinds: { link: "тэмдэглэлээс тэмдэглэл рүү холбоос", names: "зөрчлийн бүртгэл ном, тэмдэглэл эсвэл баримтыг нэрлэсэн" },
  summary: {
    surface: (cells, holes, rows) => `${cells} хэмжсэн утга, ${holes} нүх, ${rows} тогтсон цаг`,
    knowledge: (nodes, edges, unresolved) => `${nodes} цэг, ${edges} холбоос харуулав; vault-ийн ${unresolved} холбоос тэмдэглэл рүү задрээгүй тул юу ч зурахгүй`,
    radar: (days) => `${days.toLocaleString("en-US")} ажлын өдрийн census; тоо нь модуль-timeframe-өдөр`,
  },
  tip: {
    surfaceCell: (p) => `${p.metric} = ${f(p.value)} · ${p.date} · ${p.tf} · хэсэг ${p.status}${p.colour ? ` · өнгө: ${p.colour}` : ""}`,
    surfaceHole: (p) => `${p.date} · ${p.tf}: утга байхгүй (өгөгдөл хамраагүй)`,
    corrCell: (p) => `${p.tf} · ${p.window} барын цонх: корреляци ${f(p.corr)} (${p.pairs} хос)${p.previous !== null ? ` · өмнөх цонх ${f(p.previous)}${p.previousPairs ? ` (${p.previousPairs} хос)` : ""}` : ""} · хэсэг ${p.status}`,
    corrHole: (p) => `${p.tf} · ${p.window} барын цонх: утга байхгүй · хэсэг ${p.status}`,
    node: (p) => `${p.label} · ${p.group}${p.folder ? ` · ${p.folder}` : ""}${p.status ? ` · төлөв: ${p.status}` : ""} · ${p.degree} холбоостой${p.detail ? ` · ${p.detail}` : ""}`,
    radar: (p) => `${p.module} · ${p.status}: ${p.total.toLocaleString("en-US")}-ийн ${p.count.toLocaleString("en-US")} нүд (${(p.share * 100).toFixed(1)}%)`,
  },
  table: { show: "Тоонуудыг хүснэгтээр харуулах", anchorCol: "Тогтсон цаг", missing: "дутуу", corrRow: "Хослолын timeframe" },
  selected: { title: "Сонгосон цэг", none: "Цэг дээр дарж энд бэхлээрэй.", neighbours: "Холбогдсон", clear: "Цэвэрлэх", linked: (n) => `${n} холбоостой` },
  nav: { terminal: "Терминал", analyses: "Найман шинжилгээ", conflicts: "Зөрчил", missing: "Дутуу мэдээлэл", sources: "Эх сурвалж", evidence: "Нотолгоо", census: "Census", method: "Арга зүй", label: "Хэсгүүд" },
  honest: {
    title: "Яаж унших вэ",
    items: [
      "Утга бүр хянагдсан түүхэн тайлангаас хуулагдсан; юу ч тооцоолж, тэгшилж, оноо болгож өгөөгүй.",
      "Нүх гэдэг нь тэнд өгөгдөлд утга байхгүй гэсэн үг. Нүх хэвээр харагдана, хэзээ ч нөхөхгүй.",
      "Өнгө нь зөвхөн хэмжээг харуулна, сайн муу биш. Энд байгаа зүйл урьдчилсан таамаг, дохио, гүйцэтгэлийн хэмжүүр биш.",
      "Анимаци нь харагдацыг (камер, бүдгэрэл, хөвөлт) өөрчилнө, утгыг хэзээ ч биш.",
    ],
  },
};

export const TEXT: Record<Lang, Tx> = { en, mn };

export function pairTfLabel(tf: string): string { return tf === "H1" ? "1H" : tf === "H4" ? "4H" : tf === "D1" ? "1D" : tf; }

/** Plain-text description of a hit; the same sentence is used by the 3D tooltip, the 2D tooltip and screen readers. */
export function describeHit(hit: Hit, viz: VizPayload, tx: Tx, opts: { heightMetric: string; colourMetric: string | null; corrAnchor: number }): string {
  switch (hit.chart) {
    case "surface":
    case "volatility": {
      const tf = viz.tfs[hit.col];
      const a = viz.anchors[hit.row];
      const m = viz.metrics.find((x) => x.id === opts.heightMetric);
      if (!m) return "";
      const v = m.values[hit.row][hit.col];
      if (v === null) return tx.tip.surfaceHole({ date: a.date, tf });
      const cm = opts.colourMetric ? viz.metrics.find((x) => x.id === opts.colourMetric) : null;
      const cv = cm ? cm.values[hit.row][hit.col] : null;
      const colour = cm ? `${tx.metrics[cm.id]} = ${cv === null ? tx.table.missing : f(cv)}` : null;
      return tx.tip.surfaceCell({ metric: tx.metrics[m.id], value: v, date: a.date, tf, status: tx.status[m.status[hit.row][hit.col]] ?? m.status[hit.row][hit.col], colour });
    }
    case "correlation": {
      const row = viz.corr[opts.corrAnchor]?.[hit.row];
      if (!row) return "";
      const win = row.windows[hit.col];
      const windowBars = [20, 60, 250][hit.col];
      const tf = pairTfLabel(row.tf);
      const st = tx.status[row.status] ?? row.status;
      return win ? tx.tip.corrCell({ tf, window: windowBars, corr: win.corr, pairs: win.pairs, previous: win.previous, previousPairs: win.previousPairs, status: st }) : tx.tip.corrHole({ tf, window: windowBars, status: st });
    }
    case "knowledge": {
      const n = viz.knowledge.nodes[hit.node];
      if (!n) return "";
      return tx.tip.node({ label: n.label, group: tx.groups[n.group] ?? n.group, folder: n.group === "family" ? "" : n.folder, status: n.status, degree: n.degree, detail: n.detail });
    }
    case "radar": {
      const r = viz.radar[hit.module];
      if (!r) return "";
      const count = r.counts[hit.status] ?? 0;
      return tx.tip.radar({ module: tx.modules[r.module], status: tx.status[hit.status] ?? hit.status, count, total: r.total, share: r.total ? count / r.total : 0 });
    }
  }
}
