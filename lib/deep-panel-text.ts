/**
 * Fixed labels of the eight-analysis panels, in English and Mongolian.
 * Only the page's own words are translated. Values, measure names, report
 * quotes, missing-reasons and caveats come from the committed report and stay
 * exactly as written there (English).
 */
import type { Lang } from "./deep-terminal-text";

type Fn = (...a: string[]) => string;
const s = (v: string) => v;

const en = {
  "mod.technical": s("Technical"), "mod.regime": s("Regime"), "mod.volume": s("Volume"), "mod.microstructure": s("Microstructure"),
  "mod.intermarket": s("Intermarket"), "mod.fundamental": s("Fundamental"), "mod.sentiment": s("Sentiment"), "mod.quantitative": s("Quantitative"),
  "blurb.technical": s("Formula values of closed XAUUSD bars on six timeframes. A formula value is not a forecast."),
  "blurb.regime": s("Descriptive labels: trend strength band, volatility rank, session, spread and clock caveats."),
  "blurb.volume": s("Broker tick counts of a demo server. This is not traded volume."),
  "blurb.microstructure": s("The quoted spread of each bar. It is not a cost series and not a realised spread."),
  "blurb.intermarket": s("XAUUSD against XAGUSD only. Other markets are listed as missing."),
  "blurb.fundamental": s("Economic series from ALFRED. Withheld while the FRED terms are not cleared."),
  "blurb.sentiment": s("COMEX gold managed-money positioning. It is not retail XAUUSD sentiment."),
  "blurb.quantitative": s("Sample coverage and the uncertainty of the correlations. Approximations, not a bootstrap."),
  "status.ok": s("ok"), "status.partial": s("partial"), "status.missing": s("missing"), "status.withheld-terms": s("withheld (terms)"),
  "help.ok": s("every item of the module could be computed"),
  "help.partial": s("some items are computed and some are missing; see Missing"),
  "help.missing": s("nothing could be computed at this time"),
  "help.withheld-terms": s("the source exists but its terms are not cleared, so no value was read"),
  "reg.admitted": s("admitted"), "reg.withheld-terms": s("withheld (terms)"), "reg.excluded": s("excluded"), "reg.pending": s("pending"),
  ofTimeframes: ((n) => ` (of ${n} timeframes)`) as Fn,
  chooseTime: s("Choose a historical time"),
  anchorsNote: ((n, why) => `${n} fixed times, chosen from data features only (never from a price move): ${why}.`) as Fn,
  snapshotAt: ((t) => `Snapshot at ${t}`) as Fn,
  snapshotNote: s("Every module saw only bars that had closed, and records that were public, by this time. Nothing after the as-of time was read."),
  conflictsFound: ((n) => `${n} rule${n === "1" ? "" : "s"} found conflicting readings across timeframes (see Conflicting evidence).`) as Fn,
  conflictsNone: s("No conflict rule fired at this time."),
  missingKinds: ((n) => `${n} kinds of missing information are listed below.`) as Fn,
  sources: s("Sources (source registry status)"), noSource: s("No source is attached to this section."),
  missing: s("Missing"), missingNone: s("Nothing the module needed was absent at this time."), caveats: s("Caveats"),
  measure: s("Measure"),
  "cap.technical": s("Technical measures by timeframe"), "cap.regime": s("Regime labels by timeframe"),
  "cap.volume": s("Tick-count measures by timeframe"), "cap.microstructure": s("Spread measures by timeframe"),
  pairTitle: ((tf) => `XAUUSD vs XAGUSD, ${tf}`) as Fn,
  noPair: s("No closed bar pair at this time."), commonBars: s("Common closed bars:"), ratio: s("XAUUSD/XAGUSD price ratio:"),
  corrCaption: ((tf) => `Correlation of returns, ${tf}`) as Fn,
  window: s("Window (bars)"), corr: s("Corr"), previousWindow: s("Previous window"),
  approx: s("Approximations: the effective sample size uses the lag-1 autocorrelations, and the interval is a Fisher-z interval. A blocked bootstrap was not run, so treat both as rough."),
  coverage: s("Sample coverage (closed bars available at this time)"), barsSince: s("bars since"),
  corrUncertainty: s("Correlation uncertainty, XAUUSD vs XAGUSD"), corrUncertaintyCap: s("Correlation, effective sample size and approximate 95% interval"),
  "q.timeframe": s("Timeframe"), "q.window": s("Window"), "q.pairs": s("Pairs"), "q.corr": s("Corr"), "q.lag1": s("Lag-1 (gold / silver)"), "q.neff": s("n_eff (approx.)"), "q.interval": s("95% interval (approx.)"),
  conflictsTitle: s("Conflicting evidence"),
  conflictsMeta: ((n, m) => `${n} rule${n === "1" ? "" : "s"} fired · ${m} source disagreement${m === "1" ? "" : "s"}`) as Fn,
  conflictsNote: s("Conflicts are listed, never netted: no overall reading is given, and none of them is resolved here."),
  betweenTf: s("Between timeframes, at this time"),
  betweenBooks: s("Between the books and the project's own research"),
  recordedNote: ((n) => `The recorded disagreements that bear on the modules present at this time. The report records ${n} in all.`) as Fn,
  noRecorded: s("No recorded source disagreement bears on the modules present at this time."),
  treatment: s("Treatment:"),
  otherRecorded: ((n) => `The other ${n} recorded disagreements (they bear on modules that are missing at this time)`) as Fn,
  missingTitle: s("Missing information"),
  missingMeta: ((n, m) => `${n} at this time · ${m} in the whole data set`) as Fn,
  atTime: ((t) => `At ${t}`) as Fn,
  noneMissing: s("Nothing was reported missing at this time."),
  absentWhole: s("Absent from the whole development data set (report level)"),
  missingLabel: s("Missing:"),
  registryTitle: s("Source registry"),
  registryNote: ((w) => `Written on ${w}. A section whose source is not admitted here is shown as missing or withheld, never read around.`) as Fn,
  "r.source": s("Source"), "r.status": s("Status"), "r.reason": s("Reason"),
  priorTitle: s("Earlier research evidence"), priorMeta: ((w) => `report level · written ${w}`) as Fn,
  verdict: s("Verdict:"),
  docLine: ((doc, files) => `Document: ${doc}. Result files (SHA-256): ${files}.`) as Fn,
  censusTitle: s("How often this occurs in the data"),
  censusMeta: ((n, a, b) => `${n} weekdays, ${a} to ${b}`) as Fn,
  censusNote: ((rule) => `Counts only: ${rule}. Report level; not part of the snapshot above.`) as Fn,
  censusLine: ((a, b, c) => `At least one conflict rule fired on ${a} of ${b} days; integrity failures: ${c}.`) as Fn,
  days: s("days"),
  statusByDays: s("Section status by days (every module and timeframe)"), daysPerStatus: s("Days per section status"), section: s("Section"),
  methodTitle: s("Method, conventions and standards"), reportLevel: s("report level"),
  methodNote: ((lo, hi, win, sp) => `Each formula comes from a book; most carry no tested evidence. They are used as formulas only, never as a signal. Regime constants: ADX below ${lo} is weak, ${hi} or more is strong; the volatility percentile uses the last ${win} bars; a spread above ${sp} of ATR is flagged.`) as Fn,
  formulaSources: s("Formula sources and what each is used for"),
  evidenceLabel: s("evidence:"), useLabel: s("use:"),
  standards: ((n) => `Quantitative standards checklist (${n})`) as Fn, state: s("State:"),
  quotesEnglish: s("Quoted report text, measure names, missing-reasons and caveats are shown as written in the report (English)."),
} as const;

