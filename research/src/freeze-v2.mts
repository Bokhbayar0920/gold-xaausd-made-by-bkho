// Freezes protocol v2 BEFORE any outcome is computed: its hash, the hashes of the untouched v1 protocol and execution code,
// and the hashes of the Phase 02 artifacts it builds on. Write-once: re-running on the same inputs changes nothing; on
// different inputs it refuses (a protocol can never be silently replaced).
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/freeze-v2.mts
import { existsSync, readFileSync } from "node:fs";
import { REPORTS, canonical, normText, sha256, writeReport } from "./meta.mts";
import { PROTOCOL } from "./protocol.mts";
import { PROTOCOL_V2 } from "./protocol2.mts";

const src = (f: string) => sha256(normText(readFileSync(new URL(f, import.meta.url), "utf8")));
const rep = (f: string) => sha256(readFileSync(new URL(f, REPORTS)));

const body = {
  protocolVersion: PROTOCOL_V2.version,
  supersedes: PROTOCOL_V2.supersedes,
  protocolHash: sha256(canonical(PROTOCOL_V2)),
  protocolV1Hash: sha256(canonical(PROTOCOL)),
  protocol: PROTOCOL_V2,
  v1SourceSha256: { "protocol.mts": src("protocol.mts"), "execution.mts": src("execution.mts"), "seal.mts": src("seal.mts"), "ledger.mts": src("ledger.mts") },
  v2SourceSha256: { "protocol2.mts": src("protocol2.mts"), "execution2.mts": src("execution2.mts") },
  phase02ArtifactSha256: Object.fromEntries(["baseline.json", "oos-seal.json", "ledger-index.json", "timezone-validation.json"].map((f) => [f, rep(f)])),
  outcomesComputedBeforeFreeze: false,
};

const prior = new URL("protocol-v2.json", REPORTS);
if (existsSync(prior)) {
  const old = JSON.parse(readFileSync(prior, "utf8"));
  const same = old.protocolHash === body.protocolHash && canonical(old.v1SourceSha256) === canonical(body.v1SourceSha256) && canonical(old.phase02ArtifactSha256) === canonical(body.phase02ArtifactSha256) && canonical(old.v2SourceSha256) === canonical(body.v2SourceSha256);
  if (!same) throw new Error("protocol-v2.json exists and differs from the current protocol, sources or Phase 02 artifacts: refusing to replace the frozen protocol");
  console.log("protocol-v2.json unchanged");
} else {
  writeReport("protocol-v2.json", body);
  console.log("protocol-v2.json written");
}
