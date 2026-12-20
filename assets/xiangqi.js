/* ============================================================
 * xiangqi.js — 中国象棋规则引擎 + AI
 *  棋盘：10 行 × 9 列，行 0 为黑方底线，行 9 为红方底线。
 *  棋子：大写 = 红方（先手），小写 = 黑方；空位为空串。
 *  r 车 / n 马 / b 相 / a 仕 / k 帅(将) / c 炮 / p 兵
 * ============================================================ */
(function (global) {
  'use strict';

  var W = 9, H = 10, N = 90;
  var START = 'rnbakabnr' + '.........' + '.c.....c.' + 'p.p.p.p.p' + '.........' +
              '.........' + 'P.P.P.P.P' + '.C.....C.' + '.........' + 'RNBAKABNR';

  var VAL = { r: 900, n: 400, b: 200, a: 200, k: 100000, c: 450, p: 100 };
  var KMV = [[-2,-1],[-2,1],[2,-1],[2,1],[-1,-2],[-1,2],[1,-2],[1,2]];
  var EMV = [[-2,-2],[-2,2],[2,-2],[2,2]];
  var AMV = [[-1,-1],[-1,1],[1,-1],[1,1]];
  var KDV = [[-1,0],[1,0],[0,-1],[0,1]];

  function sideOf(p) { return !p ? 0 : (p === p.toUpperCase() ? 1 : 2); }
  function typeOf(p) { return p.toLowerCase(); }
  function startBoard() {
    return START.split('').map(function (ch) { return ch === '.' ? '' : ch; });
  }
  function inBoard(r, c) { return r >= 0 && r < H && c >= 0 && c < W; }

  /* ---------- 伪合法走法（不检查是否送将） ---------- */
  function pseudo(board, i, out) {
    var p = board[i];
    if (!p) return;
    var side = sideOf(p), t = typeOf(p);
    var r = (i / W) | 0, c = i % W;

    function push(nr, nc) {
      if (!inBoard(nr, nc)) return;
      var j = nr * W + nc, q = board[j];
      if (q && sideOf(q) === side) return;
      out.push(i, j);
    }
    function slide(dr, dc) {
      var nr = r + dr, nc = c + dc;
      while (inBoard(nr, nc)) {
        var j = nr * W + nc, q = board[j];
        if (!q) { out.push(i, j); }
        else { if (sideOf(q) !== side) out.push(i, j); break; }
        nr += dr; nc += dc;
      }
    }

    if (t === 'r') {
      slide(1, 0); slide(-1, 0); slide(0, 1); slide(0, -1);
    } else if (t === 'c') {
      for (var d = 0; d < 4; d++) {
        var dr = KDV[d][0], dc = KDV[d][1];
        var nr = r + dr, nc = c + dc, jumped = false;
        while (inBoard(nr, nc)) {
          var j = nr * W + nc, q = board[j];
          if (!jumped) {
            if (!q) out.push(i, j); else jumped = true;
          } else if (q) {
            if (sideOf(q) !== side) out.push(i, j);
            break;
          }
          nr += dr; nc += dc;
        }
      }
    } else if (t === 'n') {
      for (var k = 0; k < 8; k++) {
        var dr2 = KMV[k][0], dc2 = KMV[k][1];
        var nr2 = r + dr2, nc2 = c + dc2;
        if (!inBoard(nr2, nc2)) continue;
        var lr = Math.abs(dr2) === 2 ? r + dr2 / 2 : r;
        var lc = Math.abs(dc2) === 2 ? c + dc2 / 2 : c;
        if (board[lr * W + lc]) continue;      // 别马腿
        push(nr2, nc2);
      }
    } else if (t === 'b') {
      for (var e = 0; e < 4; e++) {
        var nr3 = r + EMV[e][0], nc3 = c + EMV[e][1];
        if (!inBoard(nr3, nc3)) continue;
        if (side === 1 && nr3 < 5) continue;   // 相不过河
        if (side === 2 && nr3 > 4) continue;
        if (board[(r + EMV[e][0] / 2) * W + (c + EMV[e][1] / 2)]) continue; // 塞象眼
        push(nr3, nc3);
      }
    } else if (t === 'a') {
      for (var a = 0; a < 4; a++) {
        var nr4 = r + AMV[a][0], nc4 = c + AMV[a][1];
        if (nc4 < 3 || nc4 > 5) continue;
        if (side === 1 && nr4 < 7) continue;
        if (side === 2 && nr4 > 2) continue;
        push(nr4, nc4);
      }
    } else if (t === 'k') {
      for (var kk = 0; kk < 4; kk++) {
        var nr5 = r + KDV[kk][0], nc5 = c + KDV[kk][1];
        if (nc5 < 3 || nc5 > 5) continue;
        if (side === 1 && nr5 < 7) continue;
        if (side === 2 && nr5 > 2) continue;
        push(nr5, nc5);
      }
    } else if (t === 'p') {
      var fwd = side === 1 ? -1 : 1;
      push(r + fwd, c);
      var crossed = side === 1 ? r <= 4 : r >= 5;
      if (crossed) { push(r, c - 1); push(r, c + 1); }
    }
  }

  /* ---------- 是否被将军（含飞将） ---------- */
  function inCheck(board, side) {
    var king = side === 1 ? 'K' : 'k';
    var ki = board.indexOf(king);
    if (ki < 0) return true;
    var kr = (ki / W) | 0, kc = ki % W;
    var enemy = side === 1 ? 2 : 1;

    // 直线：车、炮、飞将
    for (var d = 0; d < 4; d++) {
      var dr = KDV[d][0], dc = KDV[d][1];
      var nr = kr + dr, nc = kc + dc, first = '', second = '';
      while (inBoard(nr, nc)) {
        var q = board[nr * W + nc];
        if (q) { if (!first) first = q; else { second = q; break; } }
        nr += dr; nc += dc;
      }
      if (first && sideOf(first) === enemy) {
        var ft = typeOf(first);
        if (ft === 'r') return true;
        if (ft === 'k' && dr !== 0) return true;   // 白脸将（两王不能照面）
      }
      if (second && sideOf(second) === enemy && typeOf(second) === 'c') return true;
    }

    // 马
    for (var k = 0; k < 8; k++) {
      var dr2 = KMV[k][0], dc2 = KMV[k][1];
      var nr2 = kr + dr2, nc2 = kc + dc2;
      if (!inBoard(nr2, nc2)) continue;
      var q2 = board[nr2 * W + nc2];
      if (!q2 || sideOf(q2) !== enemy || typeOf(q2) !== 'n') continue;
      var lr = Math.abs(dr2) === 2 ? kr + dr2 / 2 : kr;
      var lc = Math.abs(dc2) === 2 ? kc + dc2 / 2 : kc;
      if (!board[lr * W + lc]) return true;
    }

    // 兵
    var ep = side === 1 ? 'p' : 'P';
    var pr = side === 1 ? kr - 1 : kr + 1;
    if (inBoard(pr, kc) && board[pr * W + kc] === ep) return true;
    if (kc > 0 && board[kr * W + kc - 1] === ep) return true;
    if (kc < W - 1 && board[kr * W + kc + 1] === ep) return true;

    return false;
  }

  /* ---------- 合法走法（过滤送将） ---------- */
  function legalMoves(board, side) {
    var raw = [];
    for (var i = 0; i < N; i++) if (sideOf(board[i]) === side) pseudo(board, i, raw);
    var res = [];
    for (var k = 0; k < raw.length; k += 2) {
      var f = raw[k], t = raw[k + 1], cap = board[t];
      board[t] = board[f]; board[f] = '';
      if (!inCheck(board, side)) res.push(f, t);
      board[f] = board[t]; board[t] = cap;
    }
    return res;
  }

  function movesFrom(board, from) {
    var side = sideOf(board[from]);
    if (!side) return [];
    var raw = [], res = [];
    pseudo(board, from, raw);
    for (var k = 0; k < raw.length; k += 2) {
      var t = raw[k + 1], cap = board[t];
      board[t] = board[from]; board[from] = '';
      if (!inCheck(board, side)) res.push(t);
      board[from] = board[t]; board[t] = cap;
    }
    return res;
  }

  function hasLegal(board, side) { return legalMoves(board, side).length > 0; }

  /* ---------- 评估 ---------- */
  function pst(p, i) {
    var t = typeOf(p), r = (i / W) | 0, c = i % W, side = sideOf(p);
    var rr = side === 1 ? r : 9 - r;   // 0 = 己方底线，9 = 对方底线
    switch (t) {
      case 'p':
        if (rr >= 5) return 90 + (rr - 5) * 22 + (4 - Math.abs(c - 4)) * 8;
        return 0;
      case 'n': return (4 - Math.abs(c - 4)) * 7 + (rr >= 2 && rr <= 7 ? 12 : 0);
      case 'r': return (rr >= 4 ? 12 : 0) + (c === 3 || c === 5 ? 5 : 0);
      case 'c': return (rr >= 2 && rr <= 7 ? 10 : 0) + (c === 4 ? 6 : 0);
      case 'a': return rr <= 2 ? 10 : 0;
      case 'b': return rr <= 3 ? 8 : 0;
      default: return 0;
    }
  }

  function evaluate(board, side) {
    var s = 0;
    for (var i = 0; i < N; i++) {
      var p = board[i];
      if (!p) continue;
      var v = VAL[typeOf(p)] + pst(p, i);
      s += sideOf(p) === side ? v : -v;
    }
    return s;
  }

  /* ---------- 搜索 ---------- */
  function orderMoves(board, moves) {
    var arr = [];
    for (var k = 0; k < moves.length; k += 2) {
      var f = moves[k], t = moves[k + 1], cap = board[t];
      arr.push({ f: f, t: t, w: cap ? VAL[typeOf(cap)] * 10 - VAL[typeOf(board[f])] : 0 });
    }
    arr.sort(function (a, b) { return b.w - a.w; });
    return arr;
  }

  function search(board, side, depth, alpha, beta, ply) {
    var moves = legalMoves(board, side);
    if (!moves.length) return -(99000 - ply);      // 无子可动 = 负（困毙也算负）
    if (depth <= 0) return evaluate(board, side);
    var arr = orderMoves(board, moves);
    var other = side === 1 ? 2 : 1;
    var best = -Infinity;
    for (var i = 0; i < arr.length; i++) {
      var f = arr[i].f, t = arr[i].t, cap = board[t];
      board[t] = board[f]; board[f] = '';
      var v = -search(board, other, depth - 1, -beta, -alpha, ply + 1);
      board[f] = board[t]; board[t] = cap;
      if (v > best) best = v;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  function aiMove(board, side, level) {
    var depth = level === 'easy' ? 1 : (level === 'hard' ? 3 : 2);
    var moves = legalMoves(board, side);
    if (!moves.length) return null;
    var arr = orderMoves(board, moves);
    var other = side === 1 ? 2 : 1;
    var best = null, bestVal = -Infinity, alpha = -Infinity;
    var noise = level === 'easy' ? 120 : (level === 'normal' ? 25 : 4);
    for (var i = 0; i < arr.length; i++) {
      var f = arr[i].f, t = arr[i].t, cap = board[t];
      board[t] = board[f]; board[f] = '';
      var v = -search(board, other, depth - 1, -Infinity, -alpha, 1);
      board[f] = board[t]; board[t] = cap;
      v += Math.random() * noise;
      if (v > bestVal) { bestVal = v; best = { from: f, to: t }; }
      if (v > alpha) alpha = v;
    }
    return best;
  }

  global.Xiangqi = {
    W: W, H: H, N: N,
    startBoard: startBoard, sideOf: sideOf, typeOf: typeOf,
    legalMoves: legalMoves, movesFrom: movesFrom, hasLegal: hasLegal,
    inCheck: inCheck, evaluate: evaluate, aiMove: aiMove
  };
})(window);
