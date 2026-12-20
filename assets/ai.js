/* ============================================================
 * ai.js — 本地 AI 对手（无需服务器， instant 响应）
 *  · GomokuAI：棋型启发式 + 攻防评分 + 难度分级
 *  · Connect4AI：Minimax + Alpha-Beta + 威胁评估
 * ============================================================ */
(function (global) {
  'use strict';

  /* ---------------- 五子棋 AI ---------------- */
  var GomokuAI = (function () {
    var N = 15;

    // 评估一条线：返回该线对于 color 的分数
    function evalLine(cells, color) {
      var opp = color === 1 ? 2 : 1;
      var hasOpp = false, cnt = 0, open = 0;
      for (var i = 0; i < cells.length; i++) {
        var v = cells[i];
        if (v === opp) { if (cnt > 0) { open++; break; } hasOpp = true; cnt = 0; continue; }
        if (v === color) cnt++;
        else if (cnt > 0) { open++; break; }
      }
      if (cnt === 0) return 0;
      // 从另一端也数开放
      for (var j = cells.length - 1; j >= 0; j--) {
        if (cells[j] === opp) break;
        if (cells[j] === 0) { open++; break; }
      }
      var base = [0, 1, 12, 120, 1200, 100000][cnt] || 100000;
      if (cnt >= 5) return 1000000;
      if (open === 0) return base * 0.15;
      if (open === 1) return base * 0.6;
      return base * 2;
    }

    function scorePoint(board, r, c, color) {
      var opp = color === 1 ? 2 : 1;
      var total = 0;
      var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
      for (var d = 0; d < 4; d++) {
        var dr = dirs[d][0], dc = dirs[d][1];
        var mine = [], theirs = [];
        for (var k = -4; k <= 4; k++) {
          if (k === 0) { mine.push(color); theirs.push(opp); continue; }
          var rr = r + dr * k, cc = c + dc * k;
          var v = (rr >= 0 && rr < N && cc >= 0 && cc < N) ? board[rr * N + cc] : 3;
          mine.push(v); theirs.push(v);
        }
        total += evalLine(mine, color) * 1.1;   // 进攻
        total += evalLine(theirs, opp) * 1.0;   // 防守
      }
      return total;
    }

    // 找出立即获胜/必须防守的点
    function findImmediate(board, color) {
      var opp = color === 1 ? 2 : 1;
      for (var pass = 0; pass < 2; pass++) {
        var target = pass === 0 ? color : opp;
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
          if (board[r * N + c]) continue;
          board[r * N + c] = target;
          var win = checkWin(board, r * N + c, target);
          board[r * N + c] = 0;
          if (win) return r * N + c;
        }
      }
      return -1;
    }

    function checkWin(board, idx, color) {
      var r = Math.floor(idx / N), c = idx % N;
      var dirs = [[1,0],[0,1],[1,1],[1,-1]];
      for (var d = 0; d < 4; d++) {
        var dr = dirs[d][0], dc = dirs[d][1], n = 1;
        for (var s = 1; s < 5; s++) {
          var rr = r+dr*s, cc = c+dc*s;
          if (rr<0||rr>=N||cc<0||cc>=N||board[rr*N+cc]!==color) break;
          n++;
        }
        for (var s2 = 1; s2 < 5; s2++) {
          var rr2 = r-dr*s2, cc2 = c-dc*s2;
          if (rr2<0||rr2>=N||cc2<0||cc2>=N||board[rr2*N+cc2]!==color) break;
          n++;
        }
        if (n >= 5) return true;
      }
      return false;
    }

    function candidates(board) {
      var out = [];
      var any = board.some(function (v) { return v !== 0; });
      if (!any) return [Math.floor(N / 2) * N + Math.floor(N / 2)];
      for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
        if (board[r * N + c]) continue;
        var near = false;
        for (var dr = -2; dr <= 2 && !near; dr++) for (var dc = -2; dc <= 2; dc++) {
          var rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < N && cc >= 0 && cc < N && board[rr * N + cc]) { near = true; break; }
        }
        if (near) out.push(r * N + c);
      }
      return out.length ? out : [Math.floor(N / 2) * N + Math.floor(N / 2)];
    }

    function move(board, color, level) {
      level = level || 'normal';
      var cand = candidates(board);
      if (!cand.length) return -1;
      var imm = findImmediate(board, color);
      if (imm >= 0) return imm;

      if (level === 'easy') {
        // 简单：优先进攻分，加随机扰动，偶尔漏防
        var scored = cand.map(function (idx) {
          return { idx: idx, sc: scorePoint(board, Math.floor(idx/N), idx%N, color) * 0.6 + Math.random() * 900 };
        });
        scored.sort(function (a, b) { return b.sc - a.sc; });
        return scored[Math.floor(Math.random() * Math.min(3, scored.length))].idx;
      }

      var best = -1, bestScore = -Infinity;
      for (var i = 0; i < cand.length; i++) {
        var idx = cand[i], r = Math.floor(idx / N), c = idx % N;
        var sc = scorePoint(board, r, c, color);
        if (level === 'hard') {
          //  harder：对候选再模拟对手最佳应手（1 层搜索）
          board[idx] = color;
          var opp = color === 1 ? 2 : 1;
          var reply = -1, replyScore = -Infinity;
          var oc = candidates(board);
          for (var k = 0; k < oc.length; k++) {
            var oi = oc[k], rs = scorePoint(board, Math.floor(oi/N), oi%N, opp);
            if (rs > replyScore) { replyScore = rs; reply = oi; }
          }
          sc -= replyScore * 0.5;
          board[idx] = 0;
        }
        sc += Math.random() * 8;
        if (sc > bestScore) { bestScore = sc; best = idx; }
      }
      return best;
    }
    return { move: move, checkWin: checkWin };
  })();

  /* ---------------- 四子棋 AI ---------------- */
  var Connect4AI = (function () {
    var COLS = 7, ROWS = 6;

    function boardGet(b, r, c) { return b[r * COLS + c]; }
    function firstEmpty(b, col) {
      for (var r = ROWS - 1; r >= 0; r--) if (!b[r * COLS + col]) return r;
      return -1;
    }
    function checkWin(b, idx, v) {
      var r = Math.floor(idx / COLS), c = idx % COLS;
      var dirs = [[1,0],[0,1],[1,1],[1,-1]];
      for (var d = 0; d < 4; d++) {
        var dr = dirs[d][0], dc = dirs[d][1], n = 1;
        for (var s = 1; s < 4; s++) {
          var rr=r+dr*s, cc=c+dc*s;
          if (rr<0||rr>=ROWS||cc<0||cc>=COLS||b[rr*COLS+cc]!==v) break;
          n++;
        }
        for (var s2=1;s2<4;s2++) {
          var rr2=r-dr*s2, cc2=c-dc*s2;
          if (rr2<0||rr2>=ROWS||cc2<0||cc2>=COLS||b[rr2*COLS+cc2]!==v) break;
          n++;
        }
        if (n >= 4) return true;
      }
      return false;
    }

    function evalBoard(b, me) {
      var opp = me === 1 ? 2 : 1, score = 0;
      // 中心列加权
      for (var r = 0; r < ROWS; r++) if (b[r * COLS + 3] === me) score += 6;
      // 评估所有 4 连窗口
      function windowScore(w) {
        var m = 0, o = 0;
        for (var i = 0; i < 4; i++) { if (w[i] === me) m++; else if (w[i] === opp) o++; }
        if (m && o) return 0;
        if (m === 4) return 100000;
        if (o === 4) return -100000;
        if (m === 3) return 60;
        if (m === 2) return 10;
        if (o === 3) return -80;
        if (o === 2) return -12;
        return 0;
      }
      for (var r2 = 0; r2 < ROWS; r2++) for (var c2 = 0; c2 < COLS; c2++) {
        if (c2 <= 3) score += windowScore([b[r2*COLS+c2],b[r2*COLS+c2+1],b[r2*COLS+c2+2],b[r2*COLS+c2+3]]);
        if (r2 <= 2) score += windowScore([b[r2*COLS+c2],b[(r2+1)*COLS+c2],b[(r2+2)*COLS+c2],b[(r2+3)*COLS+c2]]);
        if (r2 <= 2 && c2 <= 3) score += windowScore([b[r2*COLS+c2],b[(r2+1)*COLS+c2+1],b[(r2+2)*COLS+c2+2],b[(r2+3)*COLS+c2+3]]);
        if (r2 <= 2 && c2 >= 3) score += windowScore([b[r2*COLS+c2],b[(r2+1)*COLS+c2-1],b[(r2+2)*COLS+c2-2],b[(r2+3)*COLS+c2-3]]);
      }
      return score;
    }

    function minimax(b, depth, alpha, beta, maximizing, me) {
      var opp = me === 1 ? 2 : 1;
      var full = true;
      for (var c = 0; c < COLS; c++) if (firstEmpty(b, c) >= 0) { full = false; break; }
      if (depth === 0 || full) return evalBoard(b, me);
      var best = maximizing ? -Infinity : Infinity;
      for (var col = 0; col < COLS; col++) {
        var r = firstEmpty(b, col);
        if (r < 0) continue;
        var idx = r * COLS + col;
        var player = maximizing ? me : opp;
        b[idx] = player;
        var val;
        if (checkWin(b, idx, player)) val = maximizing ? 100000 + depth : -100000 - depth;
        else val = minimax(b, depth - 1, alpha, beta, !maximizing, me);
        b[idx] = 0;
        best = maximizing ? Math.max(best, val) : Math.min(best, val);
        if (maximizing) alpha = Math.max(alpha, best); else beta = Math.min(beta, best);
        if (beta <= alpha) break;
      }
      return best;
    }

    function move(board, me, level) {
      var depth = level === 'easy' ? 1 : level === 'hard' ? 6 : 3;
      var copy = board.slice();
      // 立即获胜 / 立即防守
      var opp = me === 1 ? 2 : 1;
      for (var pass = 0; pass < 2; pass++) {
        var p = pass === 0 ? me : opp;
        for (var c = 0; c < COLS; c++) {
          var r = firstEmpty(copy, c);
          if (r < 0) continue;
          copy[r * COLS + c] = p;
          var w = checkWin(copy, r * COLS + c, p);
          copy[r * COLS + c] = 0;
          if (w) return c;
        }
      }
      if (level === 'easy' && Math.random() < 0.35) {
        var avail = [];
        for (var c2 = 0; c2 < COLS; c2++) if (firstEmpty(copy, c2) >= 0) avail.push(c2);
        return avail[Math.floor(Math.random() * avail.length)];
      }
      var bestCol = -1, bestVal = -Infinity;
      for (var col2 = 0; col2 < COLS; col2++) {
        var r2 = firstEmpty(copy, col2);
        if (r2 < 0) continue;
        copy[r2 * COLS + col2] = me;
        var val = minimax(copy, depth - 1, -Infinity, Infinity, false, me);
        copy[r2 * COLS + col2] = 0;
        val += Math.random() * 0.5;
        if (val > bestVal) { bestVal = val; bestCol = col2; }
      }
      return bestCol < 0 ? 0 : bestCol;
    }
    return { move: move, checkWin: checkWin };
  })();

  global.AI = { Gomoku: GomokuAI, Connect4: Connect4AI };
})(window);
