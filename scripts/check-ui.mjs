/**
 * Inspect the current game screen in the Vite dev console. This script isn't
 * imported by the game. Run after the transition or loading overlay has ended.
 */
export async function checkUI() {
  const stage = document.querySelector('#stage-shell');
  const ui = document.querySelector('#ui-root');
  if (!ui || !stage) throw new Error('请在游戏页面运行检查');
  await document.fonts.ready;
  const rotated = document.body.classList.contains('force-landscape');
  const pixels = element => {
    const { width, height } = element.getBoundingClientRect();
    return (rotated ? [height, width] : [width, height]).map(n => Math.round(n * devicePixelRatio));
  };
  const report = {
    stage: pixels(stage), ui: pixels(ui), canvases: [], images: 0,
    missing: [], stretched: [], enlarged: [], clipped: [],
  };
  const textures = new Map();
  const label = el => el.id || el.className || el.tagName;
  const checked = new Set();
  function inspect(el, source, fit) {
    const url = source.currentSrc || source.src;
    if (!source.naturalWidth) {
      if (source.complete && url) report.missing.push(url);
      return;
    }
    // A sliced frame deliberately has a resizable center. Validate that the
    // source decoded, but don't compare the entire frame's aspect ratio.
    if (fit === 'sliced') return;
    const [w, h] = pixels(el);
    if (!w || !h) return;
    const key = [url, fit, w, h].join('|');
    if (checked.has(key)) return;
    checked.add(key);
    report.images++;
    const x = w / source.naturalWidth;
    const y = h / source.naturalHeight;
    const item = { element: label(el), asset: url.split('/').pop(), width: w, height: h };
    if ((fit === 'fill' || fit === '100% 100%') && Math.max(x / y, y / x) > 1.04) {
      report.stretched.push({ ...item, ratio: +(x / y).toFixed(3) });
    }
    const scale = fit === 'contain' ? Math.min(x, y) : Math.max(x, y);
    if (scale > 1.5 && !/\.svg(?:[?#]|$)/i.test(url)) {
      report.enlarged.push({ ...item, scale: +scale.toFixed(2) });
    }
  }

  const pending = [];
  for (const el of stage.querySelectorAll('*')) {
    if (!el.offsetWidth || !el.offsetHeight) continue;
    const css = getComputedStyle(el);
    if (css.visibility === 'hidden' || css.opacity === '0') continue;
    if (el instanceof HTMLCanvasElement) {
      report.canvases.push({ element: label(el), buffer: [el.width, el.height], display: pixels(el) });
    } else if (el instanceof HTMLImageElement) {
      inspect(el, el, css.objectFit);
    }
    if (!el.childElementCount && el.textContent.trim() && (
      (css.overflowX === 'hidden' && el.scrollWidth > el.clientWidth + 2) ||
      (css.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 2)
    )) report.clipped.push({ element: label(el), text: el.textContent.trim().slice(0, 50) });
    if (el.matches('.alm-clip-bar, .bh-conv-track, .sc-slots') && el.scrollWidth > el.clientWidth + 2) {
      report.clipped.push({ element: label(el), overflow: el.scrollWidth - el.clientWidth });
    }

    for (const [src, fit] of [[css.backgroundImage, css.backgroundSize], [css.borderImageSource, 'sliced']]) {
      const url = src.match(/url\("([^"]+)"\)/)?.[1];
      if (!url) continue;
      if (!textures.has(url)) {
        const img = new Image();
        img.src = url;
        textures.set(url, img.decode().catch(() => {}).then(() => img));
      }
      pending.push(textures.get(url).then(img => inspect(el, img, fit)));
    }
  }
  await Promise.all(pending);
  report.missing = [...new Set(report.missing)];
  return report;
}