export type PanelKey = keyof typeof en;

const mn: Record<PanelKey, string | Fn> = {
  "mod.technical": "Техникийн", "mod.regime": "Дэглэм", "mod.volume": "Эзлэхүүн", "mod.microstructure": "Бичил бүтэц",
  "mod.intermarket": "Зах хоорондын", "mod.fundamental": "Суурь", "mod.sentiment": "Мэдрэмж", "mod.quantitative": "Тоон",
  "blurb.technical": "Хаагдсан XAUUSD барын томьёоны утга, зургаан таймфрейм дээр. Томьёоны утга нь таамаг биш.",
  "blurb.regime": "Тайлбарлах шошго: трендийн хүч, хэлбэлзлийн эрэмбэ, сесс, спрэд, цагийн анхааруулга.",
  "blurb.volume": "Demo серверийн брокерийн tick тоо. Энэ нь арилжаалагдсан эзлэхүүн биш.",
  "blurb.microstructure": "Бар бүрийн санал болгосон спрэд. Зардлын цуваа биш, бодит спрэд биш.",
  "blurb.intermarket": "Зөвхөн XAUUSD ба XAGUSD. Бусад зах зээлийг дутуу гэж жагсаасан.",
  "blurb.fundamental": "ALFRED-ийн эдийн засгийн цуваа. FRED-ийн нөхцөл зөвшөөрөгдөөгүй тул хязгаарласан.",
  "blurb.sentiment": "COMEX алтны managed-money байршил. Жижиглэнгийн XAUUSD мэдрэмж биш.",
  "blurb.quantitative": "Түүврийн хамрах хүрээ ба корреляцийн тодорхойгүй байдал. Ойролцоо тооцоо, bootstrap биш.",
  "status.ok": "хэвийн", "status.partial": "хэсэгчилсэн", "status.missing": "дутуу", "status.withheld-terms": "хязгаарласан (нөхцөл)",
  "help.ok": "модулийн бүх зүйлийг тооцоолж чадсан",
  "help.partial": "зарим зүйлийг тооцоолсон, зарим нь дутуу; Дутуу хэсгийг үз",
  "help.missing": "энэ цагт юуг ч тооцоолж чадаагүй",
  "help.withheld-terms": "эх сурвалж байгаа боловч нөхцөл нь зөвшөөрөгдөөгүй тул утгыг уншаагүй",
  "reg.admitted": "хүлээн авсан", "reg.withheld-terms": "хязгаарласан (нөхцөл)", "reg.excluded": "хасагдсан", "reg.pending": "хүлээгдэж буй",
  ofTimeframes: (n) => ` (${n} таймфреймээс)`,
  chooseTime: "Түүхэн цагаа сонгох",
  anchorsNote: (n, why) => `${n} тогтсон цаг, зөвхөн өгөгдлийн шинж чанараар сонгосон (үнийн хөдөлгөөнөөр хэзээ ч биш): ${why}.`,
  snapshotAt: (t) => `${t} дахь агшин`,
  snapshotNote: "Модуль бүр энэ цагт хаагдсан бар болон нийтэд ил байсан бичлэгийг л харсан. Тухайн цагаас хойших зүйлийг уншаагүй.",
  conflictsFound: (n) => `${n} дүрэм таймфреймүүд хоорондын зөрчилтэй заалт илрүүлсэн (Зөрчилтэй нотолгоог үз).`,
  conflictsNone: "Энэ цагт зөрчлийн дүрэм идэвхжээгүй.",
  missingKinds: (n) => `Доор ${n} төрлийн дутуу мэдээллийг жагсаав.`,
  sources: "Эх сурвалж (бүртгэлийн төлөв)", noSource: "Энэ хэсэгт эх сурвалж холбоогүй.",
  missing: "Дутуу", missingNone: "Модульд хэрэгтэй зүйл энэ цагт дутаагүй.", caveats: "Анхааруулга",
  measure: "Хэмжүүр",
  "cap.technical": "Таймфрейм тус бүрийн техникийн хэмжүүр", "cap.regime": "Таймфрейм тус бүрийн дэглэмийн шошго",
  "cap.volume": "Таймфрейм тус бүрийн tick тооны хэмжүүр", "cap.microstructure": "Таймфрейм тус бүрийн спрэдийн хэмжүүр",
  pairTitle: (tf) => `XAUUSD ба XAGUSD, ${tf}`,
  noPair: "Энэ цагт хаагдсан бар хос байхгүй.", commonBars: "Нийтлэг хаагдсан бар:", ratio: "XAUUSD/XAGUSD үнийн харьцаа:",
  corrCaption: (tf) => `Өгөөжийн корреляци, ${tf}`,
  window: "Цонх (бар)", corr: "Корр.", previousWindow: "Өмнөх цонх",
  approx: "Ойролцоо тооцоо: үр дүнтэй түүврийн хэмжээг lag-1 автокорреляциар, интервалыг Фишер-z аргаар гаргасан. Блоклосон bootstrap ажиллуулаагүй тул хоёуланг нь бүдүүвч гэж үз.",
  coverage: "Түүврийн хамрах хүрээ (энэ цагт байгаа хаагдсан бар)", barsSince: "бар, эхэлсэн",
  corrUncertainty: "Корреляцийн тодорхойгүй байдал, XAUUSD ба XAGUSD", corrUncertaintyCap: "Корреляци, үр дүнтэй түүвэр ба ойролцоо 95% интервал",
  "q.timeframe": "Таймфрейм", "q.window": "Цонх", "q.pairs": "Хос", "q.corr": "Корр.", "q.lag1": "Lag-1 (алт / мөнгө)", "q.neff": "n_eff (ойролцоо)", "q.interval": "95% интервал (ойролцоо)",
  conflictsTitle: "Зөрчилтэй нотолгоо",
  conflictsMeta: (n, m) => `${n} дүрэм идэвхжсэн · ${m} эх сурвалжийн зөрүү`,
  conflictsNote: "Зөрчлийг жагсаадаг, хэзээ ч нэгтгэдэггүй: нийт дүгнэлт өгөөгүй, аль нэгийг нь энд шийдээгүй.",
  betweenTf: "Таймфреймүүд хооронд, энэ цагт",
  betweenBooks: "Номууд болон төслийн өөрийн судалгааны хооронд",
  recordedNote: (n) => `Энэ цагт байгаа модулиудад хамаарах бүртгэгдсэн зөрүүнүүд. Тайланд нийт ${n} бүртгэсэн.`,
  noRecorded: "Энэ цагт байгаа модулиудад хамаарах бүртгэгдсэн эх сурвалжийн зөрүү алга.",
  treatment: "Хандлага:",
  otherRecorded: (n) => `Бусад ${n} бүртгэгдсэн зөрүү (энэ цагт дутуу байгаа модулиудад хамаарна)`,
  missingTitle: "Дутуу мэдээлэл",
  missingMeta: (n, m) => `энэ цагт ${n} · бүх өгөгдөлд ${m}`,
  atTime: (t) => `${t} цагт`,
  noneMissing: "Энэ цагт дутуу гэж бүртгэсэн зүйл алга.",
  absentWhole: "Хөгжүүлэлтийн бүх өгөгдөлд байхгүй (тайлангийн түвшин)",
  missingLabel: "Дутуу:",
  registryTitle: "Эх сурвалжийн бүртгэл",
  registryNote: (w) => `${w}-нд бичсэн. Эх сурвалж нь энд хүлээн аваагүй хэсгийг дутуу эсвэл хязгаарласан гэж харуулдаг, тойрч уншдаггүй.`,
  "r.source": "Эх сурвалж", "r.status": "Төлөв", "r.reason": "Шалтгаан",
  priorTitle: "Өмнөх судалгааны нотолгоо", priorMeta: (w) => `тайлангийн түвшин · ${w}-нд бичсэн`,
  verdict: "Дүгнэлт:",
  docLine: (doc, files) => `Баримт: ${doc}. Үр дүнгийн файлууд (SHA-256): ${files}.`,
  censusTitle: "Өгөгдөлд энэ хэр олон тохиолддог вэ",
  censusMeta: (n, a, b) => `${n} ажлын өдөр, ${a}-аас ${b}`,
  censusNote: (rule) => `Зөвхөн тоо: ${rule}. Тайлангийн түвшин; дээрх агшны хэсэг биш.`,
  censusLine: (a, b, c) => `Дор хаяж нэг зөрчлийн дүрэм ${b} өдрийн ${a}-д идэвхжсэн; бүрэн бүтэн байдлын алдаа: ${c}.`,
  days: "өдөр",
  statusByDays: "Хэсгийн төлөв өдрөөр (модуль, таймфрейм бүр)", daysPerStatus: "Хэсгийн төлөв тус бүрийн өдөр", section: "Хэсэг",
  methodTitle: "Арга, конвенц, стандарт", reportLevel: "тайлангийн түвшин",
  methodNote: (lo, hi, win, sp) => `Томьёо бүр номоос гаралтай; ихэнх нь туршсан нотолгоогүй. Зөвхөн томьёо болгон ашигладаг, хэзээ ч дохио болгодоггүй. Дэглэмийн тогтмол: ADX ${lo}-аас доош бол сул, ${hi} ба түүнээс дээш бол хүчтэй; хэлбэлзлийн перцентил сүүлийн ${win} барыг ашиглана; ATR-ийн ${sp}-аас дээш спрэдийг тэмдэглэнэ.`,
  formulaSources: "Томьёоны эх сурвалж ба тус бүр юунд ашиглагддаг",
  evidenceLabel: "нотолгоо:", useLabel: "хэрэглээ:",
  standards: (n) => `Тоон стандартын шалгах жагсаалт (${n})`, state: "Төлөв:",
  quotesEnglish: "Тайлангаас иш татсан текст, хэмжүүрийн нэр, дутуу байгаа шалтгаан, анхааруулгыг тайланд бичсэнээр нь (англиар) харуулна.",
};

