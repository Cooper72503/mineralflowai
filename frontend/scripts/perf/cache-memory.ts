/**
 * Heap held by the formation-profile caches and the bulk store's county files after profiling some subjects, measured
 * after forced GCs: everything, then with the profile caches emptied, then with the county files let go too.
 *   node --expose-gc --import tsx scripts/perf/cache-memory.ts <store dir> <lat> <lng> [subjects=10] [radius mi=0.5]
 */
import { bulkSources } from "../../lib/geology/bulk/store";
import { clearProfileCaches, profileCacheStats, profileSubject } from "../../lib/intelligence/formation/profile";

const [dir, lat, lng, n = "10", r = "0.5"] = process.argv.slice(2);
const gc = () => { for (let i = 0; i < 3; i++) (globalThis as { gc?: () => void }).gc?.(); return Math.round(process.memoryUsage().heapUsed / 2 ** 20); };
async function main() {
  const base = gc();
  let store = bulkSources(dir);
  for (let i = 0; i < Number(n); i++) await profileSubject(store, { kind: "location", lat: Number(lat) + (i % 4) * 0.01, lng: Number(lng) + Math.floor(i / 4) * 0.01, radiusMiles: Number(r) });
  const all = gc(), stats = profileCacheStats(store);
  clearProfileCaches(store);
  const noCaches = gc(), loaded = store.loaded();
  store = null as never;
  const none = gc();
  console.log(JSON.stringify({ subjects: Number(n), heapMB: { start: base, withCachesAndCounties: all, countiesOnly: noCaches, afterRelease: none }, cachesMB: all - noCaches, countiesMB: noCaches - none, loaded, stats }));
}
main();
