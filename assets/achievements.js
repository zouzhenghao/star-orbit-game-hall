/* ============================================================
 * achievements.js — 战绩上报 + 成就系统（跨游戏长期留存）
 * 战绩存云端 player_stats；成就解锁状态本地缓存并由战绩推导。
 * ============================================================ */
(function (global) {
  'use strict';

  var C = global.GameCloud;
  var KEY = 'gamehall_ach_v1';
  var RANK_GAMES = ['flappy', 'snake', 'tetris', 'game2048'];
  var BATTLE_GAMES = ['gomoku', 'connect4', 'xiangqi', 'reversi', 'jungle', 'battleship', 'uno', 'drawguess', 'spy'];

  /* 成就定义：need 返回 {cur, max}，unlocked 由 cur>=max 决定 */
  var DEF = [
    { id: 'first_win', icon: '🥇', name: '初露锋芒', desc: '赢得第一场对局', need: function (s) { return { cur: s.totalWins, max: 1 }; } },
    { id: 'win_10', icon: '🏅', name: '渐入佳境', desc: '累计获胜 10 场', need: function (s) { return { cur: s.totalWins, max: 10 }; } },
    { id: 'win_50', icon: '🎖️', name: '身经百战', desc: '累计获胜 50 场', need: function (s) { return { cur: s.totalWins, max: 50 }; } },
    { id: 'win_100', icon: '👑', name: '百战不殆', desc: '累计获胜 100 场', need: function (s) { return { cur: s.totalWins, max: 100 }; } },
    { id: 'plays_20', icon: '🎮', name: '乐此不疲', desc: '累计对局 20 场', need: function (s) { return { cur: s.totalPlays, max: 20 }; } },
    { id: 'plays_100', icon: '🔥', name: '游戏达人', desc: '累计对局 100 场', need: function (s) { return { cur: s.totalPlays, max: 100 }; } },
    { id: 'streak_3', icon: '⚡', name: '三连胜', desc: '连续获胜 3 场', need: function (s) { return { cur: s.bestStreak, max: 3 }; } },
    { id: 'streak_5', icon: '🌪️', name: '势不可挡', desc: '连续获胜 5 场', need: function (s) { return { cur: s.bestStreak, max: 5 }; } },
    { id: 'all_rounder', icon: '🌟', name: '全能选手', desc: '在 4 款不同游戏各赢过一场', need: function (s) { return { cur: s.gamesWon, max: 4 }; } },
    { id: 'gomoku_5', icon: '⚫', name: '五子连珠', desc: '五子棋获胜 5 场', need: function (s) { return { cur: w(s, 'gomoku'), max: 5 }; } },
    { id: 'c4_5', icon: '🔴', name: '四子连珠', desc: '四子棋获胜 5 场', need: function (s) { return { cur: w(s, 'connect4'), max: 5 }; } },
    { id: 'xq_5', icon: '♟️', name: '象棋高手', desc: '中国象棋获胜 5 场', need: function (s) { return { cur: w(s, 'xiangqi'), max: 5 }; } },
    { id: 'rv_5', icon: '⚪', name: '翻转大师', desc: '黑白棋获胜 5 场', need: function (s) { return { cur: w(s, 'reversi'), max: 5 }; } },
    { id: 'jg_5', icon: '🦁', name: '丛林之王', desc: '斗兽棋获胜 5 场', need: function (s) { return { cur: w(s, 'jungle'), max: 5 }; } },
    { id: 'bs_5', icon: '🚢', name: '海战王牌', desc: '海战棋获胜 5 场', need: function (s) { return { cur: w(s, 'battleship'), max: 5 }; } },
    { id: 'uno_3', icon: '🃏', name: 'UNO 好手', desc: 'UNO 派对获胜 3 场', need: function (s) { return { cur: w(s, 'uno'), max: 3 }; } },
    { id: 'dg_3', icon: '🎨', name: '灵魂画手', desc: '你画我猜获胜 3 场', need: function (s) { return { cur: w(s, 'drawguess'), max: 3 }; } },
    { id: 'spy_3', icon: '🕵️', name: '火眼金睛', desc: '谁是卧底获胜 3 场', need: function (s) { return { cur: w(s, 'spy'), max: 3 }; } },
    { id: 'tetris_3k', icon: '🧱', name: '方块高手', desc: '俄罗斯方块单局达到 3000 分', need: function (s) { return { cur: b(s, 'tetris'), max: 3000 }; } },
    { id: 'snake_200', icon: '🐍', name: '蛇王', desc: '贪吃蛇单局达到 200 分', need: function (s) { return { cur: b(s, 'snake'), max: 200 }; } },
    { id: 'g2048_2048', icon: '🔢', name: '达成 2048', desc: '2048 单局达到 2048 分', need: function (s) { return { cur: b(s, 'game2048'), max: 2048 }; } },
    { id: 'flappy_50', icon: '🐦', name: '飞行达人', desc: '像素飞鸟单局达到 50 分', need: function (s) { return { cur: b(s, 'flappy'), max: 50 }; } },
    { id: 'rank_10', icon: '📈', name: '榜上有名', desc: '任一冲榜游戏进入全服前 10', need: function (s) { return { cur: s.bestRank && s.bestRank <= 10 ? 1 : 0, max: 1 }; } }
  ];

  function w(s, g) { return (s.stats[g] && s.stats[g].wins) || 0; }
  function b(s, g) { return (s.best && s.best[g]) || 0; }

  function load() {
    var def = { unlocked: {}, streak: 0, bestStreak: 0, stats: {}, best: {}, bestRank: null };
    try {
      var raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw === 'object') return Object.assign(def, raw);
    } catch (e) {}
    return def;
  }
  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
  }

  /* 把本地缓存整理成汇总，供成就判定 */
  function summarize(s) {
    var totalWins = 0, totalPlays = 0, gamesWon = 0;
    Object.keys(s.stats || {}).forEach(function (g) {
      var r = s.stats[g] || {};
      totalWins += r.wins || 0;
      totalPlays += r.plays || 0;
      if ((r.wins || 0) > 0) gamesWon++;
    });
    return {
      stats: s.stats || {}, best: s.best || {},
      totalWins: totalWins, totalPlays: totalPlays, gamesWon: gamesWon,
      bestStreak: s.bestStreak || 0, bestRank: s.bestRank || null
    };
  }

  function list() {
    var s = load();
    var sum = summarize(s);
    return DEF.map(function (d) {
      var p = d.need(sum) || { cur: 0, max: 1 };
      var cur = Math.max(0, Math.min(p.cur, p.max));
      return {
        id: d.id, icon: d.icon, name: d.name, desc: d.desc,
        cur: cur, max: p.max, done: cur >= p.max,
        at: s.unlocked[d.id] || null
      };
    });
  }

  function unlockedCount() {
    return list().filter(function (a) { return a.done; }).length;
  }

  /* 解锁弹窗 */
  function popup(a) {
    var el = document.createElement('div');
    el.className = 'ach-pop';
    el.innerHTML = '<div class="ach-pop-ic">' + a.icon + '</div>' +
      '<div><div class="ach-pop-t">成就解锁</div><div class="ach-pop-n">' + a.name + '</div></div>';
    document.body.appendChild(el);
    if (global.SFX) global.SFX.win();
    setTimeout(function () { el.classList.add('out'); }, 2600);
    setTimeout(function () { el.remove(); }, 3200);
  }

  /* 判定并记录新解锁的成就 */
  function check(quiet) {
    var s = load();
    var newly = [];
    list().forEach(function (a) {
      if (a.done && !s.unlocked[a.id]) {
        s.unlocked[a.id] = new Date().toISOString();
        newly.push(a);
      }
    });
    if (newly.length) save(s);
    if (!quiet) newly.forEach(function (a, i) { setTimeout(function () { popup(a); }, i * 700); });
    return newly;
  }

  /* 上报一局对战结果：result = 'win' | 'loss' | 'draw' */
  async function report(game, result) {
    var s = load();
    try {
      var row = await C.bumpStats(game, result);
      if (row) s.stats[game] = { wins: row.wins, losses: row.losses, draws: row.draws, plays: row.plays };
    } catch (e) {
      // 云端失败时本地仍然累计，保证体验不中断
      var cur = s.stats[game] || { wins: 0, losses: 0, draws: 0, plays: 0 };
      if (result === 'win') cur.wins++; else if (result === 'loss') cur.losses++; else cur.draws++;
      cur.plays++;
      s.stats[game] = cur;
    }
    if (result === 'win') { s.streak = (s.streak || 0) + 1; }
    else { s.streak = 0; }
    s.bestStreak = Math.max(s.bestStreak || 0, s.streak || 0);
    save(s);
    return check(false);
  }

  /* 记录冲榜游戏最佳分（本地缓存 + 尝试更新排名） */
  async function noteScore(game, score) {
    var s = load();
    var prev = (s.best && s.best[game]) || 0;
    if (score > prev) { s.best = s.best || {}; s.best[game] = score; save(s); }
    try {
      var rank = await C.rankCount(game, Math.max(score, prev));
      if (rank != null) {
        var r = rank + 1;
        if (!s.bestRank || r < s.bestRank) { s.bestRank = r; save(s); }
      }
    } catch (e) {}
    return check(false);
  }

  /* 从云端拉取权威战绩与最佳分（跨设备同步） */
  async function sync() {
    var s = load();
    try {
      var rows = await C.myStats();
      var map = {};
      (rows || []).forEach(function (r) {
        map[r.game] = { wins: r.wins, losses: r.losses, draws: r.draws, plays: r.plays };
      });
      s.stats = map;
    } catch (e) {}
    for (var i = 0; i < RANK_GAMES.length; i++) {
      var g = RANK_GAMES[i];
      try {
        var row = await C.myBest(g);
        if (row && row.score != null) { s.best = s.best || {}; s.best[g] = Math.max(s.best[g] || 0, row.score); }
        var rk = await C.rankCount(g, (s.best && s.best[g]) || 0);
        if (rk != null) {
          var pos = rk + 1;
          if ((s.best[g] || 0) > 0 && (!s.bestRank || pos < s.bestRank)) s.bestRank = pos;
        }
      } catch (e) {}
    }
    save(s);
    return check(false);
  }

  function summary() {
    var s = load();
    var sum = summarize(s);
    sum.streak = s.streak || 0;
    sum.rate = sum.totalPlays ? Math.round(sum.totalWins * 100 / sum.totalPlays) : 0;
    return sum;
  }

  global.Ach = {
    DEF: DEF, RANK_GAMES: RANK_GAMES, BATTLE_GAMES: BATTLE_GAMES,
    list: list, unlockedCount: unlockedCount, summary: summary,
    report: report, noteScore: noteScore, sync: sync, check: check
  };
})(window);
