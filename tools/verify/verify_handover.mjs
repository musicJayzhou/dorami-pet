#!/usr/bin/env node
// Handover keyframe & structural-invariant regression suite (one-command standalone).
// Usage:
//   node tools/verify/verify_handover.mjs                  # verify against research/handover-baseline/
//   node tools/verify/verify_handover.mjs --update-baseline # capture & freeze baselines
//   node tools/verify/verify_handover.mjs --dump-dir <dir>  # also save rendered frames & contact sheets
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveRoots() {
  // Support running from D:\Workspace\Pet OR D:\Workspace\Pet\clack-clack-rewrite
  const candidates = [
    process.cwd(),
    path.resolve(__dirname, '..', '..'),
    path.resolve(__dirname, '..', '..', '..'),
  ];
  for (const base of candidates) {
    const rewriteDir = path.join(base, 'clack-clack-rewrite');
    if (fs.existsSync(path.join(rewriteDir, 'dist', 'index.html'))) {
      return {
        workspaceRoot: base,
        repoDir: rewriteDir,
        distDir: path.join(rewriteDir, 'dist'),
        baselineDir: path.join(base, 'research', 'handover-baseline'),
      };
    }
    if (fs.existsSync(path.join(base, 'dist', 'index.html')) && fs.existsSync(path.join(base, 'characters'))) {
      const parent = path.dirname(base);
      const workspaceRoot = fs.existsSync(path.join(parent, 'research')) ? parent : base;
      return {
        workspaceRoot,
        repoDir: base,
        distDir: path.join(base, 'dist'),
        baselineDir: path.join(workspaceRoot, 'research', 'handover-baseline'),
      };
    }
  }
  throw new Error('Could not locate clack-clack-rewrite/dist/index.html. Run `npm run build` first.');
}

const ROOTS = resolveRoots();
const args = process.argv.slice(2);
const UPDATE_BASELINE = args.includes('--update-baseline');
const dumpIdx = args.indexOf('--dump-dir');
const DUMP_DIR = dumpIdx >= 0 ? path.resolve(args[dumpIdx + 1]) : null;
const SKIP_BASELINE = args.includes('--no-baseline');

// Thresholds
const BASELINE_MIN_IOU = 0.98;
const BASELINE_MAX_BBOX_DELTA = 3;
const TORSO_MIN_COVERAGE = 0.98;
const MAX_HEAD_JUMP_PX = 18;
const SEAM_MIN_IOU = 0.92;
const SEAM_MAX_BBOX_DELTA = 6;
const SHORT_TAIL_MAX_EXTENT_PX = 35;
const ALPHA_T = 8;

// Canonical keyframe baselines (entry / approach / duel / departure / settle + canine & turn coverage)
const KEYFRAMES = [
  { name: '01-entry', from: 'huangzongzi', to: 'black', tMs: 400, role: 'entry' },
  { name: '02-approach', from: 'huangzongzi', to: 'black', tMs: 1300, role: 'approach' },
  { name: '03-duel', from: 'huangzongzi', to: 'black', tMs: 3500, role: 'duel' },
  { name: '04-turn', from: 'huangzongzi', to: 'black', tMs: 5780, role: 'turn' },
  { name: '05-departure', from: 'huangzongzi', to: 'black', tMs: 6800, role: 'departure' },
  { name: '06-settle-early', from: 'huangzongzi', to: 'black', tMs: 9400, role: 'settle' },
  { name: '07-settle', from: 'huangzongzi', to: 'black', tMs: 10000, role: 'settle' },
  { name: '08-westie-howl', from: 'huangzongzi', to: 'westie', tMs: 2400, role: 'canine-howl' },
  { name: '09-westie-settle', from: 'huangzongzi', to: 'westie', tMs: 4650, role: 'canine-settle' },
  { name: '10-westie-turn', from: 'westie', to: 'huangzongzi', tMs: 5780, role: 'canine-turn' },
];

// Minimal pure-Node 8-bit RGBA/RGB PNG decoder (no external dependencies)
function decodePng(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) throw new Error('Invalid PNG signature');
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src++];
      const a = x >= bpp ? recon[rowStart + x - bpp] : 0;
      const b = y > 0 ? recon[rowStart - stride + x] : 0;
      const c = y > 0 && x >= bpp ? recon[rowStart - stride + x - bpp] : 0;
      let out = v;
      if (filter === 1) out = (v + a) & 255;
      else if (filter === 2) out = (v + b) & 255;
      else if (filter === 3) out = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) out = (v + paeth(a, b, c)) & 255;
      recon[rowStart + x] = out;
    }
  }
  if (bpp === 4) return { width, height, data: recon };
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, data: rgba };
}

