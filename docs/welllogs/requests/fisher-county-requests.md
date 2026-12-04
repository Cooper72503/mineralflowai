# Fisher County record requests (drafts, not sent)

These are two requests for Cooper's approval. Nothing has been sent and no account has been created. They follow the
format of `energy-depot-pricing-requests.md`.

Counts come from the Fisher County coverage assessment (`docs/coverage/fisher-county-2026-12-03.md`), built with
`frontend/scripts/county-coverage.ts` (commit 8a658f4).

The manifests carry only:
- API numbers and dates;
- TRRC file names;
- TRRC field names;
- filed formation names.

They carry no lease, operator or survey names.

## Background (for you, not for the letters)

**Energy-Depot**
- Per TRRC's Imaged Records page, Public Information Act pricing applies to Energy-Depot volume downloads.
- 1 TAC §70.3 allows staff time at $15/hour plus 20% overhead, programming at $28.50/hour, and $1 per CD or DVD.
- Tex. Gov't Code §552.2615 requires an itemised estimate before charges over $40.
- Energy-Depot publishes no prices. See `energy-depot-pricing-requests.md`.

**TRRC Central Records**
- Information Services, Central Records Section: ims@rrc.texas.gov; phone 512-463-6880; fax 512-463-7200.
- Mail: P.O. Box 12967, Austin, TX 78711.
- In person: 1701 N. Congress, 10th floor, Room 10-100.
- Price list, read 4 December 2026:
  - copies $0.10 per page;
  - oversize copies $0.25 per foot self-service, $0.40 per foot staff-made;
  - microfiche and microfilm priced on request to ims@rrc.texas.gov;
  - personnel $15/hour plus 20% overhead;
  - research fee $5 per half hour (Tex. Nat. Res. Code §81.01009);
  - postage at cost.
- TRRC asks for API numbers in record requests.

**What TRRC holds** (its Oil and Gas Well Records page):
- Well logs imaged since July 2004.
- Logs from September 1985 on also held on paper (stored off-site) and on microfiche.
- Well records imaged from 1964. The Well Records Online page says 1981.
- Records before 1981 also on microformat.

**The PIA route.** Requests under the Public Information Act go to open.records@rrc.texas.gov.
- TRRC aims to respond in 10 business days.
- The requester must answer a cost estimate within 10 business days.
- For specialised programming, the estimate takes up to 20 days and the requester then has 30 days to accept.
- A governmental body need not fill continuing (periodic) requests, so monthly updates cannot be asked for this way.

**Where the 1985–2004 logs are.** BEG's Geophysical Log Facility holds TRRC's log collection from 1985 on and sells TIFF
scans at $10 per log. That route is in `beg-permission-request.md`, section 4. Compare its price with TRRC's before
ordering either.

---

## 1. Energy-Depot: Fisher County well logs

**Subject:** Price quote request: TRRC well logs for Fisher County (county code 151)

Hello,

MineralFlow AI would like a price quote for the well logs the Railroad Commission of Texas holds for Fisher County.

Scope, quoted separately if possible:
1. The LAS files on TRRC's monthly Well Log Lists: 12 files on 11 wells, about 87 MB as listed (lists from February 2020
   to December 2025).
2. The image logs on those lists: 736 TIFF files, about 3.85 GB as listed (18 files have no listed size), from the
   August 2006 to October 2026 lists.
3. Fisher County logs TRRC imaged from July 2004 that are not on the monthly lists, if any. Please give the count.

Together, items 1 and 2 are 748 files on 554 wells. A manifest with each file's TRRC file name, API number, log date,
format and listed depth interval is attached.

Please let us know:
1. The price, itemised by item above, and whether it is set under the Public Information Act cost rules or is an
   Energy-Depot price. If PIA rules apply and charges will exceed $40, please send the itemised estimate (Tex. Gov't
   Code §552.2615).
2. The delivery method, file naming and index supplied.
3. The licence terms for use inside a commercial analytics product and for derived results.
4. The expected turnaround.

