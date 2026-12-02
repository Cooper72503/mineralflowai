# Energy-Depot pricing requests (drafts, not sent)

Three requests for a price quote, to send through Energy-Depot's contact form (https://energy-depot.us/contacts/new) or
by email from your own account. Nothing has been sent, and no account has been created. Counts come from TRRC's monthly
Well Log Lists (catalog read 2 December 2026). Each request has a file-by-file manifest beside it, which can be attached
or sent on request.

Background for you, not for the letters:
- TRRC's Imaged Records page says Texas Public Information Act pricing applies to volume downloads through Energy-Depot.
- 1 TAC §70.3 allows staff time at $15/hour plus 20% overhead, programming at $28.50/hour, and $1 per CD or DVD.
- Texas Government Code §552.2615 requires an itemized estimate before charges over $40, and the requester has
  10 business days to accept it in writing.
- Energy-Depot publishes no prices of its own. Ask each time whether a quote is under PIA cost rules or a commercial
  Energy-Depot price, and what use the licence allows.

---

## 1. Original LAS files, statewide

**Subject:** Price quote request: TRRC original LAS well-log files, statewide

Hello,

MineralFlow AI would like a price quote for a volume download of the original digital (LAS) well-log files filed with
the Railroad Commission of Texas.

Scope:
- Every LAS file TRRC lists in its monthly Well Log Lists from April 2017 through October 2026. That is 26,985 files on
  24,588 wells, about 72 GB as listed. We can send a manifest with each file's TRRC file name, API number and log date.
- Any LAS files TRRC holds that were filed before April 2017 or are not on those lists, if such files exist.

Please let us know:
1. The price, itemized, and whether it is set under the Texas Public Information Act cost rules (1 TAC §70.3) or is an
   Energy-Depot commercial price. If PIA rules apply and charges will exceed $40, please send the itemized estimate
   (Tex. Gov't Code §552.2615).
2. The delivery method (bulk download, cloud transfer, drive), the file naming, and the index or metadata supplied with
   the files (API number, log date, log type, depth range).
3. Whether new LAS filings can be delivered monthly after the first delivery, and at what price.
4. The licence terms, in particular use of the data inside a commercial analytics product and of results derived
   from it.
5. The expected turnaround.

Thank you,
Cooper Bosher
MineralFlow AI

Attachment, if wanted: `statewide-las-manifest.csv` (26,985 rows).

---

## 2. Gaines County well logs

**Subject:** Price quote request: TRRC well logs for Gaines County (county code 165)

Hello,

MineralFlow AI would like a price quote for all well logs the Railroad Commission of Texas holds for Gaines County.

Scope:
- Image logs on TRRC's monthly Well Log Lists from July 2006 through October 2026: 2,635 files, about 15.6 GB as listed.
- LAS files on those lists: 61 files, about 0.3 GB.
- Together that is 2,696 files on 2,112 wells. A manifest of TRRC file names, API numbers and log dates is attached.
- Gaines County logs that TRRC holds but that are not on those lists, such as logs imaged or filmed before July 2006.
  Please quote these separately, with the number of logs and the format (image file, microfilm, paper).

Please let us know:
1. The price, itemized, and whether it is set under the Public Information Act cost rules or is an Energy-Depot price.
   If PIA rules apply and charges will exceed $40, please send the itemized estimate (Tex. Gov't Code §552.2615).
2. The delivery method, file naming and index supplied.
3. The licence terms for use inside a commercial analytics product.
4. The expected turnaround.

Thank you,
Cooper Bosher
MineralFlow AI

Attachment: `gaines-manifest.csv` (2,696 rows).

---

## 3. Statewide bulk acquisition of well logs

**Subject:** Price quote request: statewide volume download of TRRC well logs, with monthly updates

Hello,

MineralFlow AI would like a price quote for a statewide volume download of the well logs held by the Railroad
Commission of Texas, followed by regular updates.

Scope:
- Every well log on TRRC's monthly Well Log Lists from July 2006 through October 2026:
  - 233,534 image files (TIFF) on 190,110 wells, at least 1.6 TB as listed (the 2006–2007 lists give no sizes);
  - 26,985 LAS files, about 72 GB;
  - 6 PDF files.
- Logs TRRC holds from before July 2006 that are available as images. Please give the count and size, or an estimate.
- Monthly deliveries of new filings after the first delivery.

Please let us know:
1. The price of the first delivery, itemized by part (image logs, LAS, pre-2006 images), and the price of monthly
   updates. Please say whether these are Public Information Act charges or Energy-Depot prices. If PIA rules apply,
   please send the itemized estimate (Tex. Gov't Code §552.2615).
2. The delivery method suited to this volume (drive shipment, cloud transfer or bulk download), the file naming, and
   the index supplied with the files.
3. Whether the delivery can be split by format or region, with a price for each part, so we can start with LAS and
   the Permian Basin districts (7C, 8 and 8A).
4. The licence terms for use inside a commercial analytics product and for derived results.
5. The expected turnaround.

Thank you,
Cooper Bosher
MineralFlow AI

---

### Where the numbers come from

`trrc_well_logs` (MineralFlow's index of TRRC's Well Log Lists, refreshed daily by the worker), queried 2 December 2026:
- LAS: 26,985 files, 72,431 MB, lists 2017-04 to 2026-10.
- TIFF: 233,534 files, 1,611,510 MB, lists 2006-07 to 2026-10. The 2006–07 lists carry no file sizes.
- PDF: 6 files.
- Gaines County: 2,635 TIFF (15,626 MB) and 61 LAS (269 MB), on 2,112 distinct wells.