export const PANEL_TEXT: Record<Lang, Record<PanelKey, string | Fn>> = { en, mn };

export function pt(lang: Lang, key: PanelKey, ...args: (string | number)[]): string {
  const v = PANEL_TEXT[lang][key];
  return typeof v === "function" ? v(...args.map(String)) : v;
}

/**
 * The page's own row labels (built in lib/deep-research-view.ts, which stays
 * English because its text is pinned by tests). Measure formulas such as RSI(14)
 * are kept; descriptive words are translated. Unknown labels fall back to the
 * original text, never to a guess.
 */
const LABEL_MN: Record<string, string> = {
  "As-of time": "Тухайн цаг",
  "Development cut (nothing later is used)": "Хөгжүүлэлтийн хязгаар (түүнээс хойших зүйлийг ашиглаагүй)",
  "As-of time is at or before the cut": "Тухайн цаг хязгаараас өмнө эсвэл тэнцүү",
  "Every bar was closed by the as-of time": "Бар бүр тухайн цагаар хаагдсан",
  "Latest closed bar used (UTC)": "Ашигласан сүүлийн хаагдсан бар (UTC)",
  "Sentiment report public by the as-of time": "Мэдрэмжийн тайлан тухайн цагаар нийтэд ил байсан",
  "Sealed reserve read": "Битүүмжилсэн нөөцийг уншсан",
  "Revised data vintages used": "Засварласан өгөгдлийн хувилбар ашигласан",
  "Latest closed bar (UTC)": "Сүүлийн хаагдсан бар (UTC)",
  "EMA20 \u2212 EMA50, in ATR": "EMA20 \u2212 EMA50, ATR-аар",
  "Close \u2212 EMA50, in ATR": "Хаалт \u2212 EMA50, ATR-аар",
  "Stochastic %K(14)": "Стохастик %K(14)",
  "Bollinger bandwidth": "Боллинджерийн өргөн",
  "+DI(14) / \u2212DI(14)": "+DI(14) / \u2212DI(14)",
  "ATR(14), % of close": "ATR(14), хаалтын %",
  "Return over 1 / 5 / 20 bars, %": "1 / 5 / 20 барын өгөөж, %",
  "Swing highs / lows": "Эргэлтийн оргил / ёроол",
  "Holes in the last 50 bars": "Сүүлийн 50 бар дахь нүх",
  "ADX band": "ADX түвшин",
  "DI side": "DI тал",
  "Volatility percentile (bars in window)": "Хэлбэлзлийн перцентил (цонхны бар)",
  "Relative to the previous 20 bars": "Өмнөх 20 бартай харьцуулахад",
  "Session (UTC bar)": "Сесс (UTC бар)",
  "News regime": "Мэдээний дэглэм",
  "Clock uncertain by up to 1 h": "Цаг 1 цаг хүртэл тодорхойгүй",
  "Tick count of the bar": "Барын tick тоо",
  "Corr(|price change|, tick count), 100 bars (n)": "Корр(|үнийн өөрчлөлт|, tick тоо), 100 бар (n)",
  "Up-bar share of tick count (20 bars)": "Өсөх барын tick тооны хувь (20 бар)",
  "Signed tick sum (20 bars)": "Тэмдэгт tick нийлбэр (20 бар)",
  "Spread recorded": "Спрэд бүртгэгдсэн",
  "Spread recorded / above half ATR": "Спрэд бүртгэгдсэн / ATR-ийн хагасаас дээш",
  "Spread, in ATR": "Спрэд, ATR-аар",
  "Spread vs trailing median": "Спрэд ба өмнөх медиан",
  "Share of recorded spreads (window)": "Бүртгэгдсэн спрэдийн хувь (цонх)",
  "FRED terms cleared": "FRED-ийн нөхцөл зөвшөөрөгдсөн",
  "Series shown": "Харуулсан цуваа",
  "Report date": "Тайлангийн огноо",
  "Public from (UTC, conservative)": "Нийтэд ил болсон (UTC, болгоомжтой)",
  "Age at the as-of time, days": "Тухайн цаг дахь нас, өдөр",
  "Open interest, contracts": "Нээлттэй хүсэлт, гэрээ",
  "Managed money long / short / spreading": "Managed money урт / богино / spreading",
  "Long / short / net, share of open interest": "Урт / богино / цэвэр, нээлттэй хүсэлтийн хувь",
  "Verified reports available": "Баталгаажсан тайлан",
};

