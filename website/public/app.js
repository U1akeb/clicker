// Mobile menu
const menuBtn = document.querySelector('.menu-btn');
const navLinks = document.querySelector('.nav-links');
menuBtn?.addEventListener('click', () => navLinks.classList.toggle('open'));
navLinks?.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => navLinks.classList.remove('open')));

// Copy buttons: <button class="copy" data-copy="text">
document.querySelectorAll('.copy').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const text = btn.dataset.copy || btn.parentElement.querySelector('code')?.textContent || '';
    try {
      await navigator.clipboard.writeText(text.trim());
      btn.textContent = 'Copied';
      btn.classList.add('done');
      setTimeout(() => {
        btn.textContent = 'Copy';
        btn.classList.remove('done');
      }, 1800);
    } catch {
      btn.textContent = 'Select & copy';
    }
  });
});

// Reveal sections as they scroll into view
const io = new IntersectionObserver(
  (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))),
  { threshold: 0.12 }
);
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

// Phone screenshot slideshows: <div class="screen" data-cycle="3200">
document.querySelectorAll('.screen[data-cycle]').forEach((screen) => {
  const imgs = [...screen.querySelectorAll('img')];
  if (imgs.length < 2) return;
  let i = 0;
  setInterval(() => {
    imgs[i].classList.remove('on');
    i = (i + 1) % imgs.length;
    imgs[i].classList.add('on');
  }, Number(screen.dataset.cycle) || 3200);
});

// Topic chips light up one by one
const chips = [...document.querySelectorAll('.topics:not(.deck-topics) span')];
if (chips.length) {
  let k = 0;
  setInterval(() => {
    chips.forEach((c) => c.classList.remove('on'));
    [k, (k + 3) % chips.length, (k + 7) % chips.length].forEach((n) => chips[n].classList.add('on'));
    k = (k + 1) % chips.length;
  }, 1400);
}

// Typing terminal demo: <pre data-typing> with lines in data-lines (JSON)
document.querySelectorAll('pre[data-typing]').forEach((pre) => {
  const lines = JSON.parse(pre.dataset.lines);
  let started = false;
  const run = async () => {
    for (;;) {
      pre.innerHTML = '';
      for (const line of lines) {
        const span = document.createElement('div');
        pre.appendChild(span);
        if (line.type === 'cmd') {
          span.innerHTML = '<span class="c">$ </span>';
          for (const ch of line.text) {
            span.innerHTML += ch.replace('<', '&lt;');
            await new Promise((r) => setTimeout(r, 32));
          }
          await new Promise((r) => setTimeout(r, 400));
        } else {
          span.innerHTML = line.html;
          await new Promise((r) => setTimeout(r, line.delay ?? 260));
        }
      }
      await new Promise((r) => setTimeout(r, 4200));
    }
  };
  new IntersectionObserver((entries, obs) => {
    if (entries[0].isIntersecting && !started) {
      started = true;
      obs.disconnect();
      run();
    }
  }).observe(pre);
});