function computeMaskMetrics(imgA, imgB, regionYMax = imgA.height) {
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    throw new Error(`Size mismatch: ${imgA.width}x${imgA.height} vs ${imgB.width}x${imgB.height}`);
  }
  const { width: W } = imgA;
  const H = Math.min(imgA.height, regionYMax);
  let inter = 0;
  let union = 0;
  let aMinX = W, aMinY = H, aMaxX = -1, aMaxY = -1;
  let bMinX = W, bMinY = H, bMaxX = -1, bMaxY = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    for (let x = 0; x < W; x++) {
      const a = imgA.data[row + x * 4 + 3] > ALPHA_T;
      const b = imgB.data[row + x * 4 + 3] > ALPHA_T;
      if (a) {
        if (x < aMinX) aMinX = x;
        if (x > aMaxX) aMaxX = x;
        if (y < aMinY) aMinY = y;
        if (y > aMaxY) aMaxY = y;
      }
      if (b) {
        if (x < bMinX) bMinX = x;
        if (x > bMaxX) bMaxX = x;
        if (y < bMinY) bMinY = y;
        if (y > bMaxY) bMaxY = y;
      }
      if (a && b) inter++;
      if (a || b) union++;
    }
  }
  const iou = union > 0 ? inter / union : 1;
  const bboxA = aMaxX >= 0 ? [aMinX, aMinY, aMaxX + 1, aMaxY + 1] : null;
  const bboxB = bMaxX >= 0 ? [bMinX, bMinY, bMaxX + 1, bMaxY + 1] : null;
  const bboxDelta = bboxA && bboxB ? bboxB.map((v, i) => v - bboxA[i]) : null;
  const maxBboxDelta = bboxDelta ? Math.max(...bboxDelta.map((v) => Math.abs(v))) : 0;
  return { iou, bboxA, bboxB, bboxDelta, maxBboxDelta };
}

function getBbox(img, yMax = 330, xMin = 0, xMax = img.width) {
  const { width: W, height: H, data } = img;
  const endY = Math.min(H, yMax);
  const startX = Math.max(0, xMin);
  const endX = Math.min(W, xMax);
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < endY; y++) {
    const row = y * W * 4;
    for (let x = startX; x < endX; x++) {
      if (data[row + x * 4 + 3] > ALPHA_T) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX >= 0 ? [minX, minY, maxX + 1, maxY + 1] : null;
}

// Measure torso solidity during settle:
// 1. Scanline-interior coverage across torso rows y in [242, 308] within torso x-window [190, 272]
//    (above the standing inter-leg arch y>308, covering the full torso height where P0-1 carved y=242..330)
// 2. Central torso core box [212, 248] x [245, 308] coverage (directly covers P0-1 V-cavity band)
function measureTorsoSolidity(img) {
  const { width: W, data } = img;
  const yStart = 242;
  const yEnd = 308;
  const xScanMin = 190;
  const xScanMax = 272;

  let spanOpaque = 0;
  let spanTotal = 0;
  let maxRowGap = 0;
  for (let y = yStart; y <= yEnd; y++) {
    const row = y * W * 4;
    let left = -1;
    let right = -1;
    for (let x = xScanMin; x <= xScanMax; x++) {
      if (data[row + x * 4 + 3] > ALPHA_T) {
        if (left < 0) left = x;
        right = x;
      }
    }
    if (left >= 0 && right - left >= 10) {
      let curGap = 0;
      for (let x = left; x <= right; x++) {
        spanTotal++;
        if (data[row + x * 4 + 3] > ALPHA_T) {
          spanOpaque++;
          curGap = 0;
        } else {
          curGap++;
          if (curGap > maxRowGap) maxRowGap = curGap;
        }
      }
    }
  }

  let coreOpaque = 0;
  let coreTotal = 0;
  for (let y = 245; y <= 308; y++) {
    const row = y * W * 4;
    for (let x = 212; x <= 248; x++) {
      coreTotal++;
      if (data[row + x * 4 + 3] > ALPHA_T) coreOpaque++;
    }
  }

  return {
    spanCoverage: spanTotal > 0 ? spanOpaque / spanTotal : 0,
    coreCoverage: coreTotal > 0 ? coreOpaque / coreTotal : 0,
    maxRowGap,
  };
}

function findEdgeExecutable() {
  const candidates = [
    process.env.MSEDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Could not find msedge.exe or chrome.exe');
}

function startStaticServer(distDir) {
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.wav': 'audio/wav',
    '.png': 'image/png',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
  };
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0];
      const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
      const full = path.resolve(distDir, rel);
      if (!full.startsWith(path.resolve(distDir)) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function waitForCdp(cdpPort, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for headless browser CDP on port ${cdpPort}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      }
    };
    ws.onerror = (err) => reject(new Error(`CDP WebSocket error: ${err.message || err}`));
    ws.onopen = () =>
      resolve({
        send(method, params = {}) {
          const mid = ++id;
          ws.send(JSON.stringify({ id: mid, method, params }));
          return new Promise((res, rej) => {
            pending.set(mid, { res, rej });
            setTimeout(() => {
              if (pending.has(mid)) {
                pending.delete(mid);
                rej(new Error(`CDP timeout: ${method}`));
              }
            }, 20000);
          });
        },
        close() {
          try { ws.close(); } catch {}
        },
      });
  });
}

