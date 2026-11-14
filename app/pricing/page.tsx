import type { Metadata } from "next";
import { PricingPage } from "@/components/pricing/PricingPage";

export const metadata: Metadata = {
  title: "Plans | Gold Desk",
  description:
    "Gold Desk Free and Premium: an automated XAU/USD technical market-structure and price-action analytics tool with a public, unedited setup track record. Not financial advice.",
};

export default function Page() {
  return <PricingPage />;
}
