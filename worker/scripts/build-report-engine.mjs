// Build once from the existing frontend engines. Deploy the resulting artifact
// with worker/dist; the droplet never needs a separate implementation of GOLD.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../../frontend/package.json',import.meta.url));
const {build}=require('esbuild');
await build({entryPoints:[fileURLToPath(new URL('../../frontend/lib/mineral-finder/run.ts',import.meta.url))],outfile:fileURLToPath(new URL('../dist/mineral-finder-engine.mjs',import.meta.url)),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'info',
 banner:{js:"import {createRequire as __cr} from 'node:module'; const require=__cr(import.meta.url);"}});
await build({entryPoints:[fileURLToPath(new URL('../../frontend/lib/trrc/portfolio/package-engine.ts',import.meta.url))],outfile:fileURLToPath(new URL('../dist/report-engine.mjs',import.meta.url)),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'info'});
// Title processing after retrieval (OCR, extraction, chain analysis). The
// document readers load native and WASM assets at runtime, so they stay
// external and are installed as worker runtime dependencies.
await build({entryPoints:[fileURLToPath(new URL('../../frontend/lib/trrc/title/process-job.ts',import.meta.url))],outfile:fileURLToPath(new URL('../dist/title-engine.mjs',import.meta.url)),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'info',
 external:['tesseract.js','pdfjs-dist','pdfjs-dist/*','pdf-parse','pdf-parse/*','@napi-rs/canvas'],
 banner:{js:"import {createRequire as __cr} from 'node:module'; const require=__cr(import.meta.url);"}});
// TRRC well-log catalog refresh (new monthly Well Log Lists), run daily by the worker.
await build({entryPoints:[fileURLToPath(new URL('../../frontend/lib/geology/welllogs/refresh.ts',import.meta.url))],outfile:fileURLToPath(new URL('../dist/welllog-engine.mjs',import.meta.url)),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'info',
 banner:{js:"import {createRequire as __cr} from 'node:module'; const require=__cr(import.meta.url);"}});
// The MineralFlow Brain (deep geological investigations). PDF and OCR readers stay external (worker runtime
// dependencies); the archived USGS log index ships beside the bundle.
await build({entryPoints:[fileURLToPath(new URL('../../frontend/lib/brain/job.ts',import.meta.url))],outfile:fileURLToPath(new URL('../dist/brain-engine.mjs',import.meta.url)),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'info',
 external:['tesseract.js','pdfjs-dist','pdfjs-dist/*','@napi-rs/canvas'],
 banner:{js:"import {createRequire as __cr} from 'node:module'; const require=__cr(import.meta.url);"}});
// Discovery campaigns (stages 0–3 of a campaign step); reads the TRRC bulk store at MINERALFLOW_BULK_DIR.
await build({entryPoints:[fileURLToPath(new URL('../../frontend/lib/intelligence/discovery/job.ts',import.meta.url))],outfile:fileURLToPath(new URL('../dist/discovery-engine.mjs',import.meta.url)),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'info',
 external:['@supabase/supabase-js'],
 banner:{js:"import {createRequire as __cr} from 'node:module'; const require=__cr(import.meta.url);"}});
// Its screening child process (stages 0 and 1 at lower priority, lib/intelligence/discovery/screen-process.ts), forked
// from beside discovery-engine.mjs.
await build({entryPoints:[fileURLToPath(new URL('../../frontend/lib/intelligence/discovery/screen-child.ts',import.meta.url))],outfile:fileURLToPath(new URL('../dist/discovery-screen-child.mjs',import.meta.url)),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'info',
 banner:{js:"import {createRequire as __cr} from 'node:module'; const require=__cr(import.meta.url);"}});
{const {mkdirSync,copyFileSync}=await import('node:fs');mkdirSync(fileURLToPath(new URL('../dist/data/',import.meta.url)),{recursive:true});
 copyFileSync(fileURLToPath(new URL('../../frontend/lib/geology/discovery/data/usgs-log-index.csv.gz',import.meta.url)),fileURLToPath(new URL('../dist/data/usgs-log-index.csv.gz',import.meta.url)));
 // Formation-top surface uncertainty (cross-validated, lib/intelligence/formation/surface.ts).
 copyFileSync(fileURLToPath(new URL('../../frontend/lib/intelligence/formation/data/surface-uncertainty.json',import.meta.url)),fileURLToPath(new URL('../dist/data/surface-uncertainty.json',import.meta.url)));
 // Regional geology layers (published structure and isopach maps) and, when present, their validation summary.
 copyFileSync(fileURLToPath(new URL('../../frontend/lib/geology/regional/data/regional-layers.json.gz',import.meta.url)),fileURLToPath(new URL('../dist/data/regional-layers.json.gz',import.meta.url)));
 const v=fileURLToPath(new URL('../../frontend/lib/geology/regional/data/regional-validation.json',import.meta.url));
 if((await import('node:fs')).existsSync(v)) copyFileSync(v,fileURLToPath(new URL('../dist/data/regional-validation.json',import.meta.url)));
 // Measured error of those layers by county and, for the Bone Spring, by the member a filed top names (lib/geology/regional/measured-error.ts).
 copyFileSync(fileURLToPath(new URL('../../frontend/lib/geology/regional/data/measured-error.json',import.meta.url)),fileURLToPath(new URL('../dist/data/measured-error.json',import.meta.url)));}
