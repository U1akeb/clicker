const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ───── Scroll progress + decrypting statement ───── */
const progress = $('.progress');
const statement = $('.statement');
const GLYPHS = '01<>/{}[]#%&*+=?▚▞░▒';
let decryptState = null;
if (statement) {
  const text = statement.textContent.trim().replace(/\s+/g, ' ');
  const hl = new Set((statement.dataset.highlight || '').split(','));
  statement.textContent = '';
  const spans = [];
  text.split(' ').forEach((word, wi, all) => {
    const w = document.createElement('span');
    w.className = `w${hl.has(word.replace(/[.,]/g, '')) ? ' hl' : ''}`;
    for (const ch of word) {
      const c = document.createElement('span');
      c.className = 'ch';
      c.dataset.ch = ch;
      c.textContent = GLYPHS[(Math.random() * GLYPHS.length) | 0];
      w.append(c);
      spans.push(c);
    }
    statement.append(w);
    if (wi < all.length - 1) statement.append(' ');
  });
  decryptState = { spans, solved: 0 };
  // Unsolved letters keep flickering like live ciphertext.
  setInterval(() => {
    for (let i = decryptState.solved; i < spans.length; i++) {
      if (Math.random() < 0.3) spans[i].textContent = GLYPHS[(Math.random() * GLYPHS.length) | 0];
    }
  }, 90);
}
function onScroll() {
  const max = document.documentElement.scrollHeight - innerHeight;
  if (progress) progress.style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
  if (decryptState) {
    const r = statement.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (innerHeight * 0.9 - r.top) / (r.height + innerHeight * 0.4)));
    const target = Math.round(p * decryptState.spans.length);
    decryptState.spans.forEach((c, i) => {
      const solved = i < target;
      c.classList.toggle('ok', solved);
      if (solved) c.textContent = c.dataset.ch;
    });
    decryptState.solved = target;
  }
}
addEventListener('scroll', onScroll, { passive: true });
onScroll();

/* ───── Neon cursor, click ripples, magnetic buttons ───── */
if (finePointer && !reduced) {
  const ring = document.createElement('div');
  ring.className = 'cursor-ring';
  const dot = document.createElement('div');
  dot.className = 'cursor-dot';
  document.body.append(ring, dot);
  let mx = innerWidth / 2, my = innerHeight / 2, rx = mx, ry = my;
  addEventListener('mousemove', (e) => {
    mx = e.clientX;
    my = e.clientY;
    document.body.classList.add('has-cursor');
    dot.style.transform = `translate(${mx}px, ${my}px)`;
    document.body.classList.toggle('cursor-hover', !!e.target.closest('a, button, .timeline li, .layer-item, .topics span, .mode-btn, .ph-live, .tile'));
  });
  document.addEventListener('mouseleave', () => document.body.classList.remove('has-cursor'));
  (function follow() {
    rx += (mx - rx) * 0.18;
    ry += (my - ry) * 0.18;
    ring.style.transform = `translate(${rx}px, ${ry}px)`;
    requestAnimationFrame(follow);
  })();
  addEventListener('mousedown', (e) => {
    const r = document.createElement('div');
    r.className = 'click-ripple';
    r.style.left = `${e.clientX}px`;
    r.style.top = `${e.clientY}px`;
    document.body.append(r);
    setTimeout(() => r.remove(), 650);
  });
  $$('.btn').forEach((b) => {
    b.addEventListener('mousemove', (e) => {
      const r = b.getBoundingClientRect();
      b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.18}px, ${(e.clientY - r.top - r.height / 2) * 0.28}px)`;
    });
    b.addEventListener('mouseleave', () => (b.style.transform = ''));
  });
}

/* ───── Spotlight cards ───── */
$$('.card').forEach((c) =>
  c.addEventListener('mousemove', (e) => {
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${e.clientX - r.left}px`);
    c.style.setProperty('--my', `${e.clientY - r.top}px`);
  })
);

