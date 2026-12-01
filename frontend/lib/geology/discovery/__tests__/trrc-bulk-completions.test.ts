import { describe, expect, it } from "vitest";
import { parsePacketData } from "../trrc-bulk-completions";

// Synthetic packet in the layout of TRRC's Completion Information in Data Format (manual 2017-11-01); names are placeholders.
const packet = (w2: string) => [
  "256793{W-2,L-1,P-4 Data{L-1 Header(1)",
  "PACKET{256793{353332{10/18/2021{01/04/2022{712217{46141426{869433{27930{   3H {1{1{1{{{{{{{{{07/30/2021{{{{84750500{TEST LEASE{7C{461{SPRABERRY (TREND AREA){TEST SURVEY{{2{TOWN{{{31{-102{11{04/30/2021{1{116.66{1{0.0{2{{2{{{193{{{1{{07/19/2023{5.61{S{{{{0",
  w2,
  "W-2 Formation Data{256793{353332{408733{1{CLEARFORK{6903.0{6903.0{Y{{Y",
  "W-2 Formation Data{256793{353332{408733{2{SPRABERRY - HIGH PRESSURE{7667.0{7690.0{Y{{Y",
  "W-2 Formation Data{256793{353332{408733{3{WOLFCAMP{{{N{NOT ENCOUNTERED{N",
].join("\n");
const W2 = "W-2{256793{353332{408733{08/02/2021{24{1{{{18/64{834.0{323{1339.0{934{834.0{323{1984.0{934{37.24{N{2317.0{{{TEST OPERATOR{1{640.0{05/17/2021{07/29/2021{0.0{1935.0{2{4770.0{5{TEST LEASE{2838{1{Y{{17031{8809{{N{04/21/2021{{{N{Y";

describe("TRRC bulk completion packets", () => {
  it("reads the packet, its W-2 elevation, datum and depths, and every formation row", () => {
    const c = parsePacketData(packet(W2), "Approved")!;
    expect(c).toMatchObject({ api10: "4246141426", county: "461", district: "7C", spudOn: "2023-07-19", completedOn: "2021-07-30", wellboreProfile: "horizontal", purpose: "initial potential",
      form: "W-2", elevationFt: 2838, elevationDatum: "GL", mdFt: 17031, tvdFt: 8809, problems: [] });
    expect(c.formations).toEqual([
      { row: 1, name: "CLEARFORK", tvdFt: 6903, mdFt: 6903, encountered: true, remark: "", isolated: true },
      { row: 2, name: "SPRABERRY - HIGH PRESSURE", tvdFt: 7667, mdFt: 7690, encountered: true, remark: "", isolated: true },
      { row: 3, name: "WOLFCAMP", tvdFt: null, mdFt: null, encountered: false, remark: "NOT ENCOUNTERED", isolated: false },
    ]);
  });
  it("keeps the depths of a W-2 whose elevation was left blank, and reports a line it cannot place", () => {
    const blank = W2.replace("{2838{1{Y{", "{{{Y{");
    const c = parsePacketData(packet(blank), "Submitted")!;
    expect([c.elevationFt, c.elevationDatum, c.problems]).toEqual([null, null, []]);
    expect(c.tvdFt).not.toBeNull();
    const broken = parsePacketData(packet(W2.replace("{2838{1{Y{", "{{{{")), "Submitted")!;
    expect(broken.elevationFt).toBeNull();
    expect(broken.problems[0]).toMatch(/could not be located/);
  });
});
