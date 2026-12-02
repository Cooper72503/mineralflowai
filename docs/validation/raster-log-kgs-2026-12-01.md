# Scanned-log digitization vs. matching digital logs (Kansas Geological Survey, 2026-12-01)

Public KGS wells that have both a scanned log image (TIFF) and a LAS file for the same run. The extractor digitizes one
curve from the scan; the result is compared sample by sample with the LAS curve over the overlapping depths (0.5 ft step).
Header OCR is used only to read depth numbers and scale labels, never as an interpretation.

| KGS well | Curve | Depth calibration | Scale | Correlation | Error |
|---|---|---|---|---|---|
| 1022043843 | GR, track 1 | OCR depth numbers, 24 ties, residual 0.13 ft | supplied 0–100 API (not read from the scan) | 0.981 | MAE 1.28 API (3.1% of the P5–P95 range) |
| 1022043843 | Neutron, tracks 2–3 | same | supplied 0–100 (wrong for this log) | 0.987 | shape right; gain 4.0 against LAS, MAE 3.3 after linear rescale |
| 1025773488 | GR, track 1 | 19 ties, residual 0.15 ft | supplied 0–100 API | 0.579 | MAE 31 API (37%); 14.5% after rescale |
| 1026657746 | DT, tracks 2–3 | 16 ties, residual 0.14 ft | read "15000 to 0" at OCR confidence 59 (refused, <80) | 0.34 | scale wrong |
| 1018923954 | DT | 33 ties, residual 0.27 ft | not readable | — | 78.5% of rows traced (<85% required) |

**Conclusion.** Depth calibration is reliable (residuals 0.13–0.27 ft on every scan). Curve tracing reproduces the shape of a
clean single curve well (r 0.98–0.99), but one gamma-ray scan in two failed (r 0.58: competing curves in the track), and the
scale could not be read from the scan in any case without help. That is not good enough to interpret rock properties, so
`RASTER_VALIDATION.passed` stays empty: every digitized curve is returned with `usable: false`, and the petrophysics tools do not
accept it. It remains useful as a picture of the log (shape, depths of character changes) with that limitation stated.

What would change it: scale read from the header with confidence, separation of crossing curves in a track, and a larger
validation set (at least 20 scan/LAS pairs per curve family with r ≥ 0.9 and MAE ≤ 10% of range).
