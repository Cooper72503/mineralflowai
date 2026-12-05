import { describe, expect, it } from "vitest";
import { LAYER_SOURCES, filedMember, matchFiledName, memberRuleOf } from "../regional/sources";
import { classifyBoneSpringName } from "../regional/bone-spring-names";

const layer = (id: string) => LAYER_SOURCES.find(s => s.id === id)!;
const bs3 = layer("eia-delaware-thirdbonespring-structure"), bs2 = layer("eia-delaware-secondbonespring-structure"), bs1 = layer("eia-delaware-firstbonespring-structure");

describe("Bone Spring maps: which member a filed top names", () => {
  it("classes filed names as the registered investigation did", () => {
    expect(classifyBoneSpringName("3RD BONE SPRING SAND")).toMatchObject({ cycle: 3, cls: "sand" });
    expect(classifyBoneSpringName("3RD BONE SPRING LIME")).toMatchObject({ cycle: 3, cls: "carbonate" });
    expect(classifyBoneSpringName("THIRD BONE SPRING CARBONATE")).toMatchObject({ cycle: 3, cls: "carbonate" });
    expect(classifyBoneSpringName("BS2S")).toMatchObject({ cycle: 2, cls: "sand" });
    expect(classifyBoneSpringName("2ND BONE SPRING")).toMatchObject({ cycle: 2, cls: "unqualified" });
    expect(classifyBoneSpringName("2ND BONE SPRING SHALE")).toMatchObject({ cycle: 2, cls: "shale" });
    expect(classifyBoneSpringName("1ST BONE SPRING UPPER")).toMatchObject({ cycle: 1, cls: "other" });
    expect(classifyBoneSpringName("WOLFCAMP")).toMatchObject({ cycle: null, cls: null });
  });

  it("matches only a carbonate-named top as the mapped surface; sand, shale and bare cycle names are interpretive", () => {
    expect(matchFiledName("3RD BONE SPRING LIME", bs3)).toBe("exact");
    expect(matchFiledName("3RD BONE SPRING LS", bs3)).toBe("exact");
    expect(matchFiledName("3RD BONE SPRING SAND", bs3)).toBe("interpretive");
    expect(matchFiledName("THIRD BONE SPRING SANDSTONE - H2S", bs3)).toBe("interpretive");
    expect(matchFiledName("3RD BS SAND", bs3)).toBe("interpretive");
    expect(matchFiledName("3RD BONE SPRING", bs3)).toBe("interpretive");
    expect(matchFiledName("2ND BONE SPRING SHALE", bs2)).toBe("interpretive");
    expect(matchFiledName("1ST BONE SPRING SAND", bs1)).toBe("interpretive");
    expect(matchFiledName("1ST BONE SPRING LIME", bs1)).toBe("exact");
    // Another cycle, a base pick, another unit: not this map.
    expect(matchFiledName("2ND BONE SPRING LIME", bs3)).toBeNull();
    expect(matchFiledName("BASE 3RD BONE SPRING SAND", bs3)).toBeNull();
    expect(matchFiledName("WOLFCAMP A", bs3)).toBeNull();
  });

  it("keeps the registered 1–3 December name rule available for re-running those validations", () => {
    expect(matchFiledName("3RD BONE SPRING SAND", bs3, { ignoreMember: true })).toBe("exact");
    expect(matchFiledName("3RD BONE SPRING", bs3, { ignoreMember: true })).toBe("exact");
    expect(matchFiledName("3RD BONE SPRING LIME", bs3, { ignoreMember: true })).toBe("interpretive");
  });

  it("applies the member rule to the three cycle maps only, and reports the member", () => {
    for (const s of [bs1, bs2, bs3]) expect(memberRuleOf(s)?.mapped).toBe("carbonate");
    expect(memberRuleOf(layer("eia-delaware-bonespring_avalon-structure"))).toBeNull();
    expect(memberRuleOf(layer("eia-midland-wolfcamp-a-structure-2020"))).toBeNull();
    expect(memberRuleOf({})).toBeNull();
    expect(matchFiledName("3RD BONE SPRING SAND", { names: bs3.names })).toBe("exact"); // a layer given without its basin and formation keeps the name-list rule
    expect(filedMember("3RD BONE SPRING SAND", bs3)).toMatchObject({ cycle: 3, filedNameClass: "sand", mapped: false });
    expect(filedMember("3RD BONE SPRING LIME", { basin: bs3.basin, formation: bs3.formation })).toMatchObject({ filedNameClass: "carbonate", mapped: true });
    expect(memberRuleOf(bs3)!.basis).toMatch(/\+647 ft \(n 729\)/);
    // Other layers are unchanged.
    const wcA = layer("eia-midland-wolfcamp-a-structure-2020");
    expect(matchFiledName("WOLFCAMP A", wcA)).toBe("exact");
    expect(matchFiledName("Wolfcamp", wcA)).toBe("interpretive");
  });
});
