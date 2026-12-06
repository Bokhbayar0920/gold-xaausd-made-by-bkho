/** Reviewed, fixed display copy of the Phase 08.10 report; no dataset or replay code is loaded by the app. */
export const historicalCase = {
  asOf: "2019-12-31T19:00:00Z",
  report: "Phase 08.10 unified December 2019 case study",
  technical: {
    window: "Last 500 completed H1 candles through 2019-12-31 19:00 UTC",
    source: "MetaQuotes demo bid H1 feed, extracted in 2026",
    values: [
      { label: "Log-return standard deviation", value: "0.00110985" },
      { label: "Mean range / close", value: "0.00146920" },
      { label: "Lag-1 return autocorrelation", value: "−0.04849" },
      { label: "Gaps, including scheduled closures", value: "22" },
    ],
  },
  observations: [
    { group: "Fundamental", label: "CPI-U all-items (CPIAUCSL)", value: "257.936", units: "seasonally adjusted index; 1982–84=100", observed: "November 2019 (represented by 2019-11-01)", published: "2019-12-11", available: "2019-12-12T12:00:00Z", source: "BLS release; ALFRED initial-release vintage", url: "https://www.bls.gov/news.release/archives/cpi_12112019.htm", note: "Index level, not an inflation rate or surprise." },
    { group: "Fundamental", label: "Total nonfarm employment (PAYEMS)", value: "152,252", units: "thousand persons; seasonally adjusted", observed: "November 2019 (represented by 2019-11-01)", published: "2019-12-06", available: "2019-12-07T12:00:00Z", source: "BLS release; ALFRED initial-release vintage", url: "https://www.bls.gov/news.release/archives/empsit_12062019.htm", note: "Employment level, not the monthly change or surprise." },
    { group: "Fundamental", label: "Federal funds target range", value: "1.50–1.75% maintained", units: "percent", observed: "2019-12-11 policy decision", published: "2019-12-11 at 19:00 UTC", available: "2019-12-11T19:00:00Z", source: "Federal Reserve FOMC statement", url: "https://www.federalreserve.gov/monetarypolicy/files/monetary20191211a1.pdf", note: "One verified statement; this is not a complete policy history." },
    { group: "Rates and USD", label: "10-year inflation-indexed Treasury yield (DFII10)", value: "0.15", units: "percent", observed: "2019-12-27", published: "2019-12-30", available: "2019-12-31T12:00:00Z", source: "ALFRED initial release; Board of Governors H.15", url: "https://alfred.stlouisfed.org/series/downloaddata?seid=DFII10", note: "Daily yield observation; exact original release time and timezone unknown." },
    { group: "Rates and USD", label: "Broad US dollar index (DTWEXBGS)", value: "115.2705", units: "index, January 2006=100", observed: "2019-12-27", published: "2019-12-30", available: "2019-12-31T12:00:00Z", source: "ALFRED initial release; Board of Governors H.10", url: "https://alfred.stlouisfed.org/series/downloaddata?seid=DTWEXBGS", note: "Trade-weighted broad index, not ICE DXY; 2019 methodology/rebase boundary." },
    { group: "CFTC futures", label: "COMEX gold open interest", value: "748,737", units: "100-troy-ounce futures contracts", observed: "2019-12-24 report date", published: "CFTC page updated 2019-12-30", available: "2019-12-31T12:00:00Z", source: "CFTC Disaggregated Futures Only, CMX gold", url: "https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf123019.htm", note: "Page update date is not a proven first publication instant." },
    { group: "CFTC futures", label: "Managed-money long", value: "245,366", units: "100-troy-ounce futures contracts", observed: "2019-12-24 report date", published: "CFTC page updated 2019-12-30", available: "2019-12-31T12:00:00Z", source: "CFTC Disaggregated Futures Only, CMX gold", url: "https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf123019.htm", note: "Futures positioning is not OTC XAUUSD sentiment." },
    { group: "CFTC futures", label: "Managed-money short", value: "26,520", units: "100-troy-ounce futures contracts", observed: "2019-12-24 report date", published: "CFTC page updated 2019-12-30", available: "2019-12-31T12:00:00Z", source: "CFTC Disaggregated Futures Only, CMX gold", url: "https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf123019.htm", note: "Futures positioning is not OTC XAUUSD sentiment." },
    { group: "CFTC futures", label: "Managed-money spreading", value: "83,946", units: "100-troy-ounce futures contracts", observed: "2019-12-24 report date", published: "CFTC page updated 2019-12-30", available: "2019-12-31T12:00:00Z", source: "CFTC Disaggregated Futures Only, CMX gold", url: "https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf123019.htm", note: "Futures positioning is not OTC XAUUSD sentiment." },
  ],
  missing: [
    "Historical consensus expectations and release surprise values",
    "Complete Federal Reserve policy decision sequence",
    "Verified OTC XAUUSD positioning or sentiment",
    "CFTC 2019 gold reports outside the five verified December releases",
    "Contemporaneous 2019 bid/ask quote vintage and intraday causal response",
  ],
  withheld: [
    { label: "2019-12-30 DFII10 observation", available: "2020-01-01T12:00:00Z" },
  ],
} as const;
