/**
 * /open-mt5: the "📱 MT5 апп нээх" button under Telegram setup alerts lands here.
 * Telegram only opens http(s) links, so this page hands over to the MetaTrader 5 app.
 */
import type { Metadata } from "next";
import { OpenMt5 } from "./OpenMt5";

export const metadata: Metadata = {
  title: "Open MetaTrader 5 | Gold Desk",
  robots: { index: false, follow: false },
};

export default function OpenMt5Page() {
  return <OpenMt5 />;
}
