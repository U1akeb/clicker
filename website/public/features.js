(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.random() * (b - a);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const IC = {
    ai: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/><path d="M12 9l1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/>',
    space: '<path d="M12 2c3 2 5 6 5 10l-2 4H9l-2-4c0-4 2-8 5-10z"/><circle cx="12" cy="10" r="2"/><path d="M9 16l-3 4 4-1M15 16l3 4-4-1"/>',
    sports: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5l4 2.9-1.5 4.6h-5L8 10.4z"/><path d="M12 3v4.5M21 10.5h-5M17.5 19.5l-3-4.5M6.5 19.5l3-4.5M3 10.5h5"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    plane: '<path d="M21 3L3 10.5l7 2.5 2.5 7z"/><path d="M21 3l-11 10"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
    work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
    bank: '<path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
    school: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.5V16c2 2 10 2 12 0v-4.5"/>'
  };
  const ic = (name) => `<svg class="ic" viewBox="0 0 24 24">${IC[name]}</svg>`;

  /* ───────── AI Briefing: the distiller ───────── */
  const ds = $('.distill');
  if (ds) {
    const NOISE = [
      'Sponsored: 50% off today', '10 gadgets you NEED', "You won't believe this", 'Celebrity spotted at…', 'Same story, 4th site',
      'Rumour: maybe next year', 'Cookie policy update', 'Opinion: a hot take', 'Top 7 listicle', 'Subscribe to keep reading',
      'Old news, reposted', 'Clickbait headline', 'Press release', 'Ad · Ad · Ad', 'Live blog, update 47', 'Quiz: which phone are you?'
    ];
    const KEEP = [
      { icon: 'ai', c: '#22e1ff', k: '#ff4d8d', imp: '🔥 MUST KNOW', raw: 'Open AI model matches the big labs', title: 'A new open model matches the top labs', why: 'Strong AI, free, on your own PC.' },
      { icon: 'space', c: '#ffc23d', k: '#ff4d8d', imp: '🔥 MUST KNOW', raw: 'Booster caught by its tower again', title: 'Giant rocket caught by its tower', why: 'Cheaper launches, faster internet.' },
      { icon: 'sports', c: '#3dffa2', k: '#22e1ff', imp: '📌 USEFUL', raw: 'Late winner in the title race', title: 'Late winner shakes up the league', why: 'Your team is 2 points off the top.' }
    ];
    const stream = $('.ds-stream', ds);
    const core = $('.ds-core', ds);
    const slots = $$('.ds-slot', ds);
    const readEl = $('.ds-read', ds);
    const keptEl = $('.ds-kept', ds);
    let read = 0, kept = 0, sent = 0, goodSent = 0, visible = false, holding = false, turboUntil = 0;

    const bump = (el) => {
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    };
    function dust(x, y, color) {
      for (let i = 0; i < 7; i++) {
        const d = document.createElement('i');
        d.className = 'ds-dust';
        d.style.cssText = `left:${x}px;top:${y}px;background:${color};box-shadow:0 0 6px ${color}`;
        ds.append(d);
        const a = rand(0, Math.PI * 2);
        const r = rand(22, 60);
        d.animate(
          [{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(a) * r}px, ${Math.sin(a) * r + 26}px) scale(0.2)`, opacity: 0 }],
          { duration: rand(500, 900), easing: 'cubic-bezier(.2,.7,.4,1)' }
        ).onfinish = () => d.remove();
      }
    }
    function keep(story, cx, cy) {
      const slot = slots[kept];
      kept += 1;
      keptEl.textContent = kept;
      bump(keptEl);
      core.classList.add('keep');
      setTimeout(() => core.classList.remove('keep'), 500);
      slot.style.setProperty('--c', story.c);
      slot.style.setProperty('--k', story.k);
      slot.innerHTML = `<div class="em">${ic(story.icon)}</div><div><div class="meta">${story.imp}</div><h4>${story.title}</h4><p>${story.why}</p></div>`;
      slot.classList.add('full');
      // Fly the finished card out of the core into its place.
      const st = ds.getBoundingClientRect();
      const sr = slot.getBoundingClientRect();
      const dx = cx - (sr.left - st.left + sr.width / 2);
      const dy = cy - (sr.top - st.top + sr.height / 2);
      slot.animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0.2 }, { transform: 'none', opacity: 1 }],
        { duration: 700, easing: 'cubic-bezier(.2,.9,.25,1.15)' }
      );
      if (kept === slots.length) finish();
    }
    async function finish() {
      holding = true;
      ds.classList.add('ready');
      await sleep(4200);
      slots.forEach((s) => {
        s.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(30px)' }], { duration: 350, fill: 'forwards' }).onfinish = () => {
          s.getAnimations().forEach((a) => a.cancel());
          s.classList.remove('full');
          s.innerHTML = '';
        };
      });
      await sleep(450);
      read = kept = sent = goodSent = 0;
      readEl.textContent = '0';
      keptEl.textContent = '0';
      ds.classList.remove('ready');
      holding = false;
    }
    function spawn() {
      const st = ds.getBoundingClientRect();
      const cr = core.getBoundingClientRect();
      const cx = cr.left - st.left + cr.width / 2;
      const cy = cr.top - st.top + cr.height / 2;
      const vertical = st.width < 460;
      sent += 1;
      const isGood = goodSent < KEEP.length && sent % 6 === 0;
      const story = isGood ? KEEP[goodSent++] : null;
      const chip = document.createElement('span');
      chip.className = `ds-chip${story ? ' good' : ''}`;
      chip.textContent = story ? story.raw : NOISE[(Math.random() * NOISE.length) | 0];
      const sx = vertical ? rand(20, st.width - 20) : -70;
      const sy = vertical ? 78 : rand(70, st.height - 24);
      chip.style.left = `${sx}px`;
      chip.style.top = `${sy}px`;
      stream.append(chip);
      const dx = cx - sx, dy = cy - sy;
      const swirl = rand(-34, 34);
      const rot = rand(-14, 14);
      const c = 'translate(-50%,-50%) ';
      chip.animate(
        [
          { transform: `${c}translate(0,0) scale(1) rotate(0deg)`, opacity: 0 },
          { opacity: 1, offset: 0.1 },
          { transform: `${c}translate(${dx * 0.62}px, ${dy * 0.62 + swirl}px) scale(0.92) rotate(${rot}deg)`, opacity: 1, offset: 0.68 },
          { transform: `${c}translate(${dx}px, ${dy}px) scale(0.1) rotate(${rot * 5}deg)`, opacity: 0.3 }
        ],
        { duration: rand(1900, 2700), easing: 'cubic-bezier(.45,0,.85,.55)' }
      ).onfinish = () => {
        chip.remove();
        read += Math.round(rand(8, 22));
        readEl.textContent = read;
        core.classList.remove('gulp');
        void core.offsetWidth;
        core.classList.add('gulp');
        if (story) keep(story, cx, cy);
        else dust(cx, cy, Math.random() < 0.5 ? '#ff4d8d' : '#8a90a6');
      };
    }
    // Tap the core for a burst of speed.
    core.addEventListener('click', () => {
      turboUntil = performance.now() + 2500;
      ds.classList.add('turbo');
      setTimeout(() => performance.now() >= turboUntil && ds.classList.remove('turbo'), 2600);
    });
    new IntersectionObserver((e) => (visible = e[0].isIntersecting), { threshold: 0.15 }).observe(ds);
    (function loop() {
      const turbo = performance.now() < turboUntil;
      if (visible && !holding && !document.hidden && !reduced) spawn();
      setTimeout(loop, turbo ? 110 : ds.matches(':hover') ? 210 : 330);
    })();
    if (reduced) KEEP.forEach((s) => keep(s, 0, 0));
  }

  /* ───────── Agent task: mission map ───────── */
  const ms = $('.mission');
  if (ms) {
    const TASKS = {
      flight: {
        label: 'Find a flight', short: 'Flight', icon: 'plane', ask: 'Find the cheapest flight to Lisbon on March 14',
        steps: [{ i: 'plane', t: 'TAP', v: '€89', best: true }, { i: 'plane', t: 'Ryanair', v: '€112' }, { i: 'plane', t: 'easyJet', v: '€134' }],
        merge: { i: 'layers', t: 'Compare 23 flights', short: 'Compare' },
        result: { big: '€89', line: 'TAP · 14 Mar · 07:40', sub: 'Open on your PC, ready to book.' }
      },
      inbox: {
        label: 'Sum up my inbox', short: 'Inbox', icon: 'mail', ask: 'Summarize my unread emails',
        steps: [{ i: 'work', t: 'Work', v: '9 new', best: true }, { i: 'bank', t: 'Bank', v: '2 new' }, { i: 'school', t: 'School', v: '3 new' }],
        merge: { i: 'layers', t: 'Read 14 emails', short: 'Read all' },
        result: { big: '3', line: 'emails need a reply today', sub: 'Summary sent to your phone.' }
      },
      invoice: {
        label: 'Get my invoice', short: 'Invoice', icon: 'file', ask: "Download last month's invoice",
        steps: [{ i: 'globe', t: 'Billing site', v: 'opened' }, { i: 'lock', t: 'Your login', v: 'signed in' }, { i: 'calendar', t: 'December', v: 'found', best: true }],
        merge: { i: 'download', t: 'Download PDF', short: 'Download' },
        result: { big: 'PDF', line: 'invoice-december.pdf', sub: 'Saved to your Downloads folder.' }
      }
    };
    const order = Object.keys(TASKS);
    const graph = $('.ms-graph', ms);
    const svg = $('svg', graph);
    const result = $('.ms-result', ms);
    const typed = $('.ms-typed', ms);
    const prompt = $('.ms-prompt', ms);
    const send = $('.ms-send', ms);
    const picks = $('.ms-picks', ms);
    const NS = 'http://www.w3.org/2000/svg';
    $('.ms-from', ms).innerHTML = ic('phone');
    picks.innerHTML = order.map((k) => `<button class="ms-pick" data-task="${k}">${ic(TASKS[k].icon)}<span class="full">${TASKS[k].label}</span><span class="short">${TASKS[k].short}</span></button>`).join('');

    let runId = 0;
    const guard = (id) => {
      if (id !== runId) throw new Error('cancelled');
    };
    const wait = async (ms2, id) => {
      await sleep(ms2);
      guard(id);
    };
    function clearGraph() {
      $$('.ms-node, .ms-core', graph).forEach((n) => n.remove());
      svg.innerHTML = '';
      graph.classList.remove('dim');
      result.classList.remove('show');
    }
    function line(a, b) {
      const p = document.createElementNS(NS, 'path');
      const mx = (a.x + b.x) / 2;
      p.setAttribute('d', `M ${a.x} ${a.y} C ${mx} ${a.y}, ${mx} ${b.y}, ${b.x} ${b.y}`);
      svg.append(p);
      const len = p.getTotalLength();
      p.style.strokeDasharray = len;
      p.style.strokeDashoffset = len;
      return p;
    }
    const draw = (p) => {
      void p.getBoundingClientRect();
      p.style.strokeDashoffset = 0;
    };
    function travel(p, dur = 700, backwards = false) {
      const dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('r', 3.2);
      dot.setAttribute('class', 'pk');
      svg.append(dot);
      const len = p.getTotalLength();
      const t0 = performance.now();
      (function step(t) {
        const k = Math.min(1, (t - t0) / dur);
        const pt = p.getPointAtLength((backwards ? 1 - k : k) * len);
        dot.setAttribute('cx', pt.x);
        dot.setAttribute('cy', pt.y);
        if (k < 1 && dot.isConnected) requestAnimationFrame(step);
        else dot.remove();
      })(t0);
    }
    function node(cls, html, pos) {
      const n = document.createElement('div');
      n.className = cls;
      n.innerHTML = html;
      n.style.left = `${pos.x}px`;
      n.style.top = `${pos.y}px`;
      graph.append(n);
      return n;
    }

    async function run(key, id) {
      const T = TASKS[key];
      $$('.ms-pick', ms).forEach((b) => b.classList.toggle('on', b.dataset.task === key));
      clearGraph();
      prompt.classList.remove('sent');
      typed.textContent = '';
      await wait(350, id);
      for (const ch of T.ask) {
        typed.textContent += ch;
        await wait(28, id);
      }
      await wait(250, id);
      send.classList.add('press');
      await wait(150, id);
      send.classList.remove('press');
      prompt.classList.add('sent');

      // Lay the plan out for the space we have.
      const W = graph.clientWidth, H = graph.clientHeight;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const narrow = W < 420;
      const P = {
        core: { x: W * (narrow ? 0.1 : 0.09), y: H * 0.5 },
        steps: [0.16, 0.5, 0.84].map((fy) => ({ x: W * (narrow ? 0.44 : 0.4), y: H * fy })),
        merge: { x: W * (narrow ? 0.84 : 0.74), y: H * 0.5 }
      };
      const core = node('ms-core', ic('bolt'), P.core);
      await wait(60, id);
      core.classList.add('on');
      await wait(420, id);

      const A = [], B = [], nodes = [];
      for (let k = 0; k < 3; k++) {
        const s = T.steps[k];
        A[k] = line(P.core, P.steps[k]);
        draw(A[k]);
        travel(A[k], 600);
        nodes[k] = node('ms-node', `${ic(s.i)}<span>${s.t}</span><em>${s.v}</em><u></u>`, P.steps[k]);
        await wait(140, id);
        nodes[k].classList.add('show');
      }
      // The agent works on all three; answers come back along the lines.
      for (let k = 0; k < 3; k++) {
        travel(A[k], 650);
        await wait(rand(520, 760), id);
        nodes[k].classList.add('ok');
        travel(A[k], 550, true);
      }
      await wait(300, id);
      const merge = node('ms-node', `${ic(T.merge.i)}<span>${narrow ? T.merge.short : T.merge.t}</span><u></u>`, P.merge);
      for (let k = 0; k < 3; k++) {
        B[k] = line(P.steps[k], P.merge);
        draw(B[k]);
        travel(B[k], 650);
        await wait(110, id);
      }
      merge.classList.add('show');
      for (let r = 0; r < 2; r++) {
        await wait(420, id);
        B.forEach((p) => travel(p, 520));
      }
      await wait(520, id);
      merge.classList.add('ok');
      const best = T.steps.findIndex((s) => s.best);
      nodes[best].classList.add('best');
      A[best].classList.add('best');
      B[best].classList.add('best');
      await wait(450, id);
      result.innerHTML = `<b>${T.result.big}</b><div><span>${T.result.line}</span><small>${T.result.sub}</small></div>`;
      graph.classList.add('dim');
      result.classList.add('show');
      await wait(4200, id);
    }
    async function loop(start) {
      const id = ++runId;
      let i = order.indexOf(start);
      try {
        for (;;) {
          await run(order[i], id);
          i = (i + 1) % order.length;
        }
      } catch {
        // a newer run took over
      }
    }
    let started = false;
    picks.addEventListener('click', (e) => {
      const b = e.target.closest('.ms-pick');
      if (!b) return;
      started = true;
      loop(b.dataset.task);
    });
    new IntersectionObserver((e) => {
      if (e[0].isIntersecting && !started) {
        started = true;
        loop(order[0]);
      }
    }, { threshold: 0.3 }).observe(ms);
  }
})();