/* ───── Rotating word ───── */
const swap = $('.swap');
if (swap) {
  const list = swap.dataset.words.split('|');
  let i = 0;
  const chars = '▚▞▖▗▘▝#*+<>/';
  setInterval(async () => {
    i = (i + 1) % list.length;
    const target = list[i];
    for (let f = 0; f <= 10; f++) {
      swap.textContent = target
        .split('')
        .map((ch, k) => (k < (f / 10) * target.length || ch === ' ' ? ch : chars[(Math.random() * chars.length) | 0]))
        .join('');
      await sleep(35);
    }
    swap.textContent = target;
  }, 2600);
}

/* ───── Phone tilt ───── */
const hero = $('.hero');
const heroPhone = $('.phone-stage .phone');
if (hero && heroPhone && finePointer && !reduced) {
  hero.addEventListener('mousemove', (e) => {
    const r = hero.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    heroPhone.style.transform = `rotateY(${x * 22}deg) rotateX(${-y * 16}deg) translateZ(20px)`;
  });
  hero.addEventListener('mouseleave', () => (heroPhone.style.transform = ''));
}

/* ───── Play the day ───── */
const day = $('#day');
if (day) {
  const screen = $('.pc-screen', day);
  const cursor = $('.pc-cursor', day);
  const caption = $('.day-caption', day);
  const steps = $$('.timeline li', day);
  const pages = {
    desktop: $('.pc-desktop', day),
    flights: $('.pc-flights', day),
    code: $('.pc-code', day)
  };
  const codeWin = $('.code-win', day);
  const views = Object.fromEntries($$('.ph-view', day).map((v) => [v.dataset.view, v]));
  const notif = $('.ph-notif', day);
  const badge = $('.pc-badge', day);
  let run = 0;
  let mode = 'watch';

  const alive = (id) => id === run;
  const wait = async (id, ms) => {
    await sleep(ms);
    if (!alive(id)) throw new Error('cancelled');
  };
  const showPage = (name) => Object.entries(pages).forEach(([k, el]) => el.classList.toggle('show', k === name));
  const showView = (name) => Object.entries(views).forEach(([k, el]) => el.classList.toggle('show', k === name));
  const say = (html) => (caption.innerHTML = html);
  const posOf = (el, dx = 0.5, dy = 0.5) => {
    const s = screen.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: ((r.left - s.left + r.width * dx) / s.width) * 100, y: ((r.top - s.top + r.height * dy) / s.height) * 100 };
  };
  const moveTo = async (id, p, ms = 950) => {
    cursor.style.left = `${p.x}%`;
    cursor.style.top = `${p.y}%`;
    await wait(id, ms);
  };
  const ripple = (p) => {
    const r = document.createElement('div');
    r.className = 'pc-ripple';
    r.style.left = `${p.x}%`;
    r.style.top = `${p.y}%`;
    screen.append(r);
    setTimeout(() => r.remove(), 650);
  };
  const click = async (id, el, dx, dy) => {
    const p = posOf(el, dx, dy);
    await moveTo(id, p);
    ripple(p);
    el.classList.add('press');
    await wait(id, 160);
    el.classList.remove('press');
  };
  const typeInto = async (id, el, text, speed = 55) => {
    el.textContent = '';
    for (const ch of text) {
      el.textContent += ch;
      await wait(id, speed);
    }
  };
  const showCards = async (id, view) => {
    const cards = $$('.ph-card', view);
    cards.forEach((c) => c.classList.remove('show'));
    for (const c of cards) {
      await wait(id, 260);
      c.classList.add('show');
    }
  };
  const notify = async (id, title, text) => {
    $('b', notif).textContent = title;
    $('span', notif).textContent = text;
    notif.classList.add('show');
    await wait(id, 2000);
    notif.classList.remove('show');
  };
  function resetScene() {
    $$('.fl-row', day).forEach((r) => r.classList.remove('show', 'best'));
    $('.fl-typed', day).textContent = '';
    $('.fl-input', day).classList.remove('focus');
    $$('.ph-msg', day).forEach((m) => m.classList.remove('show'));
    $('.ph-input .typed', day).textContent = '';
    codeWin.classList.remove('show');
    $('.code-win .term', day).classList.remove('open');
    $('.code-win .term', day).textContent = '';
    badge.classList.remove('show');
    notif.classList.remove('show');
  }

  const scenes = [
    async (id) => {
      say('<b>08:00</b> · Your morning briefing lands on your phone.');
      showPage('desktop');
      showView('brief');
      $$('.ph-card', views.brief).forEach((c) => c.classList.remove('show'));
      await moveTo(id, { x: 78, y: 76 }, 200);
      await wait(id, 500);
      await notify(id, 'Morning briefing', '3 must-know stories about AI');
      await showCards(id, views.brief);
      await wait(id, 2600);
    },
    async (id) => {
      say('<b>09:12</b> · "Find me the cheapest flight to Lisbon." Your AI does it <b>on your PC</b>.');
      showView('chat');
      showPage('desktop');
      await typeInto(id, $('.ph-input .typed', day), 'Cheapest flight to Lisbon, Mar 14?', 38);
      await wait(id, 300);
      $('.ph-input .typed', day).textContent = '';
      $('.ph-msg.me', day).classList.add('show');
      await wait(id, 500);
      $('.ph-msg.work', day).classList.add('show');
      badge.classList.add('show');
      showPage('flights');
      await wait(id, 700);
      const input = $('.fl-input', day);
      await click(id, input, 0.3);
      input.classList.add('focus');
      await typeInto(id, $('.fl-typed', day), 'Lisbon · 14 March', 65);
      await click(id, $('.fl-btn', day));
      const rows = $$('.fl-row', day);
      for (const r of rows) {
        await wait(id, 280);
        r.classList.add('show');
      }
      await moveTo(id, posOf(rows[1], 0.8));
      rows[1].classList.add('best');
      ripple(posOf(rows[1], 0.8));
      await wait(id, 700);
      $('.ph-msg.work', day).classList.remove('show');
      $('.ph-msg.ai', day).classList.add('show');
      badge.classList.remove('show');
      await wait(id, 3000);
    },
    async (id) => {
      say('<b>13:40</b> · On the bus? Open VS Code on your PC with one tap.');
      showView('apps');
      showPage('desktop');
      await wait(id, 900);
      const vs = $('.ph-app[data-app="code"]', day);
      vs.classList.add('press');
      const tap = document.createElement('div');
      tap.className = 'ph-tap';
      const pr = vs.getBoundingClientRect();
      const phr = $('.ph', day).getBoundingClientRect();
      tap.style.left = `${pr.left - phr.left + pr.width / 2}px`;
      tap.style.top = `${pr.top - phr.top + pr.height / 2}px`;
      $('.ph', day).append(tap);
      setTimeout(() => tap.remove(), 650);
      await wait(id, 250);
      vs.classList.remove('press');
      showPage('code');
      codeWin.classList.add('show');
      await wait(id, 2600);
    },
    async (id) => {
      say('<b>17:05</b> · Tap the live view on your phone → <b>a real click on your PC</b>.');
      showPage('code');
      codeWin.classList.add('show');
      showView('live');
      await wait(id, 1200);
      const run = $('.code-win .run', day);
      phoneTapAt(posOf(run));
      await click(id, run);
      const term = $('.code-win .term', day);
      term.classList.add('open');
      await wait(id, 400);
      await typeInto(id, term, '✓ 42 tests passed · deployed', 30);
      await wait(id, 2400);
    },
    async (id) => {
      say('<b>20:00</b> · Evening briefing. Only what\'s new since this morning.');
      showView('brief');
      showPage('desktop');
      $('.ph-title', views.brief).textContent = 'Evening briefing';
      await notify(id, 'Evening briefing', '5 new stories · 1 must-know');
      await showCards(id, views.brief);
      $('.ph-title', views.brief).textContent = 'Morning briefing';
      await wait(id, 2400);
    }
  ];

  // Mirror the PC screen inside the phone's live view.
  const live = $('.ph-live', day);
  const mirror = $('.mirror', live);
  function refreshMirror() {
    mirror.innerHTML = screen.innerHTML;
    $$('.pc-cursor, .pc-ripple, .pc-badge', mirror).forEach((n) => n.remove());
    const scale = live.clientWidth / screen.clientWidth;
    mirror.style.width = `${screen.clientWidth}px`;
    mirror.style.height = `${screen.clientHeight}px`;
    mirror.style.transform = `scale(${scale})`;
  }
  setInterval(() => views.live.classList.contains('show') && refreshMirror(), 400);
  function phoneTapAt(p) {
    const lr = live.getBoundingClientRect();
    const phr = $('.ph', day).getBoundingClientRect();
    const tap = document.createElement('div');
    tap.className = 'ph-tap';
    tap.style.left = `${lr.left - phr.left + (p.x / 100) * lr.width}px`;
    tap.style.top = `${lr.top - phr.top + (p.y / 100) * lr.height}px`;
    $('.ph', day).append(tap);
    setTimeout(() => tap.remove(), 650);
  }
  // "Your turn": tap the phone's live view to click on the PC.
  live.addEventListener('click', async (e) => {
    if (mode !== 'try') return;
    const lr = live.getBoundingClientRect();
    const p = { x: ((e.clientX - lr.left) / lr.width) * 100, y: ((e.clientY - lr.top) / lr.height) * 100 };
    phoneTapAt(p);
    cursor.style.left = `${p.x}%`;
    cursor.style.top = `${p.y}%`;
    await sleep(700);
    ripple(p);
    const sr = screen.getBoundingClientRect();
    const hit = document.elementFromPoint(sr.left + (p.x / 100) * sr.width, sr.top + (p.y / 100) * sr.height);
    const row = hit?.closest('.fl-row');
    if (row) {
      $$('.fl-row', day).forEach((r) => r.classList.remove('best'));
      row.classList.add('best');
      say(`You picked <b>${row.querySelector('.price').textContent}</b>. That was a real click, made from the phone.`);
    } else if (hit?.closest('.fl-btn')) {
      $$('.fl-row', day).forEach((r, i) => setTimeout(() => r.classList.add('show'), i * 200));
      say('Search clicked from your phone. Now tap a flight.');
    } else {
      say('Click! Try tapping the <b>Search</b> button or a flight in the phone\'s live view.');
    }
  });

  async function play(from = 0) {
    const id = ++run;
    resetScene();
    try {
      for (let i = from; ; i = (i + 1) % scenes.length) {
        steps.forEach((s, k) => s.classList.toggle('on', k === i));
        const bar = $('.bar', steps[i]);
        $$('.bar', day).forEach((b) => (b.style.transition = 'none', b.style.transform = 'scaleX(0)'));
        void bar.offsetWidth;
        bar.style.transition = 'transform 9s linear';
        bar.style.transform = 'scaleX(1)';
        resetScene();
        await scenes[i](id);
      }
    } catch {
      // A newer run took over.
    }
  }
  function tryMode() {
    run++;
    mode = 'try';
    resetScene();
    steps.forEach((s) => s.classList.remove('on'));
    $$('.bar', day).forEach((b) => (b.style.transition = 'none', b.style.transform = 'scaleX(0)'));
    showPage('flights');
    $('.fl-typed', day).textContent = 'Lisbon · 14 March';
    showView('live');
    refreshMirror();
    say('<b>You\'re in control:</b> tap inside the phone\'s live view. Your tap becomes a click on the PC.');
  }
  steps.forEach((s, i) => s.addEventListener('click', () => {
    mode = 'watch';
    $$('.mode-btn', day).forEach((b) => b.classList.toggle('on', b.dataset.mode === 'watch'));
    play(i);
  }));
  $$('.mode-btn', day).forEach((b) =>
    b.addEventListener('click', () => {
      $$('.mode-btn', day).forEach((x) => x.classList.toggle('on', x === b));
      if (b.dataset.mode === 'try') tryMode();
      else {
        mode = 'watch';
        play(0);
      }
    })
  );
  // Start when the demo scrolls into view.
  new IntersectionObserver((entries, obs) => {
    if (entries[0].isIntersecting) {
      obs.disconnect();
      play(0);
    }
  }, { threshold: 0.3 }).observe(day);
}

