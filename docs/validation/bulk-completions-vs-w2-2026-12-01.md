# TRRC bulk completion packets vs. the live W-2 PDFs (2026-12-01)

**Question.** Does the bulk daily completion file (TRRC "Completion Information in Data Format", mirrored in the bulk
store) give the same values as the operator's W-2 as TRRC's online viewer renders it?

**Sample.** The 123 validation wells whose W-2 PDFs were retrieved and parsed on 2026-11-30 (regional validation). 79 parsed
filings; 37 fall inside the bulk file's window (approvals and submissions since 2020-08-31) and were matched one to one.
The viewer's `packetSummaryId` is the bulk file's **tracking number** (not its packet id); the Brain now cites the tracking
number so its evidence links to the same PDF. The other 42 filings predate the bulk window (their history is in Full Wellbore).

| Field | Agree / compared |
|---|---|
| Elevation (ft) and its datum | 35/35, 35/35 |
| Total depth TVD | 35/37 |
| Total depth MD | 30/30 |
| Plug-back TVD | 10/11 |
| Field number | 37/37 |
| RRC lease number | 35/36 |
| Lease acres (to 0.01 acre) | 37/37 |
| Completion date | 37/37 |
| Formation tops with a depth (name, TVD) | 35/36 |
| Perforations, where both sources read them | 5/5 |
| Potential test oil, gas, water (24-h rates) | 17/17 each |
| Oil gravity (to 0.05 °API) | 17/17 |

**Every disagreement has an identified cause; none is a parsing error:**
- TVD 10,828 vs 10,755 ft and 8,567 vs 8,568 ft, plug-back 8,417 vs 8,418 ft: both are packets still *Submitted*; the operator
  revised them after the daily file was published, and the PDF shows the revision.
- Lease 21325 vs 21311 (42-461-41604, 2021 filing): the viewer prints the lease's current number; the bulk record keeps the
  number as approved in 2021 (the well's 2022 filing carries 21325 in both).
- Formation tops 4,480.1 vs 4,480.09 ft: the PDF rounds to 0.1 ft.

**Where bulk is richer than the PDF parser:** perforated intervals on 19 filings (horizontal wells' production intervals the PDF
parser does not read), the potential-test date on 17, and the formations the operator marked *not encountered* on 31.

Reproduce: `python3 -I w2-vs-bulk.py <validation/wells> <bulk-store>` (lead scratchpad, `smoke/w2-vs-bulk.py`).
