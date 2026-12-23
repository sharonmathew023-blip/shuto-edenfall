import { build } from 'esbuild';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const outdir = path.join(root, '.build');
await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const result = await build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: ['es2022'],
  minify: true,
  legalComments: 'none',
  write: false,
  logLevel: 'info',
  loader: { '.glsl': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const tpl = await readFile(path.join(root, 'src/index.template.html'), 'utf8');
if (!tpl.includes('/*__APP__*/')) throw new Error('template placeholder missing');
const html = tpl.replace('/*__APP__*/', () => js);
await mkdir(path.join(root, 'dist'), { recursive: true });
await writeFile(path.join(root, 'index.html'), html);
await writeFile(path.join(root, 'dist', 'shuto-edenfall.html'), html);
console.log(`index.html written: ${(html.length / 1024).toFixed(0)} KB (bundle ${(js.length / 1024).toFixed(0)} KB)`);

// ZIP containing the playable HTML (+ the readme). Built with Python's zipfile so no extra packages are needed.
const readme = `SHUTO EDENFALL — Cities in Motion
=================================

Open index.html (or dist/shuto-edenfall.html) in a current desktop Chrome or Edge.
No install, server, network connection, CDN or API key is needed. Everything
(Three.js, addons, MP4 muxer, world, cars, audio and UI) is bundled in the file.

WHAT IS IN IT
- 26.0 s directed film with 8 shots and a live cover frame at 17.707 s.
- Two cities: San Francisco (golden hour to nightfall) and Tokyo (midnight to first light).
- Four selectable cars with independent paint, handling and body styles.
- Auto day/night cycle in both the film and free drive (or force Day / Night).
- Free drive with WASD/arrows, Space handbrake, R restart and C camera
  (Chase, Side, Front, Hood). In San Francisco the launch gap is a real jump.
- 4K60 export: the film is rendered frame by frame at 3840x2160 and encoded to
  MP4 with WebCodecs (H.264 where available, otherwise VP9/AV1 in MP4).
  Keep the tab in the foreground during export. Hardware-accelerated browsers
  are strongly recommended.

CONTROLS
Cover:      Enter = play film, selectors for city / car / time.
Film:       Space = play/pause, Left/Right = step, Home = start, M = sound, Esc = cover.
Drive:      W/S or Up/Down = throttle/brake, A/D or Left/Right = steer,
            Space = handbrake, C = camera, T = time mode, R = restart, M = sound.
Export:     Export 4K60 button (film bar or cover) -> Start 4K60 Export.

NOTES
- The supplied Models/Hypercar.glb, CableCar.glb, Skywalk.glb and ShotPath.csv
  were not present in the repository, so the car, cable car, skywalk, city and
  path timing are generated in code with the dimensions and shot timing from the
  brief. No external images, fonts, models or audio are loaded.
- WebCodecs 4K60 export needs a current desktop Chrome or Edge. The page reports
  a clear message if WebCodecs or the required encoder is unavailable.
`;
await writeFile(path.join(root, 'README.md'), readme);
try {
  await rm(path.join(root, 'shuto-edenfall-offline.zip'), { force: true });
  execFileSync('python3', ['-c', `import zipfile; z=zipfile.ZipFile('shuto-edenfall-offline.zip','w',zipfile.ZIP_DEFLATED,compresslevel=9); z.write('dist/shuto-edenfall.html','index.html'); z.write('README.md','README.md'); z.close()`], { cwd: root });
  console.log('shuto-edenfall-offline.zip written');
} catch (e) { console.error('zip failed', e.message); }
