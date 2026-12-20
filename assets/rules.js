/* ============================================================
 * rules.js — 游戏自定义模块
 * 开局前配置房间可见性 + 各游戏规则；规则写入 room.state.config。
 * ============================================================ */
(function (global) {
  'use strict';

  var DEFS = {
    gomoku: [
      { key: 'size', name: '棋盘规格', type: 'select', def: 15, note: 'AI 对战固定 15×15',
        options: [{ v: 15, n: '15×15 标准' }, { v: 13, n: '13×13 快棋' }, { v: 17, n: '17×17 长局' }] },
      { key: 'time', name: '每步计时', type: 'select', def: 30,
        options: [{ v: 30, n: '30 秒' }, { v: 60, n: '60 秒' }, { v: 0, n: '不限时' }] }
    ],
    connect4: [
      { key: 'size', name: '棋盘规格', type: 'select', def: '7x6', note: 'AI 对战固定 7×6',
        options: [{ v: '7x6', n: '7×6 标准' }, { v: '8x7', n: '8×7 加宽' }, { v: '9x7', n: '9×7 大棋' }] },
      { key: 'time', name: '每步计时', type: 'select', def: 30,
        options: [{ v: 30, n: '30 秒' }, { v: 60, n: '60 秒' }, { v: 0, n: '不限时' }] }
    ],
    xiangqi: [
      { key: 'time', name: '思考计时', type: 'select', def: 0, note: '仅显示倒计时，不强制判负',
        options: [{ v: 0, n: '不限时' }, { v: 60, n: '60 秒' }, { v: 180, n: '3 分钟' }] }
    ],
    reversi: [
      { key: 'hints', name: '合法落点提示', type: 'toggle', def: true, note: '关掉更考验计算' },
      { key: 'time', name: '每步计时', type: 'select', def: 0,
        options: [{ v: 0, n: '不限时' }, { v: 30, n: '30 秒' }, { v: 60, n: '60 秒' }] }
    ],
    jungle: [
      { key: 'time', name: '走子计时', type: 'select', def: 0, note: '仅显示倒计时，不强制判负',
        options: [{ v: 0, n: '不限时' }, { v: 60, n: '60 秒' }, { v: 120, n: '2 分钟' }] }
    ],
    battleship: [
      { key: 'extra', name: '命中追加开火', type: 'toggle', def: true, note: '关掉后命中也换手' },
      { key: 'fleet', name: '舰队规格', type: 'select', def: 'std',
        options: [{ v: 'std', n: '标准 5 艘（17 格）' }, { v: 'mini', n: '精简 4 艘（12 格）' }] }
    ],
    drawguess: [
      { key: 'rounds', name: '回合数', type: 'select', def: 5,
        options: [{ v: 3, n: '3 回合' }, { v: 5, n: '5 回合' }, { v: 7, n: '7 回合' }] },
      { key: 'time', name: '作画时间', type: 'select', def: 90,
        options: [{ v: 60, n: '60 秒' }, { v: 90, n: '90 秒' }, { v: 120, n: '2 分钟' }] }
    ],
    spy: [
      { key: 'descTime', name: '描述时间', type: 'select', def: 45,
        options: [{ v: 30, n: '30 秒' }, { v: 45, n: '45 秒' }, { v: 60, n: '60 秒' }] },
      { key: 'voteTime', name: '投票时间', type: 'select', def: 40,
        options: [{ v: 30, n: '30 秒' }, { v: 40, n: '40 秒' }, { v: 60, n: '60 秒' }] }
    ],
    uno: [
      { key: 'turnTime', name: '出牌时限', type: 'select', def: 0,
        options: [{ v: 0, n: '不限时' }, { v: 20, n: '20 秒' }, { v: 30, n: '30 秒' }] }
    ]
  };

  function defaults(game) {
    var out = {};
    (DEFS[game] || []).forEach(function (f) { out[f.key] = f.def; });
    return out;
  }

  // 从房间状态读取规则（带默认值，兼容旧房间）
  function get(game, st) {
    var d = defaults(game);
    var c = st && st.config;
    if (!c || typeof c !== 'object') return d;
    Object.keys(d).forEach(function (k) { if (c[k] !== undefined && c[k] !== null) d[k] = c[k]; });
    return d;
  }

  function withConfig(game, state, cfg) {
    var s = Object.assign({}, state || {});
    s.config = Object.assign(defaults(game), cfg || {});
    return s;
  }

  function label(game, cfg) {
    var parts = [];
    (DEFS[game] || []).forEach(function (f) {
      var v = cfg && cfg[f.key] !== undefined ? cfg[f.key] : f.def;
      var o = (f.options || []).filter(function (x) { return String(x.v) === String(v); })[0];
      parts.push(f.type === 'toggle' ? (f.name + (v ? '开' : '关')) : (o ? o.n : (f.name + ' ' + v)));
    });
    return parts.join(' · ');
  }

  /* ---------- 开局配置弹窗 ---------- */
  function configure(game, opts, cb) {
    opts = opts || {};
    var U = global.UI, $ = U.$, esc = U.escapeHtml;
    var defs = DEFS[game] || [];
    var cfg = defaults(game);
    var isPublic = opts.public !== undefined ? !!opts.public : false;

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    var privacyHtml = opts.privacy === false ? '' :
      '<div class="rl-sec"><div class="rl-title">房间可见性</div>' +
      '<div class="rl-opts">' +
      '<button class="rl-opt" data-priv="0"><b>🔒 私密房间</b><small>仅凭房间码或分享链接加入</small></button>' +
      '<button class="rl-opt" data-priv="1"><b>🌐 公开房间</b><small>出现大厅广场，任何人可加入</small></button>' +
      '</div></div>';
    var ruleHtml = defs.length ? '<div class="rl-sec"><div class="rl-title">游戏规则自定义</div>' +
      defs.map(function (f) {
        if (f.type === 'toggle') {
          return '<div class="rl-row"><div><b>' + esc(f.name) + '</b>' + (f.note ? '<small>' + esc(f.note) + '</small>' : '') + '</div>' +
            '<button class="rl-toggle on" data-key="' + f.key + '" data-val="1">开</button></div>';
        }
        return '<div class="rl-row"><div><b>' + esc(f.name) + '</b>' + (f.note ? '<small>' + esc(f.note) + '</small>' : '') + '</div>' +
          '<div class="rl-chips">' + f.options.map(function (o) {
            return '<button class="rl-chip ' + (String(o.v) === String(f.def) ? 'on' : '') + '" data-key="' + f.key +
              '" data-val="' + esc(String(o.v)) + '">' + esc(o.n) + '</button>';
          }).join('') + '</div></div>';
      }).join('') + '</div>' : '';

    mask.innerHTML = '<div class="modal rl-modal">' +
      '<h3>' + esc(opts.title || '开局设置') + '</h3>' +
      '<p class="muted">规则随房间同步给所有玩家；进房后房主仍可切换公开/私密。</p>' +
      privacyHtml + ruleHtml +
      '<div class="modal-actions"><button class="btn btn-ghost" data-cancel>取消</button>' +
      '<button class="btn btn-primary" data-ok>创建房间</button></div></div>';
    document.body.appendChild(mask);

    function paintPrivacy() {
      U.$$('[data-priv]', mask).forEach(function (b) {
        b.classList.toggle('on', (b.getAttribute('data-priv') === '1') === isPublic);
      });
    }
    paintPrivacy();
    U.$$('[data-priv]', mask).forEach(function (b) {
      b.addEventListener('click', function () { isPublic = b.getAttribute('data-priv') === '1'; paintPrivacy(); SFX.tap(); });
    });
    U.$$('[data-val]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-key'), v = b.getAttribute('data-val');
        if (b.classList.contains('rl-toggle')) {
          var on = b.getAttribute('data-val') !== '1';
          b.setAttribute('data-val', on ? '1' : '0');
          b.textContent = on ? '开' : '关';
          b.classList.toggle('on', on);
          cfg[k] = on;
        } else {
          U.$$('[data-key="' + k + '"]', mask).forEach(function (x) { x.classList.remove('on'); });
          b.classList.add('on');
          var opt = defs.filter(function (f) { return f.key === k; })[0];
          var found = opt.options.filter(function (o) { return String(o.v) === v; })[0];
          cfg[k] = found ? found.v : v;
        }
        SFX.tap();
      });
    });
    $('[data-cancel]', mask).addEventListener('click', function () { mask.remove(); });
    $('[data-ok]', mask).addEventListener('click', function () {
      mask.remove();
      cb && cb({ config: cfg, isPublic: isPublic });
    });
  }

  global.Rules = {
    DEFS: DEFS, get: get, defaults: defaults, withConfig: withConfig,
    label: label, configure: configure
  };
})(window);
