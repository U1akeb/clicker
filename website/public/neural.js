// Neural sphere + neural field: hand-written 3D on a 2D canvas, no libraries.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const CYAN = [34, 225, 255];
  const VIOLET = [139, 92, 255];
  const PINK = [255, 77, 141];
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  function fitCanvas(canvas) {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: r.width, h: r.height };
  }

  function onScreen(el, cb) {
    let visible = true;
    new IntersectionObserver((e) => {
      visible = e[0].isIntersecting;
      if (visible) cb();
    }).observe(el);
    return () => visible && !document.hidden;
  }

  /* ───────── Neural sphere ───────── */
  function neuralSphere(canvas) {
    let { ctx, w, h } = fitCanvas(canvas);
    addEventListener('resize', () => ({ ctx, w, h } = fitCanvas(canvas)));

    const N = innerWidth < 700 ? 180 : 320;
    const nodes = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const rad = Math.sqrt(1 - y * y);
      const th = golden * i;
      // Slight jitter so it feels organic, not like a golf ball.
      const j = 1 + (Math.random() - 0.5) * 0.08;
      nodes.push({ x: Math.cos(th) * rad * j, y: y * j, z: Math.sin(th) * rad * j, hue: Math.random(), pulse: Math.random() * Math.PI * 2, push: 0 });
    }
    // Connect each node to its nearest neighbours (computed once).
    const edges = [];
    const seen = new Set();
    nodes.forEach((a, i) => {
      const near = nodes
        .map((b, k) => [k, (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2])
        .filter(([k]) => k !== i)
        .sort((p, q) => p[1] - q[1])
        .slice(0, 3);
      for (const [k] of near) {
        const key = i < k ? `${i}-${k}` : `${k}-${i}`;
        if (!seen.has(key)) {
          seen.add(key);
          edges.push([i, k]);
        }
      }
    });
    // A few long "axons" across the sphere for the interwoven look.
    for (let i = 0; i < 26; i++) edges.push([(Math.random() * N) | 0, (Math.random() * N) | 0, true]);

    const signals = [];
    const moons = [
      { label: 'Chrome', color: CYAN, r: 1.18, tilt: 0.42, speed: 1.05, a: 0, sparks: [] },
      { label: 'AI agent', color: VIOLET, r: 1.18, tilt: 0.42, speed: 1.05, a: Math.PI, sparks: [] },
      { label: 'VS Code', color: PINK, r: 1.34, tilt: -0.55, speed: -0.72, a: 1.2, sparks: [] },
      { label: 'Terminal', color: [61, 255, 162], r: 1.34, tilt: -0.55, speed: -0.72, a: 1.2 + Math.PI, sparks: [] }
    ];
    const orbitPoint = (m, a) => ({ x: Math.cos(a) * m.r, y: Math.sin(a) * m.r * Math.sin(m.tilt), z: Math.sin(a) * m.r * Math.cos(m.tilt) });

    let rotY = 0;
    let rotX = -0.25;
    let velY = 0.0022;
    let velX = 0;
    let targetTiltX = -0.25;
    let mouse = null;
    let dragging = false;
    let last = null;
    let shock = null;

    const local = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    canvas.addEventListener('pointermove', (e) => {
      mouse = local(e);
      if (dragging && last) {
        velY = (mouse.x - last.x) * 0.0006 + velY * 0.5;
        velX = (mouse.y - last.y) * 0.0005;
      } else {
        targetTiltX = -0.25 + (mouse.y / h - 0.5) * 0.7;
      }
      last = mouse;
    });
    canvas.addEventListener('pointerleave', () => {
      mouse = null;
      dragging = false;
    });
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      last = local(e);
      canvas.setPointerCapture(e.pointerId);
      shock = { t: 0, x: last.x, y: last.y };
    });
    canvas.addEventListener('pointerup', () => (dragging = false));

    const isVisible = onScreen(canvas, () => {});

    function project(p, cx, cy, R) {
      // rotate Y then X
      const cy1 = Math.cos(rotY), sy1 = Math.sin(rotY);
      let x = p.x * cy1 + p.z * sy1;
      let z = -p.x * sy1 + p.z * cy1;
      const cx1 = Math.cos(rotX), sx1 = Math.sin(rotX);
      const y = p.y * cx1 - z * sx1;
      z = p.y * sx1 + z * cx1;
      const persp = 2.6 / (2.6 - z);
      return { sx: cx + x * R * persp, sy: cy + y * R * persp, z, s: persp };
    }

    let tPrev = performance.now();
    function frame(t) {
      requestAnimationFrame(frame);
      if (!isVisible()) return;
      const dt = Math.min(50, t - tPrev);
      tPrev = t;
      if (!dragging) {
        velY += (0.0022 - velY) * 0.02;
        velX *= 0.92;
        rotX += (targetTiltX - rotX) * 0.03;
      }
      rotY += velY * (dt / 16);
      rotX = Math.max(-1.1, Math.min(0.6, rotX + velX));

      ctx.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.32;

      // Core glow
      const g = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.35);
      g.addColorStop(0, rgba(VIOLET, 0.28));
      g.addColorStop(0.5, rgba(CYAN, 0.07));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      if (shock) {
        shock.t += dt / 900;
        if (shock.t > 1) shock = null;
      }
      const P = nodes.map((n) => {
        const pr = project(n, cx, cy, R);
        // Shockwave pushes nodes outward as the ring passes them.
        if (shock) {
          const d = Math.hypot(pr.sx - shock.x, pr.sy - shock.y);
          const front = shock.t * R * 2.4;
          const k = Math.max(0, 1 - Math.abs(d - front) / 60) * (1 - shock.t);
          n.push = Math.max(n.push, k);
        }
        n.push *= 0.93;
        const scale = 1 + n.push * 0.18;
        if (n.push > 0.01) {
          const pr2 = project({ x: n.x * scale, y: n.y * scale, z: n.z * scale }, cx, cy, R);
          pr2.push = n.push;
          return pr2;
        }
        pr.push = n.push;
        return pr;
      });

      // Orbit rings (back half first)
      const drawRing = (m, front) => {
        ctx.beginPath();
        for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.05) {
          const p = project({ x: Math.cos(a) * m.r, y: Math.sin(a) * m.r * Math.sin(m.tilt), z: Math.sin(a) * m.r * Math.cos(m.tilt) }, cx, cy, R);
          if ((p.z > 0) !== front) {
            ctx.moveTo(p.sx, p.sy);
            continue;
          }
          ctx.lineTo(p.sx, p.sy);
        }
        ctx.strokeStyle = rgba(m.color, front ? 0.22 : 0.08);
        ctx.lineWidth = 1;
        ctx.stroke();
      };
      const seenRing = new Set();
      for (const m of moons) {
        if (!seenRing.has(m.r)) {
          seenRing.add(m.r);
          drawRing(m, false);
        }
      }

      // Edges
      for (const [i, k, long] of edges) {
        const a = P[i], b = P[k];
        const depth = (a.z + b.z) / 2;
        const alpha = (long ? 0.06 : 0.1) + (depth + 1) * (long ? 0.05 : 0.16);
        ctx.strokeStyle = rgba(mix(VIOLET, CYAN, (depth + 1) / 2), alpha);
        ctx.lineWidth = long ? 0.6 : 0.8;
        ctx.beginPath();
        if (long) {
          // Curve long axons through the inside of the sphere.
          ctx.moveTo(a.sx, a.sy);
          ctx.quadraticCurveTo(cx + (a.sx + b.sx - 2 * cx) * 0.15, cy + (a.sy + b.sy - 2 * cy) * 0.15, b.sx, b.sy);
        } else {
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
        }
        ctx.stroke();
      }

      // Signals travelling along edges
      if (!reduced && Math.random() < 0.35 && signals.length < 40) {
        const e = edges[(Math.random() * edges.length) | 0];
        signals.push({ e, t: 0, speed: 0.012 + Math.random() * 0.02, color: Math.random() < 0.7 ? CYAN : PINK });
      }
      for (let s = signals.length - 1; s >= 0; s--) {
        const sig = signals[s];
        sig.t += sig.speed * (dt / 16);
        if (sig.t >= 1) {
          // Hop to a connected edge sometimes, so pulses flow through the network.
          const end = sig.e[1];
          const next = Math.random() < 0.6 ? edges.find((e) => !e[2] && e[0] === end) : null;
          if (next) {
            sig.e = next;
            sig.t = 0;
          } else {
            signals.splice(s, 1);
            continue;
          }
        }
        const a = P[sig.e[0]], b = P[sig.e[1]];
        const x = a.sx + (b.sx - a.sx) * sig.t;
        const y = a.sy + (b.sy - a.sy) * sig.t;
        const z = a.z + (b.z - a.z) * sig.t;
        if (z < -0.6) continue;
        ctx.fillStyle = rgba(sig.color, 0.9);
        ctx.shadowColor = rgba(sig.color, 1);
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(x, y, 1.8 + (z + 1) * 0.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Nodes, plus "synapses" reaching for the cursor
      const order = P.map((p, i) => i).sort((i, k) => P[i].z - P[k].z);
      for (const i of order) {
        const p = P[i];
        const n = nodes[i];
        n.pulse += 0.03;
        let glow = 0;
        if (mouse) {
          const d = Math.hypot(p.sx - mouse.x, p.sy - mouse.y);
          glow = Math.max(0, 1 - d / 120);
          if (glow > 0.15 && p.z > -0.2) {
            ctx.strokeStyle = rgba(CYAN, glow * 0.5);
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(p.sx, p.sy);
            ctx.lineTo(mouse.x, mouse.y);
            ctx.stroke();
          }
        }
        const depth = (p.z + 1) / 2;
        const size = (0.8 + depth * 1.8 + glow * 3 + p.push * 3) * (0.9 + Math.sin(n.pulse) * 0.1);
        const col = glow > 0.1 || p.push > 0.1 ? CYAN : mix(VIOLET, CYAN, n.hue * depth);
        ctx.fillStyle = rgba(col, 0.25 + depth * 0.7 + glow * 0.3);
        if (glow > 0.2 || p.push > 0.2) {
          ctx.shadowColor = rgba(CYAN, 1);
          ctx.shadowBlur = 14;
        }
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, size, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Front half of rings + orbiting moons
      seenRing.clear();
      for (const m of moons) {
        if (!seenRing.has(m.r)) {
          seenRing.add(m.r);
          drawRing(m, true);
        }
        m.a += m.speed * 0.01 * (dt / 16);
        const dir = Math.sign(m.speed);
        const k0 = Math.max(0.5, Math.min(1, R / 270)); // smaller comets and labels on small screens
        const p = project(orbitPoint(m, m.a), cx, cy, R);
        const front = p.z > -0.1;

        // Comet tail: sample the orbit behind the moon and draw it thinner and fainter towards the end.
        const TRAIL = 62;
        const step = 0.022;
        let prev = p;
        ctx.lineCap = 'round';
        for (let k = 1; k <= TRAIL; k++) {
          const q = project(orbitPoint(m, m.a - dir * k * step), cx, cy, R);
          const fade = Math.pow(1 - k / TRAIL, 1.7);
          const depth = (q.z + 1.4) / 2.8;
          ctx.strokeStyle = rgba(mix(m.color, [255, 255, 255], k < 4 ? 0.5 : 0), fade * (0.25 + depth * 0.75));
          ctx.lineWidth = Math.max(0.4, fade * 8.5 * q.s * k0);
          ctx.beginPath();
          ctx.moveTo(prev.sx, prev.sy);
          ctx.lineTo(q.sx, q.sy);
          ctx.stroke();
          prev = q;
        }
        // Soft glow around the first part of the tail.
        ctx.save();
        ctx.shadowColor = rgba(m.color, 1);
        ctx.shadowBlur = 18;
        prev = p;
        for (let k = 1; k <= 10; k++) {
          const q = project(orbitPoint(m, m.a - dir * k * step), cx, cy, R);
          ctx.strokeStyle = rgba(m.color, (1 - k / 10) * (front ? 0.5 : 0.15));
          ctx.lineWidth = (1 - k / 10) * 9 * q.s * k0;
          ctx.beginPath();
          ctx.moveTo(prev.sx, prev.sy);
          ctx.lineTo(q.sx, q.sy);
          ctx.stroke();
          prev = q;
        }
        ctx.restore();

        // Sparks shed from the head, drifting off and fading.
        if (!reduced && Math.random() < 0.55) {
          m.sparks.push({ x: p.sx, y: p.sy, vx: (Math.random() - 0.5) * 0.7, vy: (Math.random() - 0.5) * 0.7, life: 1 });
        }
        for (let i = m.sparks.length - 1; i >= 0; i--) {
          const sp = m.sparks[i];
          sp.x += sp.vx * (dt / 16);
          sp.y += sp.vy * (dt / 16);
          sp.life -= 0.025 * (dt / 16);
          if (sp.life <= 0) {
            m.sparks.splice(i, 1);
            continue;
          }
          ctx.fillStyle = rgba(m.color, sp.life * (front ? 0.9 : 0.35));
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 1.4 * sp.life + 0.3, 0, Math.PI * 2);
          ctx.fill();
        }

        // Head: white-hot core inside a coloured glow.
        ctx.globalAlpha = front ? 1 : 0.4;
        const halo = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, 16 * p.s * k0);
        halo.addColorStop(0, rgba(m.color, 0.8));
        halo.addColorStop(1, rgba(m.color, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, 16 * p.s * k0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.shadowColor = rgba(m.color, 1);
        ctx.shadowBlur = 24;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, 3.6 * p.s * k0, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;

        // Label in a small glass pill.
        const fs = Math.round(12 * p.s * k0);
        ctx.font = `600 ${fs}px 'Space Grotesk', sans-serif`;
        const tw = ctx.measureText(m.label).width;
        const lx = p.sx + 14, ly = p.sy - fs * 0.8 - 6;
        ctx.fillStyle = `rgba(14,16,24,${front ? 0.85 : 0.4})`;
        ctx.strokeStyle = rgba(m.color, front ? 0.6 : 0.2);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, ly, tw + 16, fs + 10, (fs + 10) / 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = rgba([237, 239, 247], front ? 0.95 : 0.4);
        ctx.fillText(m.label, lx + 8, ly + fs + 2);
        ctx.globalAlpha = 1;
      }

      // Shockwave ring
      if (shock) {
        ctx.strokeStyle = rgba(CYAN, 0.6 * (1 - shock.t));
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(shock.x, shock.y, shock.t * R * 2.4, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    requestAnimationFrame(frame);
  }

  /* ───────── Neural field: a living network that wanders on its own and reaches for the cursor ───────── */
  function neuralField(canvas) {
    let { ctx, w, h } = fitCanvas(canvas);
    const LINK = 135;
    const make = () =>
      Array.from({ length: Math.round((w * h) / 2600) }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.4,
        vy: (Math.random() - 0.5) * 0.4,
        // Each node wanders along its own slowly turning heading.
        heading: Math.random() * Math.PI * 2,
        turn: (Math.random() - 0.5) * 0.02,
        r: 1.3 + Math.random() * 1.8,
        c: Math.random() < 0.55 ? CYAN : Math.random() < 0.8 ? VIOLET : PINK,
        energy: 0
      }));
    let pts = make();
    addEventListener('resize', () => {
      ({ ctx, w, h } = fitCanvas(canvas));
      pts = make();
    });
    let mouse = null;
    const pulses = [];
    const host = canvas.parentElement;
    host.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
    });
    host.addEventListener('pointerleave', () => (mouse = null));
    host.addEventListener('pointerdown', (e) => {
      const r = canvas.getBoundingClientRect();
      pulses.push({ x: e.clientX - r.left, y: e.clientY - r.top, t: 0 });
    });
    const isVisible = onScreen(canvas, () => {});
    let t = 0;
    function frame() {
      requestAnimationFrame(frame);
      if (!isVisible()) return;
      t += 1;
      ctx.clearRect(0, 0, w, h);

      for (const p of pts) {
        p.heading += p.turn + Math.sin((t + p.x) * 0.002) * 0.01;
        p.vx += Math.cos(p.heading) * 0.012;
        p.vy += Math.sin(p.heading) * 0.012;
        if (mouse) {
          const dx = mouse.x - p.x, dy = mouse.y - p.y;
          const d = Math.hypot(dx, dy) || 1;
          if (d < 260) {
            const pull = (1 - d / 260) * 0.09;
            p.vx += (dx / d) * pull;
            p.vy += (dy / d) * pull;
            // Keep a little orbit around the cursor instead of collapsing onto it.
            if (d < 40) {
              p.vx -= (dx / d) * 0.25;
              p.vy -= (dy / d) * 0.25;
            }
            p.energy = Math.min(1, p.energy + 0.08);
          }
        }
        for (const pu of pulses) {
          const d = Math.hypot(p.x - pu.x, p.y - pu.y);
          if (Math.abs(d - pu.t * 8) < 20) {
            p.vx += ((p.x - pu.x) / (d || 1)) * 1.2;
            p.vy += ((p.y - pu.y) / (d || 1)) * 1.2;
            p.energy = 1;
          }
        }
        p.energy *= 0.97;
        const speed = Math.hypot(p.vx, p.vy);
        const max = mouse ? 2.4 : 0.55;
        if (speed > max) {
          p.vx = (p.vx / speed) * max;
          p.vy = (p.vy / speed) * max;
        }
        p.vx *= 0.985;
        p.vy *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < -20) p.x = w + 20;
        if (p.x > w + 20) p.x = -20;
        if (p.y < -20) p.y = h + 20;
        if (p.y > h + 20) p.y = -20;
      }
      for (let i = pulses.length - 1; i >= 0; i--) {
        const pu = pulses[i];
        pu.t += 1;
        ctx.strokeStyle = rgba(CYAN, Math.max(0, 0.6 - pu.t / 90));
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pu.x, pu.y, pu.t * 8, 0, Math.PI * 2);
        ctx.stroke();
        if (pu.t > 60) pulses.splice(i, 1);
      }

      // Links between nearby nodes
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        for (let k = i + 1; k < pts.length; k++) {
          const b = pts[k];
          const dx = a.x - b.x;
          if (dx > LINK || dx < -LINK) continue;
          const d = Math.hypot(dx, a.y - b.y);
          if (d < LINK) {
            const e = Math.max(a.energy, b.energy);
            ctx.strokeStyle = rgba(mix(a.c, b.c, 0.5), (1 - d / LINK) * (0.32 + e * 0.5));
            ctx.lineWidth = 0.8 + e * 0.8;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
      // Synapses to the cursor
      if (mouse) {
        const near = pts
          .map((p) => [p, Math.hypot(mouse.x - p.x, mouse.y - p.y)])
          .filter(([, d]) => d < 240)
          .sort((p, q) => p[1] - q[1])
          .slice(0, 28);
        for (const [p, d] of near) {
          const g = ctx.createLinearGradient(p.x, p.y, mouse.x, mouse.y);
          g.addColorStop(0, rgba(p.c, 0.15));
          g.addColorStop(1, rgba(CYAN, 0.85 * (1 - d / 240) + 0.1));
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.stroke();
        }
        const halo = ctx.createRadialGradient(mouse.x, mouse.y, 0, mouse.x, mouse.y, 90);
        halo.addColorStop(0, rgba(CYAN, 0.35));
        halo.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = halo;
        ctx.fillRect(mouse.x - 90, mouse.y - 90, 180, 180);
        ctx.fillStyle = rgba(CYAN, 1);
        ctx.shadowColor = rgba(CYAN, 1);
        ctx.shadowBlur = 20;
        ctx.beginPath();
        ctx.arc(mouse.x, mouse.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      // Nodes
      for (const p of pts) {
        const r = p.r + p.energy * 2.2;
        if (p.energy > 0.15) {
          ctx.shadowColor = rgba(p.c, 1);
          ctx.shadowBlur = 14 * p.energy;
        }
        ctx.fillStyle = rgba(p.c, 0.55 + p.energy * 0.45);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }
    requestAnimationFrame(frame);
  }

  document.querySelectorAll('canvas.sphere').forEach(neuralSphere);
  document.querySelectorAll('canvas.field').forEach(neuralField);
})();
