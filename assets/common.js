/* ============================================================
 * common.js — 通用 UI 工具：昵称、Toast、弹窗、导航、格式化
 * ============================================================ */
(function (global) {
  'use strict';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // 首次交互解锁音频；渲染全局静音按钮
  document.addEventListener('pointerdown', function unlock() {
    if (global.SFX) global.SFX.unlock();
    document.removeEventListener('pointerdown', unlock);
  });
  document.addEventListener('DOMContentLoaded', function () {
    if (global.SFX) {
      var b = document.createElement('button');
      b.className = 'icon-btn sound-btn';
      b.title = '音效开关';
      function sync() { b.textContent = global.SFX.isOn() ? '🔊' : '🔇'; }
      sync();
      b.addEventListener('click', function () { global.SFX.toggle(); sync(); });
      document.body.appendChild(b);
    }
    // 空房自动清理：任意页面开着时每 20 秒扫描一次，真人全掉线超过 90 秒的房间会被删除
    if (global.GameCloud && global.GameCloud.cleanupEmptyRooms) {
      global.GameCloud.cleanupEmptyRooms();
      setInterval(function () {
        if (!document.hidden) global.GameCloud.cleanupEmptyRooms();
      }, 20000);
    }
  });

  /* Toast */
  var toastEl = null;
  function toast(msg, type) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (type ? ' toast-' + type : '');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(function () { toastEl.className = 'toast'; }, 2600);
  }

  /* 昵称：若未设置则弹出轻量设置框 */
  function ensureName(onDone) {
    var p = global.GameCloud.getPlayer();
    if (p.name) { onDone && onDone(p); return; }
    showNameModal(function (name) {
      global.GameCloud.setPlayerName(name);
      toast('昵称已设置为 ' + name, 'ok');
      onDone && onDone(global.GameCloud.getPlayer());
    });
  }

  function showNameModal(onDone) {
    var p = global.GameCloud.getPlayer();
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML =
      '<div class="modal">' +
      '<h3>先给自己起个名字</h3>' +
      '<p class="muted">用于排行榜和房间显示，1-12 个字</p>' +
      '<input id="nameInput" class="input" maxlength="12" placeholder="例如：闪电侠" value="' +
      escapeHtml(p.name || '') + '">' +
      '<div class="modal-actions"><button id="nameOk" class="btn btn-primary">确定</button></div>' +
      '</div>';
    document.body.appendChild(mask);
    var input = $('#nameInput', mask);
    setTimeout(function () { input.focus(); }, 50);
    function commit() {
      var v = input.value.trim();
      if (!v) { toast('请输入昵称', 'warn'); return; }
      mask.remove();
      onDone && onDone(v);
    }
    $('#nameOk', mask).addEventListener('click', commit);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') commit(); });
  }

  function confirmBox(title, text, onYes) {
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML =
      '<div class="modal">' +
      '<h3>' + escapeHtml(title) + '</h3>' +
      '<p class="muted">' + escapeHtml(text) + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-no>取消</button>' +
      '<button class="btn btn-primary" data-yes>确定</button>' +
      '</div></div>';
    document.body.appendChild(mask);
    $('[data-no]', mask).addEventListener('click', function () { mask.remove(); });
    $('[data-yes]', mask).addEventListener('click', function () { mask.remove(); onYes && onYes(); });
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(iso) {
    try {
      var d = new Date(iso);
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    } catch (e) { return ''; }
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function bindBack(btnSel, url) {
    var el = $(btnSel);
    if (el) el.addEventListener('click', function () { location.href = withShare(url); });
  }

  // 当前站点必须携带 sharecode 才能访问，否则 403。所有站内跳转/分享链接统一经此函数，
  // 保证从任意页面跳转都不会把 sharecode 丢掉。
  var _shareCode = null;
  function shareCode() {
    if (_shareCode !== null) return _shareCode;
    var m = location.search.match(/[?&]sharecode=([A-Za-z0-9]+)/i);
    _shareCode = m ? m[1] : '';
    return _shareCode;
  }
  function withShare(url) {
    if (!url) return url;
    var sc = shareCode();
    if (!sc || /[?&]sharecode=/i.test(url)) return url;
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + sc;
  }
  // 生成房间分享链接：保留 sharecode，房间码放在 room 参数
  function roomLink(code) {
    var base = location.origin + location.pathname;
    return withShare(base + '?room=' + encodeURIComponent(code || ''));
  }

  // 房间被解散时的统一兜底：避免玩家永远卡在房间界面
  var goneShown = false;
  function roomGone(timer) {
    if (goneShown) return;
    goneShown = true;
    if (timer) clearInterval(timer);
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal"><h3>房间已解散</h3>' +
      '<p class="muted">房主已离开或房间已结束，返回大厅重新开一局吧。</p>' +
      '<div class="modal-actions"><button class="btn btn-primary" id="goneBack">返回大厅</button></div></div>';
    document.body.appendChild(mask);
    $('#goneBack', mask).addEventListener('click', function () { location.href = 'index.html'; });
  }

  global.UI = {
    $: $, $$: $$, toast: toast, ensureName: ensureName,
    showNameModal: showNameModal, confirmBox: confirmBox,
    escapeHtml: escapeHtml, fmtTime: fmtTime, bindBack: bindBack, roomGone: roomGone,
    shareCode: shareCode, withShare: withShare, roomLink: roomLink
  };
})(window);