const VALUE_MN: Record<string, string> = {
  yes: "тийм", no: "үгүй", missing: "дутуу", "n/a": "байхгүй", unknown: "тодорхойгүй",
  "none (withheld)": "байхгүй (хязгаарласан)",
  "unknown (no historical calendar)": "тодорхойгүй (түүхэн календарь байхгүй)",
};

export function lbl(lang: Lang, text: string): string {
  return lang === "mn" ? (LABEL_MN[text] ?? text) : text;
}

/** Whole-value words (yes, no, missing, n/a) and the status flags; "a / b / c" lists are translated part by part. Everything else is shown as is. */
export function val(lang: Lang, text: string): string {
  if (lang !== "mn") return text;
  if (VALUE_MN[text]) return VALUE_MN[text];
  const stale = /^STALE: the latest verified report is (.+) days old at this time\.$/.exec(text);
  if (stale) return `ХУГАЦААТАЙ: сүүлийн баталгаажсан тайлан энэ цагт ${stale[1]} хоногийн настай.`;
  if (text === "No verified report is available at this time.") return "Энэ цагт баталгаажсан тайлан алга.";
  if (text === "No value was read: the FRED terms are not cleared.") return "Утгыг уншаагүй: FRED-ийн нөхцөл зөвшөөрөгдөөгүй.";
  if (text.includes(" / ")) return text.split(" / ").map((p) => VALUE_MN[p] ?? p).join(" / ");
  return text;
}