/* ───── Briefing deck ───── */
const deck = $('.deck');
if (deck) {
  const STORIES = {
    AI: ['🤖', 'must', 'A new open model matches the top AI labs', 'It runs on a single laptop GPU and is free to use.', 'You can now run strong AI privately, on your own PC.'],
    Tech: ['📱', 'useful', 'Phones get a week-long battery', 'New silicon-carbon batteries are arriving this spring.', 'Your next phone may only need charging twice a week.'],
    'Movies & TV': ['🎬', 'useful', 'The sci-fi sequel everyone waited for gets a date', 'The first trailer dropped this morning, with 40M views.', 'Tickets open Friday. Early showings sell out fast.'],
    Sports: ['⚽', 'must', 'Late winner sends the league into chaos', 'A stoppage-time goal changes the title race.', 'Your team is now 2 points from first place.'],
    Music: ['🎧', 'fyi', 'Surprise album at midnight', '12 tracks, already #1 in 40 countries.', 'Your favourite artist features on track 4.'],
    Gaming: ['🎮', 'useful', 'The open-world hit is free this weekend', 'Play the full game until Sunday night.', 'Your saves carry over if you buy it later.'],
    'Science & Space': ['🚀', 'must', 'Rocket lands on its tower again', 'The giant booster was caught on its second try.', 'Cheaper launches mean faster satellite internet.'],
    Health: ['🩺', 'useful', 'A blood test that spots 12 cancers early', 'Results from 140,000 patients look strong.', 'It may be part of normal check-ups within 3 years.'],
    Business: ['📈', 'fyi', 'A startup raises $400M for AI agents', 'The team has only 30 people.', 'Agent tools like the ones you use are booming.'],
    Crypto: ['🪙', 'fyi', 'Bitcoin swings 8% in a day', 'Traders react to new rules in Europe.', 'Good to know if you hold any crypto.'],
    'World News': ['🌍', 'useful', 'Major climate deal signed', '140 countries agree on a 2035 target.', 'Expect new rules on cars and energy.'],
    Africa: ['🌍', 'useful', 'New tech hub opens in Addis Ababa', 'It will train 10,000 developers a year.', 'More local jobs in software and AI.']
  };
  const chips = $$('.deck-topics span');
  const selected = new Set(['AI', 'Sports', 'Science & Space']);
  function render() {
    chips.forEach((c) => c.classList.toggle('on', selected.has(c.textContent)));
    const list = [...selected].map((t) => [t, ...STORIES[t]]);
    deck.innerHTML = '';
    list.slice(0, 4).forEach(([topic, emoji, imp, title, text, why], i) => {
      const card = document.createElement('div');
      card.className = 'deck-card';
      const hue = (topic.length * 47) % 360;
      card.innerHTML = `<div class="img" style="background:linear-gradient(135deg,hsl(${hue} 80% 45% / .7),hsl(${(hue + 80) % 360} 80% 40% / .6))"><span>${emoji}</span></div>
        <span class="bdg ${imp === 'must' ? '' : imp === 'useful' ? 'u' : 'f'}">${imp === 'must' ? '🔥 MUST KNOW' : imp === 'useful' ? 'USEFUL' : 'FYI'}</span> <span class="muted" style="font-size:12px">· ${topic}</span>
        <h4>${title}</h4><p>${text}</p><div class="why">💡 ${why}</div>`;
      card.style.transform = `translateY(${i * 26}px) rotate(${(i - 1) * 3}deg) scale(${1 - i * 0.04})`;
      card.style.zIndex = 10 - i;
      card.style.opacity = 0;
      deck.append(card);
      requestAnimationFrame(() => setTimeout(() => (card.style.opacity = 1), i * 90));
    });
    if (!list.length) deck.innerHTML = '<p class="muted" style="text-align:center;padding-top:160px">Pick a topic to build your briefing ✨</p>';
  }
  chips.forEach((c) =>
    c.addEventListener('click', () => {
      selected.has(c.textContent) ? selected.delete(c.textContent) : selected.add(c.textContent);
      render();
    })
  );
  // Fan out on hover, and the top card cycles to the back every few seconds.
  deck.addEventListener('mouseenter', () => $$('.deck-card', deck).forEach((c, i, all) => (c.style.transform = `translateX(${(i - (all.length - 1) / 2) * 120}px) translateY(${Math.abs(i - (all.length - 1) / 2) * 18}px) rotate(${(i - (all.length - 1) / 2) * 7}deg) scale(.86)`)));
  deck.addEventListener('mouseleave', render);
  setInterval(() => {
    if (deck.matches(':hover') || selected.size < 2) return;
    const first = [...selected][0];
    selected.delete(first);
    selected.add(first);
    render();
  }, 4200);
  render();
}

