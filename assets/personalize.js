/* ============================================================
 * personalize.js — 大厅自定义模块
 * 游戏模块排序 / 显示隐藏 / 主题配色，偏好存本地。
 * ============================================================ */
(function (global) {
  'use strict';

  var KEY = 'gh_layout_v1';
  var initialOrder = null;
  var THEMES = [
    { id: 'aurora', name: '极光蓝', swatch: '#6c8cff' },
    { id: 'ember', name: '熔金橙', swatch: '#ff8a4c' },
    { id: 'matrix', name: '量子绿', swatch: '#2fd9a6' },
    { id: 'candy', name: '糖果粉', swatch: '#ff5d8f' }
  ];

  function defaults() { return { order: [], hidden: [], theme: 'aurora' }; }

  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          order: Array.isArray(raw.order) ? raw.order : [],
          hidden: Array.isArray(raw.hidden) ? raw.hidden : [],
          theme: raw.theme || 'aurora'
        };
      }
    } catch (e) {}
    return defaults();
  }

  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
  }

  function cards() {
    var grid = document.getElementById('games');
    return grid ? Array.prototype.slice.call(grid.querySelectorAll('.game-card')) : [];
  }

  function apply() {
    var s = load(), list = cards();
    if (!list.length) return s;
    var grid = list[0].parentNode;
    if (!initialOrder) initialOrder = list.map(function (c) { return c.getAttribute('data-go'); });
    var byKey = {}, order = [];
    list.forEach(function (c) { byKey[c.getAttribute('data-go')] = c; });
    (s.order || []).forEach(function (k) { if (byKey[k] && order.indexOf(k) < 0) order.push(k); });
    list.forEach(function (c) {
      var k = c.getAttribute('data-go');
      if (order.indexOf(k) < 0) order.push(k);
    });
    order.forEach(function (k) { grid.appendChild(byKey[k]); });
    list.forEach(function (c) {
      var hidden = (s.hidden || []).indexOf(c.getAttribute('data-go')) >= 0;
      if (hidden) c.setAttribute('data-hidden', '1');
      else c.removeAttribute('data-hidden');
    });
    document.documentElement.setAttribute('data-theme', s.theme || 'aurora');
    return s;
  }

  function openPanel() {
    var $ = global.UI.$, esc = global.UI.escapeHtml;
    var s = load(), list = cards();
    var draft = { order: s.order.slice(), hidden: s.hidden.slice(), theme: s.theme };
    var keys = list.map(function (c) { return c.getAttribute('data-go'); })
      .filter(function (k) { return draft.order.indexOf(k) >= 0; });
    list.forEach(function (c) {
      var k = c.getAttribute('data-go');
      if (keys.indexOf(k) < 0) keys.push(k);
    });
    draft.order = keys;

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    var rows = draft.order.map(function (k) {
      var card = list.filter(function (c) { return c.getAttribute('data-go') === k; })[0];
      var name = card ? (card.querySelector('h3') || { textContent: k }).textContent : k;
      var hidden = draft.hidden.indexOf(k) >= 0;
      return '<div class="pm-row" data-key="' + esc(k) + '">' +
        '<div class="pm-name">' + esc(name) + '</div>' +
        '<div class="pm-ops">' +
        '<button class="pm-btn" data-act="up" title="上移">↑</button>' +
        '<button class="pm-btn" data-act="down" title="下移">↓</button>' +
        '<button class="pm-btn ' + (hidden ? 'off' : '') + '" data-act="eye" title="显示/隐藏">' + (hidden ? '🙈' : '👁') + '</button>' +
        '</div></div>';
    }).join('');
    var themeHtml = THEMES.map(function (t) {
      return '<button class="pm-theme ' + (draft.theme === t.id ? 'on' : '') + '" data-theme="' + t.id + '">' +
        '<i style="background:' + t.swatch + '"></i>' + t.name + '</button>';
    }).join('');

    mask.innerHTML = '<div class="modal pm-modal">' +
      '<h3>自定义我的游戏厅</h3>' +
      '<p class="muted">拖动不方便？用箭头调整顺序，眼睛按钮控制模块显示。偏好保存在本机。</p>' +
      '<div class="pm-themes">' + themeHtml + '</div>' +
      '<div class="pm-list">' + rows + '</div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-act="reset">恢复默认</button>' +
      '<button class="btn btn-primary" data-act="done">完成</button>' +
      '</div></div>';
    document.body.appendChild(mask);

    function commit() {
      save(draft);
      apply();
      global.dispatchEvent(new CustomEvent('gamehall:layout', { detail: draft }));
    }
    function redraw() {
      mask.querySelectorAll('.pm-row').forEach(function (row) {
        var k = row.getAttribute('data-key');
        var hidden = draft.hidden.indexOf(k) >= 0;
        var eye = row.querySelector('[data-act="eye"]');
        eye.textContent = hidden ? '🙈' : '👁';
        eye.classList.toggle('off', hidden);
      });
      mask.querySelectorAll('.pm-theme').forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-theme') === draft.theme);
      });
      commit();
    }
    mask.addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      if (act === 'done') { commit(); mask.remove(); return; }
      if (act === 'reset') {
        var d = defaults();
        d.order = (initialOrder || keys).slice();
        save(d); apply(); mask.remove(); openPanel();
        return;
      }
      var theme = btn.getAttribute('data-theme');
      if (theme) { draft.theme = theme; redraw(); return; }
      var row = btn.closest('.pm-row');
      if (!row) return;
      var key = row.getAttribute('data-key'), i = draft.order.indexOf(key);
      if (act === 'up' && i > 0) {
        draft.order.splice(i, 1); draft.order.splice(i - 1, 0, key);
        var parent = row.parentNode;
        parent.insertBefore(row, parent.children[i - 1]);
      } else if (act === 'down' && i < draft.order.length - 1) {
        draft.order.splice(i, 1); draft.order.splice(i + 1, 0, key);
        var parent2 = row.parentNode;
        parent2.insertBefore(row, parent2.children[i + 2] || null);
      } else if (act === 'eye') {
        var h = draft.hidden.indexOf(key);
        if (h >= 0) draft.hidden.splice(h, 1); else draft.hidden.push(key);
      }
      redraw();
    });
  }

  global.Personalize = { apply: apply, open: openPanel, load: load, THEMES: THEMES };
})(window);
