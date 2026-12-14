// Matrix-style digital rain that falls through the hidden part of the statement.
// Letters "lock in" out of the rain as you scroll (classes are set in magic.js).
(() => {
  const wrap = document.querySelector('.matrix');
  const canvas = wrap?.querySelector('.matrix-rain');
  const state = window.__statement;
  if (!canvas || !state) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ctx = canvas.getContext('2d');
  const CHARS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789ABCDEFZ';
  const FS = 16;
  let w = 0, h = 0, cols = 0, rows = 0, drops = [], cells = null, dpr = 1;

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    w = r.width;
    h = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cols = Math.ceil(w / FS);
    rows = Math.ceil(h / FS);
    drops = Array.from({ length: cols }, () => ({ y: Math.random() * -rows, speed: 0.35 + Math.random() * 0.55 }));
    mapCells();
  }

  // Grid of cells covered by letters that are still hidden: the rain is bright only there.
  let lastSolved = -1;
  function mapCells() {
    cells = new Uint8Array(cols * rows);
    const cr = canvas.getBoundingClientRect();
    for (let i = state.solved; i < state.spans.length; i++) {
      const r = state.spans[i].getBoundingClientRect();
      const c0 = Math.max(0, Math.floor((r.left - cr.left) / FS));
      const c1 = Math.min(cols - 1, Math.floor((r.right - cr.left) / FS));
      const r0 = Math.max(0, Math.floor((r.top - cr.top) / FS));
      const r1 = Math.min(rows - 1, Math.floor((r.bottom - cr.top) / FS));
      for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) cells[y * cols + x] = 1;
    }
    lastSolved = state.solved;
  }

  let visible = false;
  new IntersectionObserver((e) => (visible = e[0].isIntersecting)).observe(wrap);
  addEventListener('resize', resize);
  resize();

  let last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (!visible || t - last < 33) return; // ~30 fps is plenty for rain
    last = t;
    if (state.solved !== lastSolved) mapCells();

    // Fade what's already drawn, leaving trails.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,0.13)';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';

    const remaining = 1 - state.solved / state.spans.length;
    if (remaining <= 0) return;
    ctx.font = `600 ${FS}px ui-monospace, 'JetBrains Mono', monospace`;
    ctx.textAlign = 'center';
    for (let c = 0; c < cols; c++) {
      const d = drops[c];
      d.y += d.speed;
      const row = Math.floor(d.y);
      if (row > rows + 6) {
        d.y = Math.random() * -12;
        d.speed = 0.35 + Math.random() * 0.55;
        continue;
      }
      if (row < 0) continue;
      const inside = cells[Math.min(rows - 1, row) * cols + c] === 1;
      const ch = CHARS[(Math.random() * CHARS.length) | 0];
      const x = c * FS + FS / 2;
      const y = row * FS + FS - 3;
      if (inside) {
        // Bright head, cyan glow; occasional violet glyphs.
        ctx.shadowColor = 'rgba(34,225,255,0.9)';
        ctx.shadowBlur = 8;
        ctx.fillStyle = Math.random() < 0.12 ? 'rgba(160,120,255,0.95)' : 'rgba(190,255,255,0.95)';
        ctx.fillText(ch, x, y);
        ctx.shadowBlur = 0;
        // The glyph just above turns into the cyan trail colour.
        ctx.fillStyle = 'rgba(34,225,255,0.75)';
        ctx.fillText(CHARS[(Math.random() * CHARS.length) | 0], x, y - FS);
      } else if (!reduced && Math.random() < 0.5) {
        // Faint drizzle around the text so it feels like one big rain field.
        ctx.fillStyle = `rgba(34,225,255,${0.08 * remaining})`;
        ctx.fillText(ch, x, y);
      }
    }
  }
  requestAnimationFrame(frame);
})();