/* ───── Layer stack ───── */
const layerItems = $$('.layer-item');
const plates = $$('.solar [data-layer]');
if (layerItems.length) {
  let current = 0;
  let paused = false;
  const set = (i) => {
    current = i;
    layerItems.forEach((l, k) => l.classList.toggle('on', k === i));
    plates.forEach((p) => p.classList.toggle('on', Number(p.dataset.layer) === i));
  };
  layerItems.forEach((l, i) => {
    l.addEventListener('mouseenter', () => {
      paused = true;
      set(i);
    });
    l.addEventListener('click', () => set(i));
  });
  $('.layer-list')?.addEventListener('mouseleave', () => (paused = false));
  setInterval(() => !paused && set((current + 1) % layerItems.length), 2800);
  set(0);
}

/* ───── Security simulator ───── */
const sim = $('.sim');
if (sim) {
  const CASES = {
    site: { who: 'A random website', icon: '🕸️', verdict: '✗ Blocked: web pages are not allowed to talk to Pocket PC.', bad: true },
    wifi: { who: 'Someone on your Wi-Fi', icon: '📡', verdict: '✗ Blocked: Pocket PC only listens to your own PC and your tunnel.', bad: true },
    key: { who: 'Wrong key', icon: '🗝️', verdict: '✗ Blocked: every request needs your secret key.', bad: true },
    you: { who: 'Your phone', icon: '📱', verdict: '✓ Allowed: right key, encrypted tunnel. Welcome back.', bad: false }
  };
  const btns = $$('.sim-picks .mode-btn', sim);
  const node = $('.sim-node.a', sim);
  const packet = $('.sim-packet', sim);
  const shield = $('.sim-shield', sim);
  const verdict = $('.sim-verdict', sim);
  let auto = true;
  async function attempt(kind) {
    const c = CASES[kind];
    btns.forEach((b) => b.classList.toggle('on', b.dataset.case === kind));
    $('.icon', node).textContent = c.icon;
    $('span', node).textContent = c.who;
    verdict.textContent = '';
    verdict.className = 'sim-verdict';
    shield.className = 'sim-shield';
    shield.textContent = '🛡️';
    packet.className = `sim-packet${c.bad ? '' : ' good'}`;
    packet.animate(
      c.bad
        ? [{ left: '20%', opacity: 1 }, { left: '52%', opacity: 1, offset: 0.7 }, { left: '44%', opacity: 0 }]
        : [{ left: '20%', opacity: 1 }, { left: '82%', opacity: 1, offset: 0.92 }, { left: '84%', opacity: 0 }],
      { duration: 1100, easing: 'ease-in', fill: 'forwards' }
    );
    await sleep(c.bad ? 780 : 1000);
    shield.classList.add(c.bad ? 'hit' : 'ok');
    shield.textContent = c.bad ? '⛔' : '✅';
    verdict.textContent = c.verdict;
    verdict.classList.add(c.bad ? 'bad' : 'good');
  }
  btns.forEach((b) =>
    b.addEventListener('click', () => {
      auto = false;
      attempt(b.dataset.case);
    })
  );
  const order = ['site', 'wifi', 'key', 'you'];
  let k = 0;
  new IntersectionObserver((entries, obs) => {
    if (!entries[0].isIntersecting) return;
    obs.disconnect();
    attempt(order[0]);
    setInterval(() => auto && attempt(order[(k = (k + 1) % order.length)]), 3400);
  }, { threshold: 0.4 }).observe(sim);
}
