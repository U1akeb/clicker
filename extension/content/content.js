(() => {
  if (globalThis.__clickerContentLoaded) {
    return;
  }
  globalThis.__clickerContentLoaded = true;

  const HOST_ID = 'clicker-ext-host';
  const INTERACTIVE_SELECTOR = [
    'a[href]',
    'button',
    'input',
    'textarea',
    'select',
    'summary',
    '[role="button"]',
    '[role="link"]',
    '[role="menuitem"]',
    '[role="tab"]',
    '[role="option"]',
    '[role="radio"]',
    '[role="listbox"]',
    '[role="checkbox"]',
    '[role="switch"]',
    '[role="textbox"]',
    '[role="listitem"]',
    '[contenteditable="true"]',
    '[contenteditable=""]',
    '[tabindex]:not([tabindex="-1"])',
    '[data-peer-id]',
    '.chatlist-chat',
    '.row-clickable',
    '.btn-menu-item',
    '.search-super-item'
  ].join(',');

  const refMap = new Map();
  let refCounter = 0;
  let cursorState = {
    x: Math.round(window.innerWidth / 2),
    y: Math.round(window.innerHeight / 2),
    visible: false
  };
  let overlay = null;
  let hideTimer = null;
  let highlightTimer = null;

  /**
   * Lazily mount an isolated Shadow DOM overlay for the Pocket PC cursor,
   * highlight box, and click ripple.
   */
  function ensureOverlay() {
    if (overlay && overlay.host.isConnected) {
      return overlay;
    }

    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.setAttribute('aria-hidden', 'true');
      (document.documentElement || document.body).appendChild(host);
    }

    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = `
      :host {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483647;
      }
      .layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        overflow: hidden;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .highlight {
        position: fixed;
        top: 0;
        left: 0;
        border: 2px solid #2563eb;
        background: rgb(37 99 235 / 0.12);
        border-radius: 6px;
        box-shadow: 0 0 0 2px rgb(255 255 255 / 0.65);
        opacity: 0;
        transition: opacity 150ms ease-out;
        box-sizing: border-box;
      }
      .highlight.visible {
        opacity: 1;
      }
      .cursor {
        position: fixed;
        top: 0;
        left: 0;
        display: flex;
        align-items: flex-start;
        gap: 6px;
        opacity: 0;
        transform: translate3d(0, 0, 0);
        transition: opacity 180ms ease-out;
        will-change: transform, opacity;
        filter: drop-shadow(0 2px 6px rgb(0 0 0 / 0.35));
      }
      .cursor.visible {
        opacity: 1;
      }
      .cursor svg {
        width: 24px;
        height: 24px;
        flex: none;
      }
      .badge {
        margin-top: 14px;
        padding: 3px 8px;
        border-radius: 999px;
        background: #1d4ed8;
        color: #ffffff;
        font-size: 11px;
        font-weight: 600;
        line-height: 1.2;
        letter-spacing: 0.01em;
        white-space: nowrap;
        border: 1px solid rgb(255 255 255 / 0.35);
      }
      .badge:empty {
        display: none;
      }
      .ripple {
        position: fixed;
        top: 0;
        left: 0;
        width: 28px;
        height: 28px;
        margin-left: -14px;
        margin-top: -14px;
        border-radius: 999px;
        border: 2.5px solid #2563eb;
        background: rgb(37 99 235 / 0.22);
        opacity: 0;
        pointer-events: none;
      }
      @media (prefers-reduced-motion: reduce) {
        .cursor,
        .highlight {
          transition-duration: 0.01ms;
        }
      }
    `;

    const layer = document.createElement('div');
    layer.className = 'layer';

    const highlight = document.createElement('div');
    highlight.className = 'highlight';

    const ripple = document.createElement('div');
    ripple.className = 'ripple';

    const cursor = document.createElement('div');
    cursor.className = 'cursor';
    cursor.style.transform = `translate3d(${cursorState.x}px, ${cursorState.y}px, 0)`;

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M4 2L4 19L9 14.5L13 21.5L15.8 20L11.8 13L18.5 13Z');
    path.setAttribute('fill', '#2563eb');
    path.setAttribute('stroke', '#ffffff');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);

    const badge = document.createElement('span');
    badge.className = 'badge';

    cursor.append(svg, badge);
    layer.append(highlight, ripple, cursor);
    shadow.append(style, layer);

    overlay = { host, shadow, highlight, ripple, cursor, badge };
    return overlay;
  }

  function scheduleIdleHide(delayMs = 3200) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (overlay) {
        overlay.cursor.classList.remove('visible');
        cursorState.visible = false;
      }
    }, delayMs);
  }

  function showHighlightBox(rect, durationMs = 1400) {
    const ui = ensureOverlay();
    clearTimeout(highlightTimer);
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      ui.highlight.classList.remove('visible');
      return;
    }
    ui.highlight.style.transform = `translate3d(${Math.round(rect.left)}px, ${Math.round(rect.top)}px, 0)`;
    ui.highlight.style.width = `${Math.round(rect.width)}px`;
    ui.highlight.style.height = `${Math.round(rect.height)}px`;
    ui.highlight.classList.add('visible');
    highlightTimer = setTimeout(() => {
      ui.highlight.classList.remove('visible');
    }, durationMs);
  }

  async function animateCursorTo(targetX, targetY, label = '', durationMs = 320) {
    const ui = ensureOverlay();
    const x = Math.max(0, Math.min(window.innerWidth - 2, Math.round(targetX)));
    const y = Math.max(0, Math.min(window.innerHeight - 2, Math.round(targetY)));

    ui.badge.textContent = label || '';
    ui.cursor.classList.add('visible');
    cursorState.visible = true;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const effectiveDuration = prefersReduced ? 10 : Math.max(25, Math.min(1200, Number(durationMs) || 320));
    const fromX = cursorState.x;
    const fromY = cursorState.y;

    const anim = ui.cursor.animate(
      [
        { transform: `translate3d(${fromX}px, ${fromY}px, 0)` },
        { transform: `translate3d(${x}px, ${y}px, 0)` }
      ],
      {
        duration: effectiveDuration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards'
      }
    );

    try {
      await anim.finished;
    } catch {
      // Ignore canceled animations
    }

    ui.cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    anim.cancel();
    cursorState.x = x;
    cursorState.y = y;
    scheduleIdleHide();
    return { x, y };
  }

  function playClickRipple(x, y) {
    const ui = ensureOverlay();
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      return;
    }
    ui.ripple.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(0.4)`;
    ui.ripple.animate(
      [
        { transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(0.35)`, opacity: 0.9 },
        { transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(1.65)`, opacity: 0 }
      ],
      {
        duration: 360,
        easing: 'ease-out'
      }
    );
  }

  function cleanText(value, maxLen = 140) {
    if (!value) {
      return '';
    }
    const normalized = String(value).replace(/\s+/g, ' ').trim();
    if (normalized.length <= maxLen) {
      return normalized;
    }
    return `${normalized.slice(0, maxLen - 1)}…`;
  }

  function getAccessibleLabel(el) {
    if (!el) {
      return '';
    }
    const aria = el.getAttribute('aria-label');
    if (aria) {
      return cleanText(aria);
    }
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText)
        .filter(Boolean)
        .join(' ');
      if (parts) {
        return cleanText(parts);
      }
    }
    const title = el.getAttribute('title');
    if (title) {
      return cleanText(title);
    }
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) {
      return cleanText(placeholder);
    }
    const alt = el.getAttribute('alt');
    if (alt) {
      return cleanText(alt);
    }
    if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit' || el.type === 'reset')) {
      return cleanText(el.value);
    }
    return cleanText(el.innerText || el.textContent || '');
  }

  function isElementRenderable(el, includeHidden = false) {
    if (!el || !el.isConnected) {
      return false;
    }
    const style = getComputedStyle(el);
    if (!includeHidden && (style.display === 'none' || style.visibility === 'hidden')) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    return true;
  }

  function isInViewport(rect) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return (
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < window.innerHeight &&
      rect.left < window.innerWidth &&
      cx >= 12 &&
      cx <= window.innerWidth - 12 &&
      cy >= 12 &&
      cy <= window.innerHeight - 12
    );
  }

  function registerElementRef(el) {
    for (const [key, value] of refMap.entries()) {
      if (value === el) {
        return key;
      }
    }
    refCounter += 1;
    const ref = `e${refCounter}`;
    refMap.set(ref, el);
    return ref;
  }

  function describeElement(el, includeMeta = false) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag);
    const name = getAccessibleLabel(el);
    const entry = {
      ref: registerElementRef(el),
      tag,
      role,
      name,
      cx: Math.round(rect.left + rect.width / 2),
      cy: Math.round(rect.top + rect.height / 2),
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      },
      inViewport: isInViewport(rect),
      opacityZero: Number(style.opacity) === 0,
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true')
    };

    if (tag === 'input') {
      entry.inputType = el.type || 'text';
      entry.value = el.type === 'password' ? '***' : cleanText(el.value, 60);
      if (el.type === 'checkbox' || el.type === 'radio') {
        entry.checked = Boolean(el.checked);
      }
    } else if (role === 'checkbox' || role === 'radio') {
      entry.checked = el.getAttribute('aria-checked') === 'true';
    } else if (tag === 'textarea' || el.isContentEditable) {
      entry.value = cleanText(el.value ?? el.innerText, 60);
    } else if (tag === 'a' && el.getAttribute('href')) {
      entry.href = cleanText(el.getAttribute('href'), 1000);
    }

    const dataPeerId = el.getAttribute('data-peer-id');
    const dataMid = el.getAttribute('data-mid');
    if (dataPeerId) entry.peerId = dataPeerId;
    if (dataMid) entry.mid = dataMid;

    if (includeMeta) {
      entry.classes = typeof el.className === 'string' ? el.className : '';
      entry.ariaSelected = el.getAttribute('aria-selected');
    }
    return entry;
  }

  function takeSnapshot(options = {}) {
    const query = (options.query || '').trim().toLowerCase();
    const includeHidden = Boolean(options.includeHidden);
    const viewportOnly = Boolean(options.viewportOnly);
    const includeMeta = Boolean(options.includeMeta);
    const limit = Math.max(1, Math.min(250, Number(options.limit) || 80));

    // Refresh stale references
    for (const [key, el] of refMap.entries()) {
      if (!el.isConnected) {
        refMap.delete(key);
      }
    }

    const candidates = Array.from(document.querySelectorAll(INTERACTIVE_SELECTOR));
    const results = [];

    for (const el of candidates) {
      if (el.closest(`#${HOST_ID}`)) {
        continue;
      }
      if (!isElementRenderable(el, includeHidden)) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (viewportOnly && !isInViewport(rect)) {
        continue;
      }
      const info = describeElement(el, includeMeta);
      if (query) {
        const haystack = [info.name, info.role, info.tag, info.href, info.value, info.classes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(query)) {
          continue;
        }
      }
      results.push(info);
      if (results.length >= limit) {
        break;
      }
    }

    return {
      url: location.href,
      title: document.title,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        scrollX: Math.round(window.scrollX),
        scrollY: Math.round(window.scrollY)
      },
      count: results.length,
      elements: results
    };
  }

  function queryDom(options = {}) {
    const selector = options.selector;
    if (!selector || typeof selector !== 'string') {
      throw new Error('query_dom requires a CSS selector.');
    }
    const limit = Math.max(1, Math.min(250, Number(options.limit) || 60));
    const includeHidden = Boolean(options.includeHidden);
    const viewportOnly = Boolean(options.viewportOnly);
    const attrs = Array.isArray(options.attrs) ? options.attrs : [];
    const maxTextLen = Math.max(40, Math.min(1000, Number(options.maxTextLen) || 240));

    const matched = Array.from(document.querySelectorAll(selector));
    const items = [];

    for (const el of matched) {
      if (el.closest(`#${HOST_ID}`)) continue;
      if (!isElementRenderable(el, includeHidden)) continue;
      const rect = el.getBoundingClientRect();
      if (viewportOnly && !isInViewport(rect)) continue;

      const style = getComputedStyle(el);
      const item = {
        ref: registerElementRef(el),
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || '',
        classes: typeof el.className === 'string' ? el.className : '',
        text: cleanText(el.innerText || el.textContent || '', maxTextLen),
        label: getAccessibleLabel(el),
        cx: Math.round(rect.left + rect.width / 2),
        cy: Math.round(rect.top + rect.height / 2),
        rect: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        },
        inViewport: isInViewport(rect),
        opacityZero: Number(style.opacity) === 0,
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true')
      };

      if (el.tagName === 'INPUT') {
        item.inputType = el.type || 'text';
        if (el.type === 'checkbox' || el.type === 'radio') {
          item.checked = Boolean(el.checked);
        } else {
          item.value = el.type === 'password' ? '***' : cleanText(el.value, maxTextLen);
        }
      } else if (item.role === 'checkbox' || item.role === 'radio') {
        item.checked = el.getAttribute('aria-checked') === 'true';
      } else if (el.tagName === 'SELECT') {
        item.value = el.value;
        item.options = Array.from(el.options).map((opt) => ({
          value: opt.value,
          text: cleanText(opt.textContent, 80),
          selected: opt.selected
        }));
      } else if (el.isContentEditable) {
        item.value = cleanText(el.innerText, maxTextLen);
      }
      if (el.getAttribute('href')) {
        item.href = cleanText(el.getAttribute('href'), 1000);
      }

      if (attrs.length > 0) {
        item.attrs = {};
        for (const attr of attrs) {
          const val = el.getAttribute(attr);
          if (val !== null) {
            item.attrs[attr] = val;
          }
        }
      }

      items.push(item);
      if (items.length >= limit) break;
    }

    return {
      url: location.href,
      title: document.title,
      count: items.length,
      items
    };
  }

  async function waitInputClear(options = {}) {
    const timeoutMs = Math.max(50, Math.min(3000, Number(options.timeoutMs) || 350));
    const ref = options.ref;
    const selector = options.selector;
    const deadline = performance.now() + timeoutMs;

    while (performance.now() < deadline) {
      const el =
        (ref && refMap.get(ref)) ||
        (selector && document.querySelector(selector)) ||
        document.activeElement;
      if (!el) return { cleared: true };
      const val =
        'value' in el && typeof el.value === 'string'
          ? el.value
          : el.innerText || el.textContent || '';
      if (val.trim() === '') {
        return { cleared: true };
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    return { cleared: false };
  }

  function readPageText(options = {}) {
    const maxChars = Math.max(200, Math.min(20000, Number(options.maxChars) || 8000));
    const viewportOnly = Boolean(options.viewportOnly);
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    const chunks = [];
    let total = 0;

    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.closest(`#${HOST_ID}`) || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName)) {
        continue;
      }
      const text = node.nodeValue?.replace(/\s+/g, ' ').trim();
      if (!text) {
        continue;
      }
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden') {
        continue;
      }
      if (viewportOnly) {
        const rect = parent.getBoundingClientRect();
        if (!isInViewport(rect) || rect.width <= 0 || rect.height <= 0) {
          continue;
        }
      }
      chunks.push(text);
      total += text.length + 1;
      if (total >= maxChars) {
        break;
      }
    }

    return {
      url: location.href,
      title: document.title,
      text: chunks.join('\n').slice(0, maxChars)
    };
  }

  function findElementByText(text, nearText = '') {
    const targetLower = text.trim().toLowerCase();
    const candidates = Array.from(document.querySelectorAll(INTERACTIVE_SELECTOR))
      .filter((el) => !el.closest(`#${HOST_ID}`) && isElementRenderable(el));

    let anchorRect = null;
    if (nearText) {
      const nearLower = nearText.trim().toLowerCase();
      const nearCandidates = Array.from(document.querySelectorAll('*')).filter((el) => {
        if (el.closest(`#${HOST_ID}`) || !isElementRenderable(el)) {
          return false;
        }
        const ownText = cleanText(el.innerText || '', 300).toLowerCase();
        return ownText.includes(nearLower);
      });
      if (nearCandidates.length > 0) {
        // Pick the smallest (most specific) element containing nearText
        nearCandidates.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return ra.width * ra.height - rb.width * rb.height;
        });
        anchorRect = nearCandidates[0].getBoundingClientRect();
      }
    }

    const scored = [];
    for (const el of candidates) {
      const label = getAccessibleLabel(el).toLowerCase();
      if (!label) {
        continue;
      }
      let matchScore = 0;
      if (label === targetLower) {
        matchScore = 3;
      } else if (label.startsWith(targetLower)) {
        matchScore = 2;
      } else if (label.includes(targetLower)) {
        matchScore = 1;
      }
      if (matchScore === 0) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      let distance = 0;
      if (anchorRect) {
        const ax = anchorRect.left + anchorRect.width / 2;
        const ay = anchorRect.top + anchorRect.height / 2;
        const ex = rect.left + rect.width / 2;
        const ey = rect.top + rect.height / 2;
        distance = Math.hypot(ex - ax, ey - ay);
      } else {
        distance = isInViewport(rect) ? 0 : 10000;
      }

      scored.push({ el, matchScore, distance });
    }

    if (scored.length === 0) {
      return null;
    }

    scored.sort((a, b) => {
      if (anchorRect) {
        // When nearText is provided, prioritize proximity, then matchScore
        if (Math.abs(a.distance - b.distance) > 40) {
          return a.distance - b.distance;
        }
      }
      if (b.matchScore !== a.matchScore) {
        return b.matchScore - a.matchScore;
      }
      return a.distance - b.distance;
    });

    return scored[0].el;
  }

  function resolveTarget(target = {}) {
    if (target.ref) {
      const el = refMap.get(target.ref);
      if (!el || !el.isConnected) {
        throw new Error(`Element ref "${target.ref}" is stale or missing. Take a fresh snapshot.`);
      }
      return { el, point: null };
    }
    if (target.selector) {
      const el = document.querySelector(target.selector);
      if (!el) {
        throw new Error(`No element matched selector: ${target.selector}`);
      }
      return { el, point: null };
    }
    if (target.text) {
      const el = findElementByText(target.text, target.nearText || '');
      if (!el) {
        throw new Error(`No interactive element matched text: "${target.text}"`);
      }
      return { el, point: null };
    }
    if (typeof target.x === 'number' && typeof target.y === 'number') {
      return { el: null, point: { x: target.x, y: target.y } };
    }
    throw new Error('Target must specify ref, selector, text, or x/y coordinates.');
  }

  function findScrollableAncestor(el) {
    let cur = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const style = getComputedStyle(cur);
      const overflowY = style.overflowY;
      if ((overflowY === 'auto' || overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  async function prepareAction(payload = {}) {
    const {
      target = {},
      actionLabel = 'Move',
      speedMs = 320,
      showHighlight = true,
      ripple = false,
      scrollIntoView = true
    } = payload;

    const resolved = resolveTarget(target);
    let cx;
    let cy;
    let info = null;

    if (resolved.el) {
      const el = resolved.el;
      if (scrollIntoView) {
        const rectBefore = el.getBoundingClientRect();
        if (!isInViewport(rectBefore)) {
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          await new Promise((r) => requestAnimationFrame(() => r()));
        }
      }
      const rect = el.getBoundingClientRect();
      cx = Math.round(rect.left + rect.width / 2);
      cy = Math.round(rect.top + rect.height / 2);
      if (showHighlight) {
        showHighlightBox(rect);
      }
      info = describeElement(el);
    } else {
      cx = Math.round(resolved.point.x);
      cy = Math.round(resolved.point.y);
      if (showHighlight) {
        showHighlightBox({ left: cx - 14, top: cy - 14, width: 28, height: 28 });
      }
    }

    const pos = await animateCursorTo(cx, cy, actionLabel, speedMs);
    if (ripple) {
      playClickRipple(pos.x, pos.y);
    }

    return {
      x: pos.x,
      y: pos.y,
      element: info
    };
  }

  function performDomClick(x, y, ref) {
    const el = (ref && refMap.get(ref)) || document.elementFromPoint(x, y);
    if (!el) {
      throw new Error(`No element found at (${x}, ${y})`);
    }
    const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
    el.dispatchEvent(new PointerEvent('pointerover', opts));
    el.dispatchEvent(new MouseEvent('mouseover', opts));
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    if (typeof el.focus === 'function') {
      el.focus({ preventScroll: true });
    }
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    if (typeof el.click === 'function') {
      el.click();
    } else {
      el.dispatchEvent(new MouseEvent('click', opts));
    }
    return { clicked: true, x, y };
  }

  function performDomType(text, ref, clearFirst = false) {
    const el = (ref && refMap.get(ref)) || document.activeElement;
    if (!el) {
      throw new Error('No active element to type into.');
    }
    if (typeof el.focus === 'function') {
      el.focus();
    }
    if ('value' in el) {
      const next = clearFirst ? text : `${el.value}${text}`;
      el.value = next;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable) {
      if (clearFirst) {
        el.textContent = '';
      }
      document.execCommand('insertText', false, text);
    } else {
      throw new Error('Target element is not editable.');
    }
    return { typed: text.length };
  }

  async function performDomSelect(payload = {}) {
    const target = payload.target || payload;
    const resolved = resolveTarget(target);
    const el = resolved.el;
    if (!el || el.tagName !== 'SELECT') {
      throw new Error('Target element is not a <select> control.');
    }

    const rectBefore = el.getBoundingClientRect();
    if (!isInViewport(rectBefore)) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => r()));
    }
    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    showHighlightBox(rect);
    await animateCursorTo(cx, cy, 'Select', payload.speedMs ?? 250);
    playClickRipple(cx, cy);

    const opts = Array.from(el.options);
    let chosen = null;
    if (typeof payload.index === 'number') {
      chosen = opts[payload.index] || null;
    } else {
      const want = String(payload.value ?? payload.label ?? '').trim().toLowerCase();
      chosen =
        opts.find((o) => o.value.trim().toLowerCase() === want) ||
        opts.find((o) => cleanText(o.textContent, 120).toLowerCase() === want) ||
        opts.find((o) => cleanText(o.textContent, 120).toLowerCase().includes(want)) ||
        null;
    }
    if (!chosen) {
      throw new Error(`No <select> option matched "${payload.value ?? payload.label ?? payload.index}".`);
    }

    el.value = chosen.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      selectedValue: chosen.value,
      selectedText: cleanText(chosen.textContent, 120),
      x: cx,
      y: cy
    };
  }

  async function performScroll(payload = {}) {
    const deltaX = Number(payload.deltaX) || 0;
    const deltaY = Number(payload.deltaY) || 0;
    let container = document.scrollingElement || document.documentElement;

    if (payload.target) {
      const resolved = resolveTarget(payload.target);
      if (resolved.el) {
        container = findScrollableAncestor(resolved.el);
      }
    }

    container.scrollBy({ left: deltaX, top: deltaY, behavior: 'smooth' });
    await new Promise((r) => setTimeout(r, 220));
    return {
      scrollX: Math.round(container.scrollLeft || window.scrollX),
      scrollY: Math.round(container.scrollTop || window.scrollY)
    };
  }

  async function runDemoCursor(speedMs = 320) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const points = [
      { x: w * 0.25, y: h * 0.30, label: 'Pocket PC Ready' },
      { x: w * 0.72, y: h * 0.35, label: 'Hover' },
      { x: w * 0.50, y: h * 0.62, label: 'Click' }
    ];
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i];
      await animateCursorTo(pt.x, pt.y, pt.label, speedMs);
      if (i === points.length - 1) {
        playClickRipple(pt.x, pt.y);
      }
      await new Promise((r) => setTimeout(r, 140));
    }
    return { ok: true };
  }

  // Tell Pocket PC when a text box gets focus, so a phone viewing the screen can open its keyboard.
  const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);
  const describeField = (el) => {
    if (!el || el === document.body) return null;
    if (el.isContentEditable) return { password: false, multiline: true };
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return { password: false, multiline: true };
    if (tag === 'INPUT' && TEXT_INPUT_TYPES.has((el.getAttribute('type') || '').toLowerCase()) && !el.readOnly && !el.disabled) {
      return { password: el.type === 'password', multiline: false };
    }
    if (el.getAttribute('role') === 'textbox' || el.getAttribute('role') === 'searchbox') return { password: false, multiline: false };
    return null;
  };
  let lastFocusReport = '';
  const reportFocus = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    const field = describeField(el);
    const report = JSON.stringify({ editable: Boolean(field), ...(field || {}) });
    if (report === lastFocusReport) return;
    lastFocusReport = report;
    chrome.runtime.sendMessage({ type: 'CLICKER_FOCUS', payload: JSON.parse(report) }).catch(() => {});
  };
  document.addEventListener('focusin', reportFocus, true);
  // focusout fires before the next element gets focus; wait a tick to see where focus went.
  document.addEventListener('focusout', () => setTimeout(reportFocus, 0), true);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
      try {
        switch (message?.type) {
          case 'CLICKER_PING':
            sendResponse({ ok: true, url: location.href });
            break;
          case 'CLICKER_SNAPSHOT':
            sendResponse({ ok: true, data: takeSnapshot(message.payload) });
            break;
          case 'CLICKER_QUERY_DOM':
            sendResponse({ ok: true, data: queryDom(message.payload) });
            break;
          case 'CLICKER_WAIT_CLEAR':
            sendResponse({ ok: true, data: await waitInputClear(message.payload) });
            break;
          case 'CLICKER_READ_TEXT':
            sendResponse({ ok: true, data: readPageText(message.payload) });
            break;
          case 'CLICKER_PREPARE_ACTION':
            sendResponse({ ok: true, data: await prepareAction(message.payload) });
            break;
          case 'CLICKER_RIPPLE':
            playClickRipple(message.payload?.x ?? cursorState.x, message.payload?.y ?? cursorState.y);
            sendResponse({ ok: true });
            break;
          case 'CLICKER_DOM_CLICK':
            sendResponse({
              ok: true,
              data: performDomClick(message.payload.x, message.payload.y, message.payload.ref)
            });
            break;
          case 'CLICKER_DOM_TYPE':
            sendResponse({
              ok: true,
              data: performDomType(
                message.payload.text || '',
                message.payload.ref,
                Boolean(message.payload.clearFirst)
              )
            });
            break;
          case 'CLICKER_SELECT_OPTION':
            sendResponse({ ok: true, data: await performDomSelect(message.payload) });
            break;
          case 'CLICKER_SCROLL':
            sendResponse({ ok: true, data: await performScroll(message.payload) });
            break;
          case 'CLICKER_DEMO':
            sendResponse({ ok: true, data: await runDemoCursor(message.payload?.speedMs) });
            break;
          case 'CLICKER_HIDE':
            if (overlay) {
              overlay.cursor.classList.remove('visible');
              overlay.highlight.classList.remove('visible');
            }
            sendResponse({ ok: true });
            break;
          default:
            sendResponse({ ok: false, error: `Unknown content message type: ${message?.type}` });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  });
})();

