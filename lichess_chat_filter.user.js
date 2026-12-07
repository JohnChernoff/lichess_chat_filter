// ==UserScript==
// @name         Lichess broadcast chat: collapse engine evals
// @namespace    https://github.com/JohnChernoff
// @version      1.3.0
// @description  Collapses computer evaluations in Lichess broadcast chat, with a minimum-rating filter and rating color coding.
// @author       John Chernoff
// @license      MIT
// @homepageURL  https://github.com/JohnChernoff/lichess_chat_filter
// @supportURL   https://github.com/JohnChernoff/lichess_chat_filter/issues
// @match        https://lichess.org/broadcast/*
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/JohnChernoff/lichess_chat_filter/main/lichess_chat_filter.user.js
// @updateURL    https://raw.githubusercontent.com/JohnChernoff/lichess_chat_filter/main/lichess_chat_filter.user.js
// ==/UserScript==

(function () {
  'use strict';

  const SETTINGS_KEY = 'evalhide-settings';
  const CACHE_KEY = 'evalhide-ratings';
  const CACHE_TTL = 6 * 60 * 60 * 1000;           // remember ratings for 6 hours
  const PERF_KEYS = ['bullet', 'blitz', 'rapid', 'classical'];

  // Rating tiers, highest first: [minimum rating, color]. Edit to taste.
  const TIERS = [
    [2500, '#FFFF88'],   // red // '#e53935'
    [2200, '#fb8c00'],   // orange
    [1900, '#43a047'],   // green
    [1600, '#BBBBBB'],   // off white
    [1300, '#1e88e5'],   // light blue
    [1000, '#AA22AA'],   // pink
    [0,    '#4444AA'],   // deep blue
  ];

  // Color for players with no rating in the selected time control
  const UNRATED_COLOR = '#555555';

  const patterns = [
    /(^|\s)[+\-−=]\s?\d+([.,]\d+)?(\s|$|[,;)])/,   // +0.3, -1.2, = 0.00
    /(^|\s)[+\-−]?\d+\.\d{1,2}(\s|$)/,             // 0.35, -2.10
    /#-?\d+/,                                       // mate: #5, #-3
    /\bM-?\d+\b/,                                   // M5, M-3
    /\bmate in \d+\b/i,
    /\b(sf|stockfish|lc0|leela|engine|eval|depth|cp|centipawns?|nnue|komodo)\b/i,
    /[+\-−]\/[=+\-−]|[=±∓]|[+\-−]-/,               // +/-, ±, =, etc.
  ];

  // ---------- storage helpers ----------
  function load(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }

  const settings = Object.assign(
      { minRating: 0, perf: 'best', hideEvals: true, showUnrated: true, colorRatings: false, colorLine: false },
      load(SETTINGS_KEY, {})
  );
  const cache = load(CACHE_KEY, {});   // id -> { p: {bullet:..,blitz:..} | null, t: timestamp }

  // ---------- styles ----------
  const style = document.createElement('style');
  style.textContent = `
    .evalhide-ph { display: none; cursor: pointer; opacity: 0.5; font-style: italic; }
    .evalhide-ph:hover { opacity: 0.9; }
    .evalhide-rehide { display: none; cursor: pointer; opacity: 0.5; font-style: italic; margin-left: 0.5em; }
    li.evalhide-on:not(.evalshown) .evalhide-content { display: none; }
    li.evalhide-on:not(.evalshown) .evalhide-ph { display: inline; }
    li.evalhide-on.evalshown .evalhide-rehide { display: inline; }
    .evalhide-badge { font-size: 0.85em; font-weight: bold; margin: 0 0.3em 0 0.2em; }
    .evalhide-panel {
      position: fixed; bottom: 8px; left: 8px; z-index: 9999; max-width: 90vw;
      background: rgba(0,0,0,0.75); color: #ddd; font: 12px sans-serif;
      padding: 4px 8px; border-radius: 4px;
      display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center;
    }
    .evalhide-panel input[type=number] { width: 60px; }
    .evalhide-panel label { display: flex; gap: 4px; align-items: center; }
  `;
  document.head.appendChild(style);

  // ---------- rating lookup ----------
  const pending = new Set();    // queued for the next batch
  const inflight = new Set();   // currently being fetched
  let timer = null;

  // number = rating, null = unknown/unrated, undefined = not fetched yet
  function ratingFor(id) {
    const e = cache[id];
    if (!e || Date.now() - e.t > CACHE_TTL) return undefined;
    if (!e.p) return null;
    const vals = settings.perf === 'best'
        ? Object.values(e.p)
        : (e.p[settings.perf] != null ? [e.p[settings.perf]] : []);
    return vals.length ? Math.max(...vals) : null;
  }

  function tierColor(r) {
    for (const [min, color] of TIERS) if (r >= min) return color;
    return TIERS[TIERS.length - 1][1];
  }

  function request(id) {
    if (pending.has(id) || inflight.has(id)) return;
    pending.add(id);
    if (!timer) timer = setTimeout(flush, 400);
  }

  async function flush() {
    timer = null;
    const ids = [...pending].slice(0, 300);
    ids.forEach((i) => { pending.delete(i); inflight.add(i); });
    try {
      const res = await fetch('https://lichess.org/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: ids.join(','),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const users = await res.json();
      const found = new Set();
      for (const u of users) {
        const id = (u.id || u.username || '').toLowerCase();
        found.add(id);
        const p = {};
        for (const k of PERF_KEYS) {
          const perf = u.perfs && u.perfs[k];
          if (perf && perf.games > 0) p[k] = perf.rating;
        }
        cache[id] = { p: Object.keys(p).length ? p : null, t: Date.now() };
      }
      ids.filter((i) => !found.has(i)).forEach((i) => { cache[i] = { p: null, t: Date.now() }; });
      save(CACHE_KEY, cache);
    } catch (e) {
      console.warn('chat filter: rating lookup failed', e);
      // treat as unknown for a minute, then allow a retry
      ids.forEach((i) => { cache[i] = { p: null, t: Date.now() - CACHE_TTL + 60000 }; });
    } finally {
      ids.forEach((i) => inflight.delete(i));
      rerenderAll();
      if (pending.size && !timer) timer = setTimeout(flush, 1100);
    }
  }

  // ---------- line handling ----------
  function findUser(li) {
    const a = li.querySelector('a[href^="/@/"]');
    if (!a) return { id: null, link: null };
    const m = a.getAttribute('href').match(/^\/@\/([^/?#]+)/);
    return { id: m ? m[1].toLowerCase() : null, link: a };
  }

  function ensureWrapped(li) {
    const s = li._eh;
    if (s.ph) return;
    const content = document.createElement('span');
    content.className = 'evalhide-content';
    while (li.firstChild) content.appendChild(li.firstChild);

    const ph = document.createElement('span');
    ph.className = 'evalhide-ph';
    ph.addEventListener('click', () => li.classList.add('evalshown'));

    const rehide = document.createElement('span');
    rehide.className = 'evalhide-rehide';
    rehide.textContent = '[hide]';
    rehide.addEventListener('click', () => li.classList.remove('evalshown'));

    li.append(ph, content, rehide);
    s.ph = ph;
  }

  // Colors the username (and optionally the whole line) and shows the rating next to it
  function applyBadge(li, r) {
    const s = li._eh;
    // r: number = rated, null = unrated, undefined = not looked up yet
    const known = settings.colorRatings && (typeof r === 'number' || r === null);
    const color = !known ? '' : (r === null ? UNRATED_COLOR : tierColor(r));
    const label = !known ? '' : (r === null ? '[?]' : '[' + r + ']');

    li.style.color = (known && settings.colorLine) ? color : '';

    if (!s.link) return;
    s.link.style.color = color;

    if (!known) {
      if (s.badge) { s.badge.remove(); s.badge = null; }
      return;
    }
    if (!s.badge) {
      s.badge = document.createElement('span');
      s.badge.className = 'evalhide-badge';
      s.link.after(s.badge);
    }
    s.badge.textContent = label;
    s.badge.style.color = color;
  }

  function render(li) {
    const s = li._eh;
    const reasons = [];

    if (settings.hideEvals && s.evalHit) reasons.push('engine eval');

    let r;   // rating, if we have looked at this player
    const needRating = s.user && (settings.minRating > 0 || settings.colorRatings);
    if (needRating) {
      r = ratingFor(s.user);
      if (r === undefined) {
        request(s.user);
        if (settings.minRating > 0) reasons.push('checking rating…');
      } else if (settings.minRating > 0) {
        if (r === null) {
          if (!settings.showUnrated) reasons.push('unrated');
        } else if (r < settings.minRating) {
          reasons.push('rating ' + r);
        }
      }
    }

    applyBadge(li, r);

    if (reasons.length) {
      ensureWrapped(li);
      s.ph.textContent = '(hidden: ' + reasons.join(', ') + '; click to show)';
      li.classList.add('evalhide-on');
    } else {
      li.classList.remove('evalhide-on', 'evalshown');
    }
  }

  function rerenderAll() {
    document.querySelectorAll('.mchat__messages li').forEach((li) => {
      if (li._eh) render(li);
    });
  }

  function check(li) {
    if (li.dataset.evalChecked) return;
    li.dataset.evalChecked = '1';
    const msg = li.querySelector('t');                 // message text element, if present
    const text = (msg ? msg.textContent : li.textContent) || '';
    const u = findUser(li);
    li._eh = {
      evalHit: patterns.some((re) => re.test(text)),
      user: u.id,
      link: u.link,
      badge: null,
      ph: null,
    };
    ensurePanel();
    render(li);
  }

  function scan(root) {
    root.querySelectorAll('.mchat__messages li').forEach(check);
  }

  // ---------- settings panel ----------
  let panel = null;
  function ensurePanel() {
    if (panel) return;
    panel = document.createElement('div');
    panel.className = 'evalhide-panel';
    panel.innerHTML = `
      <label>Min rating <input type="number" min="0" step="100" id="eh-min"></label>
      <select id="eh-perf">
        <option value="best">best of</option>
        <option value="bullet">bullet</option>
        <option value="blitz">blitz</option>
        <option value="rapid">rapid</option>
        <option value="classical">classical</option>
      </select>
      <label><input type="checkbox" id="eh-unrated"> show unrated</label>
      <label><input type="checkbox" id="eh-evals"> hide evals</label>
      <label><input type="checkbox" id="eh-color"> color ratings</label>
      <label><input type="checkbox" id="eh-line"> color whole line</label>
    `;
    document.body.appendChild(panel);

    const $ = (id) => panel.querySelector(id);
    $('#eh-min').value = settings.minRating;
    $('#eh-perf').value = settings.perf;
    $('#eh-unrated').checked = settings.showUnrated;
    $('#eh-evals').checked = settings.hideEvals;
    $('#eh-color').checked = settings.colorRatings;
    $('#eh-line').checked = settings.colorLine;

    const update = () => {
      settings.minRating = Math.max(0, parseInt($('#eh-min').value, 10) || 0);
      settings.perf = $('#eh-perf').value;
      settings.showUnrated = $('#eh-unrated').checked;
      settings.hideEvals = $('#eh-evals').checked;
      settings.colorRatings = $('#eh-color').checked;
      settings.colorLine = $('#eh-line').checked;
      save(SETTINGS_KEY, settings);
      rerenderAll();
    };
    panel.addEventListener('change', update);
  }

  // ---------- start ----------
  scan(document);

  new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches && n.matches('.mchat__messages li')) check(n);
        else scan(n);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
})();