async function evalJs(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) {
    throw new Error(`Browser eval failed: ${JSON.stringify(r.exceptionDetails)}`);
  }
  return r.result && 'value' in r.result ? r.result.value : r.result;
}

async function captureFrame(cdp, from, to, tMs) {
  const dataUrl = await evalJs(
    cdp,
    `(() => {
      window.__PET_DEMO__.triggerHandover(${JSON.stringify(from)}, ${JSON.stringify(to)}, ${Number(tMs)});
      const canvas = document.querySelector('#pet-canvas');
      return canvas.toDataURL('image/png');
    })()`,
  );
  const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  const pngBuf = Buffer.from(b64, 'base64');
  return { pngBuf, img: decodePng(pngBuf) };
}

async function main() {
  const { server, port: httpPort } = await startStaticServer(ROOTS.distDir);
  const cdpPort = 19220 + Math.floor(Math.random() * 600);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-verify-ho-'));
  const edgePath = findEdgeExecutable();
  const targetUrl = `http://127.0.0.1:${httpPort}/index.html?demo=1&breed=huangzongzi&scale=1&showKeyBubbles=0`;
  const edge = spawn(
    edgePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-extensions',
      '--disable-component-extensions-with-background-pages',
      '--disable-background-networking',
      '--no-first-run',
      '--remote-allow-origins=*',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=564,480',
      targetUrl,
    ],
    { stdio: 'ignore' },
  );

  let cdp = null;
  try {
    const wsUrl = await waitForCdp(cdpPort);
    cdp = await connectCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 564,
      height: 480,
      deviceScaleFactor: 1,
      mobile: false,
    });
    // Freeze Date.now() and reload so seated breathing/blinking is 100% deterministic
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const FIXED_WALL = 1700000000000;
        Date.now = () => FIXED_WALL;
      })();`,
    });
    await cdp.send('Page.reload', { ignoreCache: true });

    // Wait for __PET_DEMO__ to initialize
    for (let i = 0; i < 60; i++) {
      const ready = await evalJs(cdp, `Boolean(window.__PET_DEMO__ && document.querySelector('#pet-canvas'))`);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    // Register Westie character spec for canine handover tests
    const westieJsonPath = path.join(ROOTS.repoDir, 'characters', 'westie', 'character.json');
    const westieSpec = JSON.parse(fs.readFileSync(westieJsonPath, 'utf8'));
    await evalJs(
      cdp,
      `(() => {
        window.__PET_DEMO__.registerCharacter(${JSON.stringify(westieSpec)}, false, 3.0);
        window.__PET_DEMO__.setSettings({ duelVoice: false, handoverAnimation: true, reducedMotion: false, paused: false, scale: 1.0 });
        return true;
      })()`,
    );

    if (UPDATE_BASELINE) {
      fs.mkdirSync(ROOTS.baselineDir, { recursive: true });
    }
    if (DUMP_DIR) {
      fs.mkdirSync(DUMP_DIR, { recursive: true });
    }

    const failures = [];
    const results = {
      baselines: [],
      torsoSolidity: [],
      headContinuity: {},
      seamSmoothness: [],
      shortTailGuard: [],
    };

    // 1. Keyframe baseline capture / comparison
    for (const kf of KEYFRAMES) {
      const { pngBuf, img } = await captureFrame(cdp, kf.from, kf.to, kf.tMs);
      const basePath = path.join(ROOTS.baselineDir, `${kf.name}.png`);
      if (DUMP_DIR) {
        fs.writeFileSync(path.join(DUMP_DIR, `${kf.name}.png`), pngBuf);
      }
      if (UPDATE_BASELINE) {
        fs.writeFileSync(basePath, pngBuf);
        results.baselines.push({ name: kf.name, role: kf.role, status: 'UPDATED', path: basePath });
      } else if (!SKIP_BASELINE) {
        if (!fs.existsSync(basePath)) {
          failures.push(`Missing baseline: ${basePath} (run with --update-baseline first)`);
          results.baselines.push({ name: kf.name, role: kf.role, status: 'MISSING' });
        } else {
          const baseImg = decodePng(fs.readFileSync(basePath));
          const m = computeMaskMetrics(baseImg, img);
          const pass = m.iou >= BASELINE_MIN_IOU && m.maxBboxDelta <= BASELINE_MAX_BBOX_DELTA;
          if (!pass) {
            failures.push(
              `Baseline ${kf.name} (${kf.from}->${kf.to} @${kf.tMs}ms): mask_iou=${m.iou.toFixed(4)} (min ${BASELINE_MIN_IOU}), bbox_delta=${JSON.stringify(m.bboxDelta)} (max ${BASELINE_MAX_BBOX_DELTA}px)`,
            );
          }
          results.baselines.push({
            name: kf.name,
            role: kf.role,
            iou: +m.iou.toFixed(5),
            bboxDelta: m.bboxDelta,
            pass,
          });
        }
      }
    }

    // 2. P0-1 Torso solidity across dense settle frames (cat duel + westie howl)
    const solidityChecks = [
      ...[9500, 9600, 9700, 9800, 9900, 10000, 10100].map((tMs) => ({
        label: `cat-sit-${tMs}`,
        from: 'huangzongzi',
        to: 'black',
        tMs,
      })),
      ...[4400, 4500, 4600, 4700, 4800].map((tMs) => ({
        label: `westie-sit-${tMs}`,
        from: 'huangzongzi',
        to: 'westie',
        tMs,
      })),
    ];
    for (const sc of solidityChecks) {
      const { pngBuf, img } = await captureFrame(cdp, sc.from, sc.to, sc.tMs);
      if (DUMP_DIR) {
        fs.writeFileSync(path.join(DUMP_DIR, `solidity-${sc.label}.png`), pngBuf);
      }
      const sol = measureTorsoSolidity(img);
      const pass = sol.spanCoverage >= TORSO_MIN_COVERAGE && sol.coreCoverage >= TORSO_MIN_COVERAGE;
      if (!pass) {
        failures.push(
          `Torso hole in ${sc.label}: spanCoverage=${(sol.spanCoverage * 100).toFixed(2)}%, coreCoverage=${(sol.coreCoverage * 100).toFixed(2)}%, maxRowGap=${sol.maxRowGap}px (min ${(TORSO_MIN_COVERAGE * 100).toFixed(0)}%)`,
        );
      }
      results.torsoSolidity.push({
        label: sc.label,
        spanCoverage: +(sol.spanCoverage * 100).toFixed(2),
        coreCoverage: +(sol.coreCoverage * 100).toFixed(2),
        maxRowGap: sol.maxRowGap,
        pass,
      });
    }

    // 3. P0-2 Head continuity across cat settle transition (9100..10200ms, 100ms step)
    const headYs = [];
    let maxHeadJump = 0;
    let maxHeadJumpAt = null;
    for (let tMs = 9100; tMs <= 10200; tMs += 100) {
      const { img } = await captureFrame(cdp, 'huangzongzi', 'black', tMs);
      const bb = getBbox(img, 330);
      const minY = bb ? bb[1] : null;
      if (headYs.length > 0 && minY !== null && headYs[headYs.length - 1].minY !== null) {
        const jump = Math.abs(minY - headYs[headYs.length - 1].minY);
        if (jump > maxHeadJump) {
          maxHeadJump = jump;
          maxHeadJumpAt = `${tMs - 100}->${tMs}ms`;
        }
      }
      headYs.push({ tMs, minY });
    }
    const headPass = maxHeadJump <= MAX_HEAD_JUMP_PX;
    if (!headPass) {
      failures.push(`Head jump ${maxHeadJump}px at ${maxHeadJumpAt} exceeds ${MAX_HEAD_JUMP_PX}px`);
    }
    results.headContinuity = { maxHeadJump, maxHeadJumpAt, pass: headPass };

    // 4. P1-6 Sit -> Work handoff seam smoothness (cat + westie)
    const seamPairs = [
      { label: 'cat-sit-to-work', from: 'huangzongzi', to: 'black', tA: 10180, tB: 10220 },
      { label: 'westie-sit-to-work', from: 'huangzongzi', to: 'westie', tA: 4830, tB: 4870 },
    ];
    for (const sp of seamPairs) {
      const a = await captureFrame(cdp, sp.from, sp.to, sp.tA);
      const b = await captureFrame(cdp, sp.from, sp.to, sp.tB);
      // Compare character above keyboard (y < 330)
      const m = computeMaskMetrics(a.img, b.img, 330);
      const pass = m.iou >= SEAM_MIN_IOU && m.maxBboxDelta <= SEAM_MAX_BBOX_DELTA;
      if (!pass) {
        failures.push(
          `Seam ${sp.label} (${sp.tA}ms vs ${sp.tB}ms): mask_iou=${m.iou.toFixed(4)} (min ${SEAM_MIN_IOU}), bbox_delta=${JSON.stringify(m.bboxDelta)} (max ${SEAM_MAX_BBOX_DELTA}px)`,
        );
      }
      results.seamSmoothness.push({
        label: sp.label,
        iou: +m.iou.toFixed(4),
        bboxDelta: m.bboxDelta,
        pass,
      });
    }

    // 5. P0-4 Short-tail canine extent guard (no 85px phantom cat tail during westie sit/turn/brace)
    const westieIdle = await captureFrame(cdp, 'huangzongzi', 'westie', 4950); // seated work frame
    const westieSeatedBbox = getBbox(westieIdle.img, 330);
    const seatedRightEdge = westieSeatedBbox ? westieSeatedBbox[2] : 295;
    const shortTailChecks = [
      { label: 'westie-howl-sit-4450', from: 'huangzongzi', to: 'westie', tMs: 4450 },
      { label: 'westie-howl-sit-4650', from: 'huangzongzi', to: 'westie', tMs: 4650 },
      { label: 'westie-howl-sit-4800', from: 'huangzongzi', to: 'westie', tMs: 4800 },
    ];
    for (const st of shortTailChecks) {
      const { img } = await captureFrame(cdp, st.from, st.to, st.tMs);
      // Tail band y in [220, 325]
      const bb = getBbox(img, 325, 160, 420);
      const extent = bb ? bb[2] - seatedRightEdge : 0;
      const pass = extent <= SHORT_TAIL_MAX_EXTENT_PX;
      if (!pass) {
        failures.push(
          `Phantom tail in ${st.label}: rightEdge=${bb[2]} vs seatedRightEdge=${seatedRightEdge} (extent=+${extent}px > ${SHORT_TAIL_MAX_EXTENT_PX}px)`,
        );
      }
      results.shortTailGuard.push({
        label: st.label,
        rightEdge: bb ? bb[2] : null,
        seatedRightEdge,
        extentPx: extent,
        pass,
      });
    }

    const summary = {
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      mode: UPDATE_BASELINE ? 'update-baseline' : 'verify',
      thresholds: {
        baselineMinIou: BASELINE_MIN_IOU,
        baselineMaxBboxDelta: BASELINE_MAX_BBOX_DELTA,
        torsoMinCoverage: TORSO_MIN_COVERAGE,
        maxHeadJumpPx: MAX_HEAD_JUMP_PX,
        seamMinIou: SEAM_MIN_IOU,
        seamMaxBboxDelta: SEAM_MAX_BBOX_DELTA,
        shortTailMaxExtentPx: SHORT_TAIL_MAX_EXTENT_PX,
      },
      results,
      failures,
    };

    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = failures.length === 0 ? 0 : 1;
  } finally {
    if (cdp) cdp.close();
    try { edge.kill(); } catch {}
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('FATAL:', err.stack || err.message);
  process.exit(1);
});
