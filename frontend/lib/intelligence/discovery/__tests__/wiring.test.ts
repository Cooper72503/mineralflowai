import { describe, expect, it } from "vitest";
import { basinOf, discoveryWiring } from "../wiring";
import type { Stage0Candidate } from "../stage0";

const at = (lat: number, lng: number) => ({ location: { lat, lng } }) as unknown as Stage0Candidate;

describe("discovery wiring", () => {
  it("places a candidate in a Permian sub-basin only from the published boundaries, and says which", () => {
    expect(basinOf(at(31.997, -102.078), null)).toMatchObject({ basin: "midland", basis: expect.stringMatching(/^Location in the Midland Basin \(U\.S\. Energy Information Administration/) });
    expect(basinOf(at(31.42, -103.49), null)?.basin).toBe("delaware");
    expect(basinOf(at(32.32, -102.55), null)).toMatchObject({ basin: "permian_other", basis: expect.stringMatching(/Central Basin Platform/) });
    expect(basinOf(at(32.74, -100.4), null)).toMatchObject({ basin: "other", basis: expect.stringMatching(/outside the mapped Permian Basin/) });
    expect(basinOf({} as Stage0Candidate, null)).toBeNull();
  });

  it("wires cited development costs, the sub-basin and (where a bulk store is installed) the formation profile into stage 1", () => {
    const w = discoveryWiring();
    expect(w.cost!.tier.reentry_plugged).toBe("C2_reenter_plugged_wellbore");
    expect(w.cost!.range(w.cost!.match({ activity: "new_horizontal", basin: "midland", tvdFt: 8000 }))).toMatchObject({ lowUsd: 5.5e6, highUsd: 8.6e6 });
    expect(w.basinOf).toBe(basinOf);
    expect(w.profile === null || typeof w.profile === "function").toBe(true);
  });
});
