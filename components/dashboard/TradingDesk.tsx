"use client";

/**
 * The owner's trading desk: kill switch, live positions and account
 * performance, as three tiles of the dashboard grid. Mounted only for a user
 * who may trade (see Dashboard), so nobody else makes these requests. The
 * Dashboard's one useLivePositions poller feeds the kill switch, the table and
 * the Active trades / Pending setups panels.
 */
import { BriefcaseBusiness } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { LivePositionsState } from "@/hooks/useLivePositions";
import { Panel } from "@/components/ui/Panel";
import { KillSwitch } from "./KillSwitch";
import { LivePositions } from "./LivePositions";
import { PerformanceMetrics } from "./PerformanceMetrics";
import { useDailyLoss } from "./RiskSettings";

export function TradingDesk({ positions, className }: { positions: LivePositionsState; className?: string }) {
  const { t } = useI18n();
  const dailyLimit = useDailyLoss();

  return (
    <>
      <Panel
        id="trading-desk"
        title={
          <span className="inline-flex items-center gap-2">
            <BriefcaseBusiness aria-hidden className="size-4 text-fg-3" />
            {t.desk.title}
          </span>
        }
        meta={<span className="text-2xs">{t.desk.ownerNote}</span>}
        bodyClassName=""
        className={className}
      >
        <KillSwitch state={positions} />
      </Panel>
      <LivePositions state={positions} dailyLimit={dailyLimit} className={className} />
      <PerformanceMetrics className={className} />
    </>
  );
}
