// Phase 01: the broker-server-clock -> UTC model used for HISTORICAL research bars. It was derived from the data
// (research/tools/audit_data.py: 869 of 872 weekly opens land on the exact 22:00/23:00 UTC they must), and these
// cases pin it, including the calendar change the data revealed (US DST dates through 2020-03, EU dates from 2020-10).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { serverOffsetHours, serverToUtc } from "../research/src/time.mts";

const at = (iso: string) => Date.parse(iso) / 1000;

describe("broker server clock -> UTC (research/src/time.mts)", () => {
  it("follows the US DST dates through 2019 (2nd Sunday of March .. 1st Sunday of November)", () => {
    assert.equal(serverOffsetHours(at("2019-03-09T12:00:00Z")), 2);
    assert.equal(serverOffsetHours(at("2019-03-11T12:00:00Z")), 3);
    assert.equal(serverOffsetHours(at("2019-11-02T12:00:00Z")), 3);
    assert.equal(serverOffsetHours(at("2019-11-04T12:00:00Z")), 2);
    // the two-to-three weeks where the US and the EU disagree: the server is on the US side
    assert.equal(serverOffsetHours(at("2018-03-19T12:00:00Z")), 3);
    // ...and in autumn: the EU went back on 2018-10-28 but the US only on 2018-11-04, and the server waited for the US
    assert.equal(serverOffsetHours(at("2018-10-29T12:00:00Z")), 3);
    assert.equal(serverOffsetHours(at("2018-11-05T12:00:00Z")), 2);
  });

  it("changed to the EU dates in 2020 (the data shows Monday 01:00 opens in spring 2020, 00:00 from autumn 2020)", () => {
    assert.equal(serverOffsetHours(at("2020-03-16T12:00:00Z")), 3); // still US rule
    assert.equal(serverOffsetHours(at("2020-10-26T12:00:00Z")), 2); // EU rule: the US is still on DST, the server is not
    assert.equal(serverOffsetHours(at("2021-03-15T12:00:00Z")), 2); // US on DST since 03-14, server not yet
    assert.equal(serverOffsetHours(at("2021-03-29T12:00:00Z")), 3);
    assert.equal(serverOffsetHours(at("2021-10-30T12:00:00Z")), 3);
    assert.equal(serverOffsetHours(at("2021-11-01T12:00:00Z")), 2);
    assert.equal(serverOffsetHours(at("2026-03-16T12:00:00Z")), 2);
    assert.equal(serverOffsetHours(at("2026-03-30T12:00:00Z")), 3);
    assert.equal(serverOffsetHours(at("2026-10-24T12:00:00Z")), 3);
    assert.equal(serverOffsetHours(at("2026-10-26T12:00:00Z")), 2);
  });

  it("agrees with the offset measured live on the terminal on 2026-12-04 (newest M1 bar stamped 12:22 when UTC was ~10:22)", () => {
    assert.equal(serverOffsetHours(at("2026-12-04T12:22:00Z")), 2);
    assert.equal(serverToUtc(at("2026-12-04T12:22:00Z")), at("2026-12-04T10:22:00Z"));
  });

  it("is exactly +2 in deep winter and +3 in deep summer for every year of the data", () => {
    for (let y = 2009; y <= 2026; y++) {
      assert.equal(serverOffsetHours(at(`${y}-01-15T12:00:00Z`)), 2, `${y} winter`);
      assert.equal(serverOffsetHours(at(`${y}-07-15T12:00:00Z`)), 3, `${y} summer`);
    }
  });

  it("is NOT a constant: a single 'current offset' stamps summer bars an hour wrong", () => {
    const winter = serverOffsetHours(at("2026-12-04T12:00:00Z"));
    const summerBar = at("2026-07-15T12:00:00Z");
    assert.equal(summerBar - winter * 3600 - serverToUtc(summerBar), 3600);
  });
});
