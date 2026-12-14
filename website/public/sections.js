(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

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
      t.textContent = `${TOPICS[name].em} ${name}`;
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
      const { em, c } = TOPICS[b.topic];
      const [imp, title, why] = b.story;
      const item = document.createElement('div');
      item.className = 'feed-item';
      item.style.setProperty('--c', imp === 'must' ? '#ff4d8d' : imp === 'useful' ? '#22e1ff' : '#8a90a6');
      item.innerHTML = `<div class="em" style="background:linear-gradient(135deg, ${c}40, ${c}10)">${em}</div>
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
        // One new story at a time, so the feed is readable.
        if (now - lastFeed > 1500 && now - b.lastPing > 7000) {
          lastFeed = now;
          b.lastPing = now;
          addToFeed(b);
        }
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
