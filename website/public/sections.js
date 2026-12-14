(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;


  const ICON = {
    AI: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/><path d="M12 9l1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/>',
    Tech: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    Movies: '<rect x="3" y="9" width="18" height="12" rx="2"/><path d="M3 9l17-4M7.5 8l2-4M13.5 6.5l2-4"/>',
    Sports: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5l4 2.9-1.5 4.6h-5L8 10.4z"/><path d="M12 3v4.5M21 10.5l-5 0M17.5 19.5l-3-4.5M6.5 19.5l3-4.5M3 10.5h5"/>',
    Music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    Gaming: '<path d="M6 8h12a4 4 0 0 1 4 4v1a4 4 0 0 1-7 2.6L14 14h-4l-1 1.6A4 4 0 0 1 2 13v-1a4 4 0 0 1 4-4z"/><path d="M7 11v3M5.5 12.5h3M16 12h.01M18 11h.01"/>',
    Space: '<path d="M12 2c3 2 5 6 5 10l-2 4H9l-2-4c0-4 2-8 5-10z"/><circle cx="12" cy="10" r="2"/><path d="M9 16l-3 4 4-1M15 16l3 4-4-1"/>',
    Health: '<path d="M20.8 6.6a5 5 0 0 0-8.8-2.1 5 5 0 0 0-8.8 2.1C2.4 11 12 20 12 20s9.6-9 8.8-13.4z"/><path d="M4 12h4l2-3 3 6 2-3h5"/>',
    Business: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    Crypto: '<circle cx="12" cy="12" r="9"/><path d="M9.5 8h4a2 2 0 0 1 0 4h-4h4.5a2 2 0 0 1 0 4H9.5zM9.5 8v8M11.5 6v2M11.5 16v2"/>',
    World: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    Africa: '<circle cx="12" cy="12" r="9"/><path d="M12 7a3 3 0 0 1 3 3c0 2.5-3 5-3 5s-3-2.5-3-5a3 3 0 0 1 3-3z"/>'
  };
  const icon = (name) => `<svg class="ticon" viewBox="0 0 24 24">${ICON[name]}</svg>`;

  /* ───────── News radar ───────── */
  const radar = $('.radar');
  if (radar) {
    const TOPICS = {
      AI: { em: '🤖', c: '#22e1ff', s: [['must', 'A new open model matches the top AI labs', 'Runs on one laptop GPU. Strong AI, fully private.'], ['useful', 'Your AI agent can now book appointments', 'Less time on hold, more time for you.']] },
      Tech: { em: '📱', c: '#8b5cff', s: [['useful', 'Phones get a week-long battery', 'Your next phone may charge twice a week.'], ['fyi', 'A foldable laptop goes on sale', 'Pricey for now, but a glimpse of what\'s next.']] },
      Movies: { em: '🎬', c: '#ff4d8d', s: [['useful', 'The sci-fi sequel finally gets a date', 'Tickets open Friday. Early shows sell out.'], ['fyi', 'Your favourite series is renewed', 'Season 3 starts filming next month.']] },
      Sports: { em: '⚽', c: '#3dffa2', s: [['must', 'Late winner turns the title race upside down', 'Your team is now 2 points from first.'], ['useful', 'Transfer window: three big moves confirmed', 'One of them plays in your position…']] },
      Music: { em: '🎧', c: '#8b5cff', s: [['fyi', 'Surprise album drops at midnight', 'Your favourite artist is on track 4.']] },
      Gaming: { em: '🎮', c: '#22e1ff', s: [['useful', 'The open-world hit is free this weekend', 'Your save carries over if you buy it.']] },
      Space: { em: '🚀', c: '#ffc23d', s: [['must', 'Giant rocket caught by its tower again', 'Cheaper launches, faster satellite internet.'], ['fyi', 'A new moon found around Saturn', 'Saturn now has more moons than any planet.']] },
      Health: { em: '🩺', c: '#ff4d8d', s: [['useful', 'A blood test spots 12 cancers early', 'Could be in normal check-ups within 3 years.']] },
      Business: { em: '📈', c: '#3dffa2', s: [['fyi', 'A 30-person startup raises $400M', 'AI agent tools are booming.']] },
      Crypto: { em: '🪙', c: '#ffc23d', s: [['fyi', 'Bitcoin swings 8% in a day', 'New rules in Europe spooked traders.']] },
      World: { em: '🌍', c: '#22e1ff', s: [['useful', '140 countries sign a climate deal', 'Expect new rules on cars and energy.']] },
      Africa: { em: '🌍', c: '#ffc23d', s: [['useful', 'New tech hub opens in Addis Ababa', '10,000 developers trained every year.']] }
    };
    const names = Object.keys(TOPICS);
    const selected = new Set(['AI', 'Sports', 'Space', 'Movies']);
    const tokens = {};
    const blips = [];
    const feed = $('.feed-list');
    const count = $('.feed-count');
    let shown = 0;

    names.forEach((name, i) => {
      const angle = (i / names.length) * 360;
      const rad = ((angle - 90) * Math.PI) / 180;
      const t = document.createElement('span');
      t.className = 'radar-token';
      t.innerHTML = `${icon(name)}${name}`;
      t.style.left = `${50 + Math.cos(rad) * 63}%`;
      t.style.top = `${50 + Math.sin(rad) * 63}%`;
      t.addEventListener('click', () => {
        selected.has(name) ? selected.delete(name) : selected.add(name);
        layout();
      });
      tokens[name] = { el: t, angle };
      radar.append(t);
    });

    function layout() {
      blips.splice(0).forEach((b) => b.el.remove());
      for (const name of names) {
        tokens[name].el.classList.toggle('on', selected.has(name));
        if (!selected.has(name)) continue;
        TOPICS[name].s.forEach((story, k) => {
          const angle = tokens[name].angle + (k ? 9 : -7) + (Math.random() * 6 - 3);
          const r = 0.25 + Math.random() * 0.4;
          const rad = ((angle - 90) * Math.PI) / 180;
          const el = document.createElement('i');
          el.className = `radar-blip${story[0] === 'must' ? ' must' : ''}`;
          el.style.left = `${50 + Math.cos(rad) * r * 50}%`;
          el.style.top = `${50 + Math.sin(rad) * r * 50}%`;
          radar.append(el);
          blips.push({ el, angle: ((angle % 360) + 360) % 360, topic: name, story, lastPing: 0 });
        });
      }
      if (!selected.size) {
        feed.innerHTML = '<p class="feed-empty">Your radar is off.<br>Tap a topic to start scanning ✨</p>';
        count.textContent = '0 stories';
        shown = 0;
      }
    }

    function addToFeed(b) {
      if (feed.querySelector('.feed-empty')) feed.innerHTML = '';
      // Skip a story that's already on screen.
      if ([...feed.querySelectorAll('h4')].some((h) => h.textContent === b.story[1])) return;
      const { c } = TOPICS[b.topic];
      const [imp, title, why] = b.story;
      const item = document.createElement('div');
      item.className = 'feed-item';
      item.style.setProperty('--c', imp === 'must' ? '#ff4d8d' : imp === 'useful' ? '#22e1ff' : '#8a90a6');
      item.style.setProperty('--c2', c);
      item.innerHTML = `<div class="em">${icon(b.topic)}</div>
        <div><div class="meta">${imp === 'must' ? '🔥 Must know' : imp === 'useful' ? '📌 Useful' : '💤 FYI'}<span>· ${b.topic}</span></div><h4>${title}</h4><p>${why}</p></div>`;
      feed.prepend(item);
      [...feed.children].forEach((el, i) => {
        el.classList.toggle('old', i === 2);
        el.classList.toggle('older', i === 3);
        if (i > 3) el.remove();
      });
      shown++;
      count.textContent = `${shown} ${shown === 1 ? 'story' : 'stories'}`;
    }

    // Read the sweep angle from the CSS animation (4s per turn) and ping blips it passes.
    const sweep = $('.radar-sweep');
    let prev = 0;
    let lastFeed = 0;
    function tick(now) {
      requestAnimationFrame(tick);
      const anim = sweep.getAnimations()[0];
      if (!anim) return;
      const angle = ((anim.currentTime % 4000) / 4000) * 360;
      for (const b of blips) {
        const crossed = prev <= angle ? b.angle > prev && b.angle <= angle : b.angle > prev || b.angle <= angle;
        if (!crossed) continue;
        b.el.classList.add('ping');
        setTimeout(() => b.el.classList.remove('ping'), 900);
      }
      prev = angle;
    }
    layout();
    // Start with two stories already written, so the feed never looks empty.
    [...blips].reverse().filter((b, i, all) => all.findIndex((x) => x.topic === b.topic) === i).slice(0, 2).forEach((b) => {
      b.lastPing = performance.now();
      addToFeed(b);
    });
    if (!reduced) requestAnimationFrame(tick);

    // Countdown to the next scan. It starts over whenever the radar scrolls out of view.
    const core = $('.radar-core');
    const PERIOD = 15;
    core.innerHTML = `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" pathLength="100" stroke-dasharray="100" stroke-dashoffset="0"/></svg><b>00:${PERIOD}</b><span>next scan</span>`;
    const clock = $('b', core);
    const label = $('span', core);
    const ring = $('circle', core);
    let left = PERIOD;
    let timer = null;
    const show = () => {
      clock.textContent = `00:${String(left).padStart(2, '0')}`;
      ring.style.strokeDashoffset = String(100 - (left / PERIOD) * 100);
    };
    function scan() {
      core.classList.add('scanning');
      radar.classList.add('burst');
      clock.textContent = 'SCAN';
      label.textContent = 'reading sites';
      // Two fresh stories from the topics you picked.
      const fresh = blips.filter((b) => ![...feed.querySelectorAll('h4')].some((h) => h.textContent === b.story[1]));
      const pool = fresh.length ? fresh : blips;
      pool.sort(() => Math.random() - 0.5).slice(0, 2).forEach((b, i) => setTimeout(() => addToFeed(b), 300 + i * 500));
      setTimeout(() => {
        core.classList.remove('scanning');
        radar.classList.remove('burst');
        label.textContent = 'next scan';
        left = PERIOD;
        show();
      }, 1400);
    }
    const startClock = () => {
      clearInterval(timer);
      left = PERIOD;
      ring.style.transition = 'none';
      show();
      void ring.getBoundingClientRect();
      ring.style.transition = '';
      timer = setInterval(() => {
        if (core.classList.contains('scanning')) return;
        left -= 1;
        show();
        if (left <= 0) scan();
      }, 1000);
    };
    new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) startClock();
      else {
        clearInterval(timer);
        left = PERIOD;
        show();
      }
    }, { threshold: 0.2 }).observe(radar);
  }

  /* ───────── Remote control scene ───────── */
  const rc = $('.rc');
  if (rc) {
    const screen = $('.rc-screen', rc);
    const cursor = $('.rc-cursor', rc);
    const mirror = $('.rc-mirror', rc);
    const finger = $('.rc-finger', rc);
    const beam = $('.rc-beam', rc);
    const menu = $('.rc-menu', rc);
    const list = $('.rc-list', rc);
    const chips = $$('.rc-gestures span', rc);
    let run = 0;

    const clone = document.createElement('div');
    mirror.append(clone);
    function syncMirror() {
      clone.innerHTML = screen.innerHTML;
      $$('.rc-cursor', clone).forEach((n) => n.remove());
      clone.style.width = `${screen.clientWidth}px`;
      clone.style.height = `${screen.clientHeight}px`;
      clone.style.transform = `scale(${mirror.clientWidth / screen.clientWidth})`;
    }
    setInterval(syncMirror, 250);

    // Position helpers: percentages inside the PC screen, mapped onto the phone mirror.
    const pctOf = (el, dx = 0.5, dy = 0.5) => {
      const s = screen.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { x: ((r.left - s.left + r.width * dx) / s.width) * 100, y: ((r.top - s.top + r.height * dy) / s.height) * 100 };
    };
    const fingerTo = (p) => {
      const ms = mirror.getBoundingClientRect();
      const ps = mirror.parentElement.getBoundingClientRect();
      finger.style.left = `${ms.left - ps.left + (p.x / 100) * ms.width}px`;
      finger.style.top = `${ms.top - ps.top + (p.y / 100) * ms.height}px`;
    };
    const ripple = (p) => {
      const r = document.createElement('div');
      r.className = 'rc-ripple';
      r.style.left = `${p.x}%`;
      r.style.top = `${p.y}%`;
      screen.append(r);
      setTimeout(() => r.remove(), 650);
    };
    const fire = async () => {
      beam.classList.add('fire');
      await sleep(550);
      beam.classList.remove('fire');
    };
    const guard = (id) => {
      if (id !== run) throw new Error('stop');
    };
    const moveCursor = async (p, id) => {
      cursor.style.left = `${p.x}%`;
      cursor.style.top = `${p.y}%`;
      await sleep(820);
      guard(id);
    };
    const setChip = (g) => chips.forEach((c) => c.classList.toggle('on', c.dataset.g === g));

    const GESTURES = {
      async tap(id) {
        const play = $('.rc-play', screen);
        const p = pctOf(play);
        fingerTo(p);
        finger.classList.add('show');
        await sleep(600); guard(id);
        await fire(); guard(id);
        await moveCursor(p, id);
        ripple(p);
        play.classList.add('press');
        await sleep(160);
        play.classList.remove('press');
        rc.classList.toggle('playing');
        play.textContent = rc.classList.contains('playing') ? '❚❚' : '▶';
        finger.classList.remove('show');
        await sleep(1400); guard(id);
      },
      async swipe(id) {
        const p = pctOf($('.rc-tracks', screen), 0.5, 0.8);
        fingerTo(p);
        finger.classList.add('show');
        await sleep(400); guard(id);
        fingerTo({ x: p.x, y: p.y - 16 });
        await fire(); guard(id);
        await moveCursor({ x: p.x, y: p.y - 8 }, id);
        const down = list.style.transform !== 'translateY(-34%)';
        list.style.transform = down ? 'translateY(-34%)' : 'translateY(0)';
        finger.classList.remove('show');
        await sleep(1400); guard(id);
      },
      async hold(id) {
        const rows = $$('.rc-tr', screen);
        const row = rows[2];
        const p = pctOf(row, 0.35);
        fingerTo(p);
        finger.classList.add('show', 'hold');
        await sleep(900); guard(id);
        await fire(); guard(id);
        await moveCursor(p, id);
        rows.forEach((r) => r.classList.remove('hl'));
        row.classList.add('hl');
        menu.style.left = `${p.x + 1}%`;
        menu.style.top = `${p.y + 2}%`;
        menu.classList.add('show');
        finger.classList.remove('show', 'hold');
        await sleep(1800); guard(id);
        menu.classList.remove('show');
        row.classList.remove('hl');
      },
      async type(id) {
        const box = $('.rc-search', screen);
        const p = pctOf(box, 0.2);
        fingerTo(p);
        finger.classList.add('show');
        await sleep(500); guard(id);
        await fire(); guard(id);
        await moveCursor(p, id);
        ripple(p);
        finger.classList.remove('show');
        box.classList.add('focus');
        const typed = $('.rc-typed', screen);
        typed.textContent = '';
        for (const ch of 'rainy jazz for coding') {
          typed.textContent += ch;
          await sleep(55); guard(id);
        }
        await sleep(1200); guard(id);
        typed.textContent = '';
        box.classList.remove('focus');
      }
    };

    async function loop(start) {
      const id = ++run;
      const order = ['tap', 'swipe', 'hold', 'type'];
      let i = order.indexOf(start);
      try {
        for (;;) {
          setChip(order[i]);
          await GESTURES[order[i]](id);
          i = (i + 1) % order.length;
        }
      } catch {
        // replaced by a newer run
      }
    }
    chips.forEach((c) => {
      c.addEventListener('mouseenter', () => loop(c.dataset.g));
      c.addEventListener('click', () => loop(c.dataset.g));
    });
    new IntersectionObserver((e, obs) => {
      if (e[0].isIntersecting) {
        obs.disconnect();
        loop('tap');
      }
    }, { threshold: 0.3 }).observe(rc);
  }

  /* ───────── Security fortress ───────── */
  const fort = $('.fort');
  if (fort) {
    const CASES = {
      site: { who: 'A random website', icon: '🕸️', ring: 'r3', verdict: 'Blocked at the outer wall: web pages are not allowed to talk to Pocket PC.' },
      wifi: { who: 'Someone on your Wi-Fi', icon: '📡', ring: 'r2', verdict: 'Blocked: Pocket PC only answers this PC and your private tunnel.' },
      key: { who: 'Wrong key', icon: '🗝️', ring: 'r1', verdict: 'Blocked at the core: every request needs your secret key.' },
      you: { who: 'Your phone', icon: '📱', ring: null, verdict: 'Welcome back: right key, encrypted tunnel, straight through.' }
    };
    const sec = fort.closest('.sim') || fort.parentElement;
    const btns = $$('.sim-picks .mode-btn', sec);
    const attacker = $('.fort-attacker', fort);
    const packet = $('.fort-packet', fort);
    const core = $('.fort-core', fort);
    const verdict = $('.fort-verdict', fort);
    const rings = { r1: $('.r1', fort), r2: $('.r2', fort), r3: $('.r3', fort) };
    let auto = true;
    let busy = 0;
    const centerOf = (el) => {
      const f = fort.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { x: r.left - f.left + r.width / 2, y: r.top - f.top + r.height / 2, r: r.width / 2 };
    };
    function sparks(x, y) {
      for (let i = 0; i < 12; i++) {
        const s = document.createElement('i');
        s.className = 'fort-spark';
        s.style.left = `${x}px`;
        s.style.top = `${y}px`;
        fort.append(s);
        const a = Math.random() * Math.PI * 2;
        const d = 20 + Math.random() * 40;
        s.animate([{ transform: 'translate(0,0)', opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px)`, opacity: 0 }], { duration: 600 + Math.random() * 300, easing: 'ease-out' }).onfinish = () => s.remove();
      }
    }
    async function attempt(kind) {
      const id = ++busy;
      const c = CASES[kind];
      btns.forEach((b) => b.classList.toggle('on', b.dataset.case === kind));
      Object.values(rings).forEach((r) => r.classList.remove('hit', 'pass'));
      core.classList.remove('welcome');
      $('.fa-icon', attacker).textContent = c.icon;
      $('.fa-name', attacker).textContent = c.who;
      attacker.classList.toggle('friend', !c.ring);
      packet.classList.toggle('friend', !c.ring);
      verdict.textContent = '';
      verdict.className = 'fort-verdict';
      const A = centerOf($('.fa-icon', attacker));
      const C = centerOf(core);
      const dx = C.x - A.x, dy = C.y - A.y;
      const len = Math.hypot(dx, dy);
      const stopR = c.ring ? centerOf(rings[c.ring]).r : 0;
      const end = { x: C.x - (dx / len) * stopR, y: C.y - (dy / len) * stopR };
      const anim = packet.animate(
        [{ left: `${A.x}px`, top: `${A.y}px`, opacity: 0 }, { opacity: 1, offset: 0.15 }, { left: `${end.x}px`, top: `${end.y}px`, opacity: 1 }],
        { duration: c.ring ? 900 : 1300, easing: 'cubic-bezier(.5,0,.8,.6)', fill: 'forwards' }
      );
      if (!c.ring) {
        // Light up each wall as the friendly packet passes through it.
        ['r3', 'r2', 'r1'].forEach((r, i) => setTimeout(() => id === busy && rings[r].classList.add('pass'), 420 + i * 260));
      }
      await anim.finished;
      if (id !== busy) return;
      if (c.ring) {
        rings[c.ring].classList.add('hit');
        sparks(end.x, end.y);
        packet.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(2.5)' }], { duration: 300, fill: 'forwards' });
      } else {
        core.classList.add('welcome');
        packet.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
      }
      verdict.textContent = (c.ring ? '✗ ' : '✓ ') + c.verdict;
      verdict.classList.add(c.ring ? 'bad' : 'good');
    }
    btns.forEach((b) => b.addEventListener('click', () => {
      auto = false;
      attempt(b.dataset.case);
    }));
    const order = ['site', 'wifi', 'key', 'you'];
    let k = 0;
    new IntersectionObserver((entries, obs) => {
      if (!entries[0].isIntersecting) return;
      obs.disconnect();
      attempt(order[0]);
      setInterval(() => auto && attempt(order[(k = (k + 1) % order.length)]), 3600);
    }, { threshold: 0.4 }).observe(fort);
  }

  /* ───────── AI Briefing: zoom lens explains the story ───────── */
  const zoom = $('.zoom-stage');
  if (zoom) {
    const screen = $('.zoom-screen', zoom);
    const lens = $('.zoom-lens', zoom);
    const focus = $('.zoom-focus', zoom);
    const note = $('.zoom-text', zoom);
    const path = $('.zoom-link path', zoom);
    const IMG_RATIO = 1950 / 900;
    const Z = 3;
    // Spots on the story screenshot (fractions of the image) and what the AI says about each.
    const SPOTS = [
      { x: 0.2, y: 0.483, say: "🔥 I ranked this one MUST KNOW: it changes the AI tools you use every day." },
      { x: 0.42, y: 0.56, say: "📰 I rewrote the headline in plain words, so you get it in one glance." },
      { x: 0.5, y: 0.756, say: "💡 This is the part I write just for you: why it matters to you, not just what happened." },
      { x: 0.78, y: 0.835, say: "👆 Save it, ask me to explain more, or open the original article." }
    ];
    let i = 0;
    let typing = 0;
    async function show(spot) {
      const st = zoom.getBoundingClientRect();
      const sc = screen.getBoundingClientRect();
      const w = sc.width;
      const imgH = w * IMG_RATIO;
      const px = sc.left - st.left + spot.x * w;
      const py = sc.top - st.top + spot.y * imgH;
      focus.style.left = `${px - (sc.left - st.left) + 7}px`;
      focus.style.top = `${py - (sc.top - st.top) + 7}px`;
      const lr = lens.getBoundingClientRect();
      const half = lr.width / 2;
      lens.style.backgroundImage = 'url(/img/zoom-story.webp)';
      lens.style.backgroundSize = `${w * Z}px auto`;
      lens.style.backgroundPosition = `${half - spot.x * w * Z}px ${half - spot.y * imgH * Z}px`;
      const lx = lr.left - st.left + half;
      const ly = lr.top - st.top + half;
      const lensEdgeX = lx - half * 0.98;
      path.setAttribute('d', `M ${px} ${py} C ${px + 50} ${py}, ${lensEdgeX - 50} ${ly}, ${lensEdgeX} ${ly}`);
      const id = ++typing;
      note.textContent = '';
      await sleep(700);
      for (const ch of spot.say) {
        if (id !== typing) return;
        note.textContent += ch;
        await sleep(22);
      }
    }
    let started = false;
    new IntersectionObserver((e) => {
      if (!e[0].isIntersecting || started) return;
      started = true;
      show(SPOTS[0]);
      setInterval(() => show(SPOTS[(i = (i + 1) % SPOTS.length)]), 4600);
    }, { threshold: 0.3 }).observe(zoom);
    addEventListener('resize', () => show(SPOTS[i]));
  }

  /* ───────── Agent task: chat + live steps ───────── */
  const task = $('.task-stage');
  if (task) {
    const typed = $('.tc-typed', task);
    const send = $('.tc-send', task);
    const me = $('.tc-msg.me', task);
    const ai = $('.tc-msg.ai', task);
    const mind = $('.task-mind', task);
    const steps = $$('.tm-steps li', task);
    const rows = $$('.tm-rows b', task);
    const ASK = 'Find the cheapest flight to Lisbon on March 14';
    async function cycle() {
      for (;;) {
        me.classList.remove('show');
        ai.classList.remove('show');
        mind.classList.remove('busy', 'done');
        steps.forEach((s) => s.classList.remove('run', 'ok'));
        rows.forEach((r) => r.classList.remove('scan', 'best'));
        typed.textContent = '';
        await sleep(700);
        for (const ch of ASK) {
          typed.textContent += ch;
          await sleep(38);
        }
        await sleep(300);
        send.classList.add('press');
        await sleep(150);
        send.classList.remove('press');
        me.textContent = ASK;
        typed.textContent = '';
        me.classList.add('show');
        mind.classList.add('busy');
        for (let k = 0; k < steps.length; k++) {
          steps[k].classList.add('run');
          const scanning = k === 1 || k === 2;
          for (let t = 0; t < (scanning ? 6 : 3); t++) {
            if (scanning) rows.forEach((r, n) => r.classList.toggle('scan', n === t % rows.length));
            await sleep(220);
          }
          steps[k].classList.replace('run', 'ok');
        }
        rows.forEach((r) => r.classList.remove('scan'));
        rows[1].classList.add('best');
        mind.classList.replace('busy', 'done');
        await sleep(400);
        ai.classList.add('show');
        await sleep(3800);
      }
    }
    let started = false;
    new IntersectionObserver((e) => {
      if (e[0].isIntersecting && !started) {
        started = true;
        cycle();
      }
    }, { threshold: 0.3 }).observe(task);
  }

  /* ───────── FAQ accordion ───────── */
  $$('.qa').forEach((qa) => {
    $('.qa-q', qa).addEventListener('click', () => {
      const open = !qa.classList.contains('open');
      $$('.qa').forEach((other) => {
        other.classList.remove('open');
        $('.qa-q', other).setAttribute('aria-expanded', 'false');
      });
      if (open) {
        qa.classList.add('open');
        $('.qa-q', qa).setAttribute('aria-expanded', 'true');
      }
    });
  });
})();
