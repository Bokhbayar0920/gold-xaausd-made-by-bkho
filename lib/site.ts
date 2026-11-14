/**
 * The site's public address, for canonical links, OpenGraph, robots.txt and the sitemap.
 * NEXT_PUBLIC_SITE_URL overrides it (e.g. a preview domain); it must be an https origin.
 */
const DEFAULT_SITE_URL = "https://xauusdanalyzer.online";

const fromEnv = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
export const SITE_URL = fromEnv && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(fromEnv) ? fromEnv : DEFAULT_SITE_URL;

export const SITE_NAME = "Gold Desk";
export const SITE_DESCRIPTION =
  "Automated XAU/USD technical market-structure and price-action analytics: setups, risk scenarios, technical evidence, macro drivers and a public, unedited track record. Not financial advice.";

/** A contact address for the legal pages, only if one is configured (never the admin's address by default). */
export const CONTACT_EMAIL = (() => {
  const v = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim();
  return v && /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(v) ? v : null;
})();
