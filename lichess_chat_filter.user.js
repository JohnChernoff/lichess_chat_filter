// ==UserScript==
// @name         Lichess broadcast chat: collapse engine evals
// @namespace    https://github.com/JohnChernoff
// @version      1.0.0
// @description  Collapses computer evaluations in Lichess broadcast chat behind a click-to-show placeholder.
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

  const patterns = [
    /(^|\s)[+\-−=]\s?\d+([.,]\d+)?(\s|$|[,;)])/,   // +0.3, -1.2, = 0.00
    /(^|\s)[+\-−]?\d+\.\d{1,2}(\s|$)/,             // 0.35, -2.10
    /#-?\d+/,                                       // mate: #5, #-3
    /\bM-?\d+\b/,                                   // M5, M-3
    /\bmate in \d+\b/i,
    /\b(sf|stockfish|lc0|leela|engine|eval|depth|cp|centipawns?|nnue|komodo)\b/i,
    /[+\-−]\/[=+\-−]|[=±∓]|[+\-−]-/,               // +/-, ±, =, etc.
  ];

  // Styles for the collapsed lines
  const style = document.createElement('style');
  style.textContent = `
    .evalhide-ph { cursor: pointer; opacity: 0.5; font-style: italic; }
    .evalhide-ph:hover { opacity: 0.9; }
    .evalhide-content { display: none; }
    li.evalshown .evalhide-content { display: inline; }
    li.evalshown .evalhide-ph { display: none; }
    .evalhide-rehide { cursor: pointer; opacity: 0.5; font-style: italic; margin-left: 0.5em; display: none; }
    li.evalshown .evalhide-rehide { display: inline; }
  `;
  document.head.appendChild(style);

  function collapse(li) {
    // Move the original line contents into a hidden wrapper
    const content = document.createElement('span');
    content.className = 'evalhide-content';
    while (li.firstChild) content.appendChild(li.firstChild);

    const ph = document.createElement('span');
    ph.className = 'evalhide-ph';
    ph.textContent = '(hidden: click to show)';
    ph.addEventListener('click', () => li.classList.add('evalshown'));

    const rehide = document.createElement('span');
    rehide.className = 'evalhide-rehide';
    rehide.textContent = '[hide]';
    rehide.addEventListener('click', () => li.classList.remove('evalshown'));

    li.append(ph, content, rehide);
  }

  function check(li) {
    if (li.dataset.evalChecked) return;
    li.dataset.evalChecked = '1';
    const text = li.textContent || '';
    if (patterns.some((re) => re.test(text))) collapse(li);
  }

  function scan(root) {
    root.querySelectorAll('.mchat__messages li').forEach(check);
  }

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