Thank you,
Cooper Bosher
MineralFlow AI

Attachment: `fisher-manifest.csv` (748 rows).

---

## 2. TRRC Central Records: Fisher County logs before the monthly lists, and completion records

**To:** ims@rrc.texas.gov
**Subject:** Records request and cost estimate: well logs and completion reports, Fisher County (county code 151), by API number

Hello,

MineralFlow AI requests a cost estimate for copies of the following Railroad Commission records for wells in Fisher
County. The attached file lists every Fisher County wellbore by API number with its completion date, as recorded in
the Commission's Full Wellbore data. Its `log_era` column groups the wells as used below.

1. **Well logs, 1985 to June 2004.** 412 wellbores were completed between 1985 and June 2004 and have no log on the
   Commission's monthly Well Log Lists (`log_era` = `1985_2004_paper_or_glf`). Please tell us:
   - how many logs the Commission holds for them, on paper or microfiche;
   - the cost of copies or scans, preferably as image files.
2. **Imaged logs, July 2004 to June 2006.** For the 6 wellbores completed in this window with no listed log
   (`2004_2006_imaged_not_listed`), please confirm whether imaged logs exist, and give the cost of copies.
3. **Wells completed since July 2006 with no listed log.** There are 112 such wellbores (`2006_on_not_listed`).
   Please tell us:
   - whether logs were filed for them;
   - if so, whether they are imaged or will appear on the monthly lists.
4. **Wells completed before 1985.** For the 1,671 wellbores completed before 1985 (`before_1985`), please tell us
   whether the Commission holds any well logs, in any format.
5. **Completion reports.** For the 966 wellbores with a filed formation top and no completion filing since August 2020,
   please give the cost of copies of the oil or gas completion reports (Form W-2 or G-1) with their attachments.
   These are the rows with a non-empty `filed_tops_canonical` or `filed_tops_other_units` and
   `completion_packets_2020_on` = 0. Please give the page count, or an estimate, before any work begins.

We would like the estimate first. Please itemise it by item above, so that we can narrow the request. If charges will
exceed $40, please send the itemised statement before starting.

Thank you,
Cooper Bosher
MineralFlow AI

Attachment: `fisher-wells-manifest.csv` (4,186 rows).

Columns of the attachment:

| Column | Meaning |
| --- | --- |
| `api10` | API number, 10 digits with the 42 state code |
| `county_code` | County code |
| `completion_date` | Completion date as recorded |
| `plugged` | y or n |
| `total_depth_ft` | Total depth |
| `filed_tops_canonical` | Filed formation tops, by standard name |
| `filed_tops_other_units` | Other filed units, where 10 or more Fisher wells file that name |
| `completion_packets_2020_on` | Number of completion filings since August 2020 |
| `logs_on_trrc_lists` | Logs on the monthly Well Log Lists |
| `las_on_trrc_lists` | LAS files on those lists |
| `log_era` | The grouping used above |

---

### Where the numbers come from

- **`fisher-manifest.csv`.** Every Fisher record in MineralFlow's catalogue of TRRC's monthly Well Log Lists, built
  2 December 2026. It matches the Supabase `trrc_well_logs` table queried 3 December 2026.
  - 736 TIFF files, 3,848 MB as listed, 18 without a size.
  - 12 LAS files, 87.1 MB.
  - Lists from 2006-08 to 2026-10.
- **`fisher-wells-manifest.csv`.** Every Fisher wellbore in TRRC's Full Wellbore file (as of 2026-11-24) and in the
  daily completion data (2020-08-31 to 2026-11-29).
  - `log_era` is assigned from the completion date, as defined in `county-coverage.ts`.
  - `filed_tops_other_units` lists only names the nomenclature does not recognise that are filed in 10 or more Fisher
    wells, because a name filed once can be free text.
  - Totals by `log_era`: listed 553; 2006 on, not listed 112; 2004–2006 imaged, not listed 6; 1985–2004 412;
    before 1985 1,671; date unknown 1,432.
