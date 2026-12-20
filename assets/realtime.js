/* ============================================================
 * realtime.js — 高级联机引擎
 * 在 PostgREST 轮询之上提供接近实时的体验：
 *  · 自适应频率：有动作时极快，空闲时降频省流量
 *  · 事件总线：思考中/输入中/表情/悔棋请求/投票等瞬时信号
 *  · 在线心跳：last_seen 判断在线/离开
 *  · 延迟测量：显示与云端的往返延迟
 *  · 断线重连：指数退避 + 页面回前台立即同步
 *  · 变更签名：状态没变就不触发重绘
 * ============================================================ */
(function (global) {
  'use strict';

  var C = global.GameCloud;
  if (!C) throw new Error('realtime.js 需要 cloud.js 先加载');

  function now() { return Date.now(); }

  /* ---------------- RealtimeRoom ---------------- */
  function RealtimeRoom(code, opts) {
    opts = opts || {};
    this.code = code;
    this.fastMs = opts.fastMs || 150;      // 活跃期轮询
    this.slowMs = opts.slowMs || 1100;     // 空闲期轮询
    this.idleAfter = opts.idleAfter || 6000; // 多久无动作转入空闲
    this.heartbeatMs = 5000;
    this.onState = opts.onState || function () {};
    this.onPlayers = opts.onPlayers || function () {};
    this.onEvent = opts.onEvent || function () {};
    this.onStatus = opts.onStatus || function () {};
    this.pollFn = opts.pollFn || null;     // 可选的额外数据拉取（画笔/聊天等）

    this.lastSig = '';
    this.lastEventId = 0;
    this.lastActivity = now();
    this.latency = 0;
    this.connected = false;
    this.running = false;
    this.failCount = 0;
    this._timer = null;
    this._hb = null;
    this._visHandler = null;
    this._playerSig = '';
    this._inflight = false;
    this._queued = false;
    this.localLive = false;   // 同设备其它窗口是否通过本机广播同步过
    this._bc = null;
    this.netMode = '云端轮询';
  }

  RealtimeRoom.prototype.noteActivity = function () { this.lastActivity = now(); };

  // 立即同步一次（写操作后、页面回前台、收到可见变化时使用）
  RealtimeRoom.prototype.syncNow = function () { this.noteActivity(); this._tick(true); };

  RealtimeRoom.prototype._sig = function (obj) {
    // 用 updated_at + state 字符长度 + 关键计数做轻量签名
    if (!obj) return 'null';
    return (obj.updated_at || '') + '|' + JSON.stringify(obj.state || {}).length +
      '|' + (obj.status || '') + '|' + (obj.guest || '') + '|' + (obj.is_public ? 1 : 0);
  };

  RealtimeRoom.prototype.start = function () {
    if (this.running) return;
    this.running = true;
    var self = this;
    this._tick();
    this._hb = setInterval(function () { self._heartbeat(); }, this.heartbeatMs);

    // 页面切回前台立即同步
    this._visHandler = function () {
      if (!document.hidden) self.syncNow();
    };
    document.addEventListener('visibilitychange', this._visHandler);

    // 同设备多窗口：本机广播即时互达，随后再向云端确认（跨设备仍走轮询）
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this._bc = new BroadcastChannel('gamehall_room_' + this.code);
        this._bc.onmessage = function (e) { self._onLocal(e.data || {}); };
      } catch (e) { this._bc = null; }
    }
    this.onStatus({ connected: this.connected, latency: this.latency });
  };

  RealtimeRoom.prototype.stop = function () {
    this.running = false;
    clearTimeout(this._timer);
    clearInterval(this._hb);
    if (this._visHandler) document.removeEventListener('visibilitychange', this._visHandler);
    if (this._bc) { try { this._bc.close(); } catch (e) {} this._bc = null; }
  };

  /* ---------- 本机直连（同设备多窗口） ---------- */
  RealtimeRoom.prototype._broadcast = function (kind, data) {
    if (!this._bc) return;
    try { this._bc.postMessage({ kind: kind, data: data, from: C.getPlayer().id }); } catch (e) {}
  };

  RealtimeRoom.prototype._onLocal = function (d) {
    if (!this.running) return;
    var self = this;
    if (d.kind === 'room' && d.room) {
      this.noteActivity();
      this.localLive = true;
      this.netMode = '本机直连 + 云端确认';
      var sig = this._sig(d.room);
      if (sig !== this.lastSig) {
        this.lastSig = sig;
        this.latency = 1;
        this.onStatus({ connected: true, latency: 1, local: true, mode: this.netMode });
        this.onState(d.room);
      }
      // 云端再确认一次，保证权威状态不被本地窗口覆盖
      this._tick(true);
    } else if (d.kind === 'event' && d.event) {
      if (d.event.id && d.event.id > this.lastEventId) this.lastEventId = d.event.id;
      this.noteActivity();
      this.onEvent(d.event);
    }
  };

  RealtimeRoom.prototype.networkInfo = function () {
    return { mode: this.netMode, latency: this.latency, fastMs: this.fastMs, local: this.localLive };
  };

  RealtimeRoom.prototype._interval = function () {
    return (now() - this.lastActivity < this.idleAfter) ? this.fastMs : this.slowMs;
  };

  RealtimeRoom.prototype._schedule = function (delay) {
    var self = this;
    clearTimeout(this._timer);
    this._timer = setTimeout(function () { self._tick(); }, delay == null ? this._interval() : delay);
  };

  RealtimeRoom.prototype._tick = function (force) {
    if (!this.running) return;
    // 防堆叠：上一轮请求还没回来就不再叠加，改为排队一次「立即同步」
    if (this._inflight) { this._queued = true; return; }
    this._inflight = true;
    var self = this;
    var t0 = now();
    var hidden = document.hidden && !force;

    // 三路并行：房间状态 / 玩家列表 / 瞬时事件，一个往返全部拿齐（比串行少 2 个 RTT）
    var pRoom = hidden ? Promise.resolve(null) : C.getRoom(this.code).catch(function () { return undefined; });
    var pPlayers = hidden ? Promise.resolve(null) : C.getPlayers(this.code).catch(function () { return undefined; });
    var pEvents = this._pollEvents().catch(function () {});

    Promise.all([pRoom, pPlayers, pEvents])
      .then(function (res) {
        if (!self.running) return;
        var room = res[0], players = res[1];
        if (room === null && hidden) return;          // 隐藏时的 null 不当作解散
        if (room === undefined) throw new Error('room fetch failed');
        self.latency = now() - t0;

        if (!room) { self.onStatus({ gone: true }); self.stop(); return; }

        var wasConnected = self.connected;
        self.connected = true;
        self.failCount = 0;
        if (!wasConnected) self.onStatus({ connected: true, latency: self.latency, recovered: true });

        var sig = self._sig(room);
        if (sig !== self.lastSig) {
          self.lastSig = sig;
          self.onState(room);
        }
        if (players) {
          var psig = players.map(function (p) { return p.player_id + ':' + (p.ready ? 1 : 0) + ':' + (p.last_seen || '').slice(0, 16); }).join('|');
          if (psig !== self._playerSig) { self._playerSig = psig; self.onPlayers(players); }
        }
        if (self.pollFn) return self.pollFn(room);
      })
      .catch(function () {
        if (!self.running) return;
        self.failCount++;
        if (self.failCount >= 3 && self.connected) {
          self.connected = false;
          self.onStatus({ connected: false, latency: self.latency });
        }
      })
      .finally(function () {
        self._inflight = false;
        if (!self.running) return;
        if (self._queued) { self._queued = false; self._schedule(0); }
        else self._schedule();
      });
  };

  RealtimeRoom.prototype._pollEvents = function () {
    var self = this;
    return C.db.from('room_events').select('*')
      .eq('room_code', this.code)
      .gt('id', this.lastEventId)
      .order('id', { ascending: true })
      .limit(30)
      .then(function (res) {
        if (res.error) return;
        var rows = res.data || [];
        rows.forEach(function (ev) {
          if (ev.id > self.lastEventId) self.lastEventId = ev.id;
          self.onEvent(ev);
        });
      });
  };

  RealtimeRoom.prototype._heartbeat = function () {
    if (!this.running || document.hidden) return;
    var p = C.getPlayer();
    C.db.from('room_players').update({ last_seen: new Date().toISOString() })
      .eq('room_code', this.code).eq('player_id', p.id).then(function () {});
  };

  /* ---------- 事件发布 ---------- */
  RealtimeRoom.prototype.emit = function (kind, payload) {
    this.noteActivity();
    var self = this;
    var p = C.getPlayer();
    return C.db.from('room_events').insert({
      room_code: this.code, actor: p.id, kind: kind, payload: payload || {}
    }).select().then(function (res) {
      var row = res && res.data && res.data[0];
      if (row) {
        if (row.id > self.lastEventId) self.lastEventId = row.id;
        self._broadcast('event', row);
      }
      return res;
    });
  };

  // 只保留最近 N 条事件，防止表无限增长
  RealtimeRoom.prototype.prune = function () {
    var self = this;
    return C.db.from('room_events').select('id')
      .eq('room_code', this.code).order('id', { ascending: false }).limit(60)
      .then(function (res) {
        var ids = (res.data || []).map(function (r) { return r.id; });
        if (!ids.length) return;
        var keep = ids[ids.length - 1];
        return C.db.from('room_events').delete()
          .eq('room_code', self.code).lt('id', keep);
      });
  };

  /* ---------- 状态写入（带活动标记 + 立即同步） ---------- */
  RealtimeRoom.prototype.write = function (state, extra) {
    this.noteActivity();
    var self = this;
    return C.updateRoomState(this._roomId || this.roomId, state, extra).then(function (r) {
      self._broadcast('room', r);
      self.syncNow();
      return r;
    });
  };

  RealtimeRoom.prototype.setRoomId = function (id) { this._roomId = id; return this; };

  /* ---------- 在线状态工具 ---------- */
  function isOnline(players, pid) {
    var p = players.filter(function (x) { return x.player_id === pid; })[0];
    if (!p || !p.last_seen) return false;
    return (now() - new Date(p.last_seen).getTime()) < 15000;
  }

  /* ---------- 延迟徽标 ---------- */
  function attachLatencyBadge(rt, container) {
    var el = document.createElement('span');
    el.className = 'status-pill latency-badge';
    el.style.cssText = 'margin-left:8px;font-size:11px;padding:4px 9px';
    el.title = '跨设备走云端轮询；同一台设备的多个窗口通过本机广播即时同步';
    (container || document.body).appendChild(el);
    function paint() {
      var ms = rt.latency;
      var local = rt.localLive && ms <= 5;
      var bars = local ? '⚡' : (ms < 250 ? '▂▄▆█' : ms < 500 ? '▂▄▆' : ms < 900 ? '▂▄' : '▂');
      el.innerHTML = '<span style="color:' + (local ? 'var(--gold)' : ms < 400 ? 'var(--accent)' : ms < 800 ? 'var(--gold)' : 'var(--danger)') + '">' +
        bars + '</span> ' + ms + 'ms';
    }
    rt.onStatus = (function (prev) {
      return function (s) { prev(s); paint(); };
    })(rt.onStatus);
    paint();
    setInterval(paint, 1500);
    return el;
  }

  /* ---------- 表情弹幕 ---------- */
  function mountEmoteLayer(rt) {
    var layer = document.createElement('div');
    layer.className = 'emote-layer';
    document.body.appendChild(layer);
    rt._emoteLayer = layer;
    rt.onEvent = (function (prev) {
      return function (ev) {
        prev(ev);
        if (ev.kind === 'emote' && ev.payload && ev.payload.text) {
          var d = document.createElement('div');
          d.className = 'emote-fly';
          d.textContent = ev.payload.text;
          d.style.left = (10 + Math.random() * 70) + '%';
          layer.appendChild(d);
          setTimeout(function () { d.remove(); }, 2600);
        }
      };
    })(rt.onEvent);
    return layer;
  }

  function emoteBar(rt, emotes) {
    var bar = document.createElement('div');
    bar.className = 'emote-bar';
    emotes.forEach(function (e) {
      var b = document.createElement('button');
      b.className = 'btn btn-ghost btn-sm';
      b.textContent = e;
      b.addEventListener('click', function () { rt.emit('emote', { text: e }); SFX.tap(); });
      bar.appendChild(b);
    });
    document.body.appendChild(bar);
    return bar;
  }

  global.Realtime = {
    RealtimeRoom: RealtimeRoom,
    isOnline: isOnline,
    attachLatencyBadge: attachLatencyBadge,
    mountEmoteLayer: mountEmoteLayer,
    emoteBar: emoteBar
  };
})(window);
