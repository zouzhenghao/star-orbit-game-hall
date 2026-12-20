/* ============================================================
 * cloud.js — 云服务初始化与公共数据层
 * WorkBuddy Cloud SDK（CDN IIFE 版）。房间/分数/画笔均存云端 PostgreSQL。
 * ============================================================ */

(function (global) {
  'use strict';

  var PUBLIC_CONFIG = {
    endpoint: 'https://game-hall-52203.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_DMyfGk3zfpzBjt0HSIuPXF_v0x6Tv52BJkqsixAAyPvymrJNj68O9m8'
  };

  if (!global.WorkBuddyCloud || !global.WorkBuddyCloud.createWorkBuddyCloud) {
    throw new Error('云服务 SDK 未加载，请检查网络后刷新页面。');
  }

  var cloud = global.WorkBuddyCloud.createWorkBuddyCloud({
    endpoint: PUBLIC_CONFIG.endpoint,
    oauthRelayBaseUrl: PUBLIC_CONFIG.oauthRelayBaseUrl,
    publishableKey: PUBLIC_CONFIG.publishableKey
  });

  var db = cloud.database;

  function unwrap(res) {
    if (res && res.error) throw res.error;
    return res ? res.data : null;
  }

  /* ---------- 玩家身份（本地展示用昵称与 ID，非登录凭据） ---------- */
  var PLAYER_KEY = 'gamehall_player_v1';

  function makeId() {
    return 'p_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }

  function getPlayer() {
    try {
      var raw = localStorage.getItem(PLAYER_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    var p = { id: makeId(), name: '' };
    try { localStorage.setItem(PLAYER_KEY, JSON.stringify(p)); } catch (e) {}
    return p;
  }

  function setPlayerName(name) {
    var p = getPlayer();
    p.name = String(name || '').trim().slice(0, 12) || '玩家';
    try { localStorage.setItem(PLAYER_KEY, JSON.stringify(p)); } catch (e) {}
    return p;
  }

  /* 游戏元信息（大厅/房间广场复用） */
  var GAMES = {
    gomoku:    { name: '联机五子棋', emoji: '⚫', color: '#ff6b7a', tag: 'battle', max: 2 },
    connect4:  { name: '四子棋',     emoji: '🔴', color: '#ff9f43', tag: 'battle', max: 2 },
    drawguess: { name: '你画我猜',   emoji: '🎨', color: '#a06bff', tag: 'party',  max: 6 },
    spy:       { name: '谁是卧底',   emoji: '🕵️', color: '#38e8c6', tag: 'party',  max: 8 },
    uno:       { name: 'UNO 派对',   emoji: '🃏', color: '#ff5d8f', tag: 'party',  max: 6 },
    xiangqi:   { name: '中国象棋',   emoji: '♟️', color: '#f0b45a', tag: 'battle', max: 2 },
    reversi:   { name: '黑白棋',     emoji: '⚪', color: '#4ecdc4', tag: 'battle', max: 2 },
    jungle:    { name: '斗兽棋',     emoji: '🦁', color: '#ffb347', tag: 'battle', max: 2 },
    battleship:{ name: '海战棋',     emoji: '🚢', color: '#5b8cff', tag: 'battle', max: 2 },
    flappy:    { name: '像素飞鸟',   emoji: '🐦', color: '#6c8cff', tag: 'rank',   max: 1 },
    snake:     { name: '极速贪吃蛇', emoji: '🐍', color: '#2fd9a6', tag: 'rank',   max: 1 },
    tetris:    { name: '俄罗斯方块', emoji: '🧱', color: '#4dd0ff', tag: 'rank',   max: 1 },
    game2048:  { name: '2048',       emoji: '🔢', color: '#ffd166', tag: 'rank',   max: 1 }
  };

  /* ---------- 房间 ---------- */
  function randCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var s = '';
    for (var i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  async function createRoom(game, state, opts) {
    opts = opts || {};
    var p = getPlayer();
    var meta = GAMES[game] || { max: 2 };
    var row = {
      code: randCode(),
      game: game,
      status: 'waiting',
      state: state || {},
      host: p.id,
      host_name: p.name || '玩家',
      is_public: !!opts.isPublic,
      max_players: opts.maxPlayers || meta.max || 2,
      title: opts.title || null
    };
    var data = unwrap(await db.from('rooms').insert(row).select());
    var room = data && data[0];
    if (!room) throw new Error('创建房间失败');
    await joinRoom(room.code, p);
    return room;
  }

  async function joinRoom(code, player) {
    player = player || getPlayer();
    return unwrap(await db.from('room_players').upsert({
      room_code: code,
      player_id: player.id,
      player_name: player.name || '玩家'
    }, { onConflict: 'room_code,player_id' }).select());
  }

  async function getRoom(code) {
    return unwrap(await db.from('rooms').select('*').eq('code', code).maybeSingle());
  }

  async function getPlayers(code) {
    return unwrap(await db.from('room_players').select('*').eq('room_code', code).order('joined_at', { ascending: true })) || [];
  }

  async function updateRoomState(id, state, extra) {
    var patch = Object.assign({ state: state }, extra || {});
    var data = unwrap(await db.from('rooms').update(patch).eq('id', id).select());
    // PostgREST 风格 update+select 返回数组；统一成单行，避免调用方拿到数组导致 state 丢失
    return Array.isArray(data) ? data[0] : data;
  }

  async function setRoomPrivacy(id, isPublic) {
    var data = unwrap(await db.from('rooms').update({ is_public: !!isPublic }).eq('id', id).select());
    return Array.isArray(data) ? data[0] : data;
  }

  async function listPublicRooms(game) {
    var q = db.from('rooms').select('*').eq('is_public', true).eq('status', 'waiting');
    if (game) q = q.eq('game', game);
    return unwrap(await q.order('created_at', { ascending: false }).limit(30)) || [];
  }

  async function playerCount(code) {
    var res = await db.from('room_players').select('id', { count: 'exact', head: true }).eq('room_code', code);
    return res.error ? 0 : (res.count || 0);
  }

  async function leaveRoom(code, player) {
    player = player || getPlayer();
    await db.from('room_players').delete().eq('room_code', code).eq('player_id', player.id);
  }

  async function deleteRoom(id) {
    // 级联清理关联数据
    var room = await unwrap(await db.from('rooms').select('code').eq('id', id).maybeSingle());
    if (room) {
      await db.from('room_players').delete().eq('room_code', room.code);
      await db.from('draw_strokes').delete().eq('room_code', room.code);
      await db.from('guesses').delete().eq('room_code', room.code);
      await db.from('game_secrets').delete().eq('room_code', room.code);
      await db.from('spy_roles').delete().eq('room_code', room.code);
      await db.from('uno_hands').delete().eq('room_code', room.code);
      await db.from('room_events').delete().eq('room_code', room.code);
    }
    await db.from('rooms').delete().eq('id', id);
  }

  /* ---------- 私有词（你画我猜：答案不进公共房间状态） ---------- */
  async function setWordFor(code, playerId, word) {
    await db.from('game_secrets').upsert({ room_code: code, player_id: playerId, secret: word },
      { onConflict: 'room_code,player_id' });
  }
  async function getMyWord(code) {
    var p = getPlayer();
    var res = await db.from('game_secrets').select('secret')
      .eq('room_code', code).eq('player_id', p.id).maybeSingle();
    return res.data ? res.data.secret : null;
  }
  async function getSecret(code, playerId) {
    var res = await db.from('game_secrets').select('secret')
      .eq('room_code', code).eq('player_id', playerId).maybeSingle();
    return res && res.data ? res.data.secret : null;
  }
  async function clearWords(code) {
    await db.from('game_secrets').delete().eq('room_code', code);
  }

  /* ---------- 画笔（你画我猜） ---------- */
  async function getStrokes(code, afterSeq) {
    var q = db.from('draw_strokes').select('*').eq('room_code', code).order('seq', { ascending: true });
    if (afterSeq != null) q = q.gt('seq', afterSeq);
    return unwrap(await q) || [];
  }

  async function addStroke(code, seq, stroke) {
    return unwrap(await db.from('draw_strokes').insert({ room_code: code, seq: seq, stroke: stroke }).select());
  }

  async function clearStrokes(code) {
    await db.from('draw_strokes').delete().eq('room_code', code);
  }

  /* ---------- 排行榜（每人每游戏只保留最佳成绩） ---------- */
  async function submitScore(game, name, score) {
    var p = getPlayer();
    var s = Math.max(0, Math.floor(Number(score) || 0));
    var res = await db.from('scores').select('score').eq('game', game).eq('player_id', p.id).maybeSingle();
    var prev = res && res.data ? (res.data.score || 0) : 0;
    if (s <= prev) return { inserted: false, best: prev };
    // 原子写入：RPC 内部 ON CONFLICT 取最大值，避免并发覆盖
    unwrap(await db.rpc('submit_best_score', {
      p_game: game, p_player_id: p.id, p_name: String(name || '玩家').slice(0, 12), p_score: s
    }));
    return { inserted: true, best: s };
  }

  async function topScores(game, limit) {
    var data = unwrap(await db.from('scores')
      .select('id, player_name, score, created_at')
      .eq('game', game)
      .order('score', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(limit || 10));
    return data || [];
  }

  async function myBest(game) {
    var p = getPlayer();
    var data = unwrap(await db.from('scores').select('score, player_name').eq('game', game).eq('player_id', p.id).maybeSingle());
    return data || null;
  }

  async function rankCount(game, score) {
    var res = await db.from('scores').select('id', { count: 'exact', head: true })
      .eq('game', game).gt('score', score);
    return res.error ? null : res.count;
  }

  /* ---------- 战绩统计（胜/负/平，按游戏累计） ---------- */
  async function bumpStats(game, result) {
    var p = getPlayer();
    var data = unwrap(await db.rpc('bump_stats', {
      p_player_id: p.id, p_name: p.name || '玩家', p_game: game, p_result: result
    }));
    return data && data[0];
  }

  async function myStats() {
    var p = getPlayer();
    return unwrap(await db.from('player_stats').select('*').eq('player_id', p.id)) || [];
  }

  async function topPlayers(limit) {
    var rows = unwrap(await db.from('player_stats')
      .select('player_id, player_name, game, wins, losses, draws, plays')
      .order('wins', { ascending: false }).limit(300)) || [];
    var map = {};
    rows.forEach(function (r) {
      var m = map[r.player_id] || (map[r.player_id] = {
        player_id: r.player_id, player_name: r.player_name, wins: 0, losses: 0, draws: 0, plays: 0
      });
      m.wins += r.wins || 0; m.losses += r.losses || 0; m.draws += r.draws || 0; m.plays += r.plays || 0;
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.wins - a.wins || b.plays - a.plays; })
      .slice(0, limit || 20);
  }

  /* ---------- UNO 手牌（私有表，避免手牌进了公共房间状态） ---------- */
  async function setHand(code, playerId, cards) {
    await db.from('uno_hands').upsert({ room_code: code, player_id: playerId, cards: cards },
      { onConflict: 'room_code,player_id' });
  }

  async function getHand(code, playerId) {
    var res = await db.from('uno_hands').select('cards')
      .eq('room_code', code).eq('player_id', playerId).maybeSingle();
    return res && res.data ? (res.data.cards || []) : [];
  }

  async function clearHands(code) {
    await db.from('uno_hands').delete().eq('room_code', code);
  }

  /* ---------- 在线心跳 & 空房自动清理 ---------- */
  async function heartbeat(code) {
    if (!code) return;
    var p = getPlayer();
    await db.from('room_players').update({ last_seen: new Date().toISOString() })
      .eq('room_code', code).eq('player_id', p.id);
  }
  async function cleanupEmptyRooms() {
    // 放宽到 5 分钟：真人临时切走/网络波动不会导致"没玩完就被解散"
    try { return await db.rpc('cleanup_empty_rooms', { p_timeout_seconds: 300 }); }
    catch (e) { return 0; }
  }

  global.GameCloud = {
    cloud: cloud, db: db, GAMES: GAMES,
    getPlayer: getPlayer, setPlayerName: setPlayerName, makeId: makeId, randCode: randCode,
    createRoom: createRoom, joinRoom: joinRoom, getRoom: getRoom, getPlayers: getPlayers,
    updateRoomState: updateRoomState, setRoomPrivacy: setRoomPrivacy,
    listPublicRooms: listPublicRooms, playerCount: playerCount,
    leaveRoom: leaveRoom, deleteRoom: deleteRoom,
    setWordFor: setWordFor, getMyWord: getMyWord, getSecret: getSecret, clearWords: clearWords,
    getStrokes: getStrokes, addStroke: addStroke, clearStrokes: clearStrokes,
    submitScore: submitScore, topScores: topScores, myBest: myBest, rankCount: rankCount,
    bumpStats: bumpStats, myStats: myStats, topPlayers: topPlayers,
    setHand: setHand, getHand: getHand, clearHands: clearHands,
    heartbeat: heartbeat, cleanupEmptyRooms: cleanupEmptyRooms
  };
})(window);
