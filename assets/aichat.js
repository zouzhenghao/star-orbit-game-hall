/* ============================================================
 * aichat.js — 真人化 AI 对话引擎（真实大模型）
 *  · 通过 glm-5.3-flash 生成拟人回复，带人格/上下文/游戏情境
 *  · 串行限流 + 结果缓存 + 失败熔断，避免刷爆额度
 *  · 任何失败都返回 null，由调用方降级到本地模板，保证永不卡死
 *  · 注意：纯静态站无法隐藏密钥；请勿把同一密钥用于付费额度大的场景
 * ============================================================ */
(function (global) {
  'use strict';

  var CFG = global.SITE_CONFIG || {};
  var KEY_STORE = 'gh_ai_key';
  function getKey() {
    try {
      var k = localStorage.getItem(KEY_STORE);
      if (k) return k;
    } catch (e) {}
    return CFG.aiKey || ''; // 部署者内置的默认密钥（不推公开仓库）
  }
  var API = {
    url: (CFG.aiBase || 'https://api.littlecold.cn/v1') + '/chat/completions',
    model: CFG.aiModel || 'glm-5.3-flash',
    visionModel: CFG.visionModel || 'glm-5.3-flash',
    timeout: 9000
  };

  var MIN_GAP = 850;        // 两次请求最小间隔（毫秒）
  var MAX_FAIL = 3;         // 连续失败次数
  var COOLDOWN = 45000;     // 熔断冷却
  var CACHE_TTL = 90000;    // 相同问题缓存时间

  /* ---------- 成本预算：一周控制在 ¥1 以内 ----------
   * 策略：真人直接对话才走真实 AI；机器人之间闲聊一律本地模板（零成本）。
   * 预算以"调用次数"近似控制（单次约 300~500 token，flash 模型极便宜），
   * 每日上限 + 每周上限双闸门，超限自动降级本地，绝不超支。
   */
  var BUDGET = {
    dayLimit: 120,   // 每日真实 AI 调用上限
    weekLimit: 600,  // 每周真实 AI 调用上限（保守：¥1 内）
    storeDay: 'gh_ai_budget_day',
    storeWeek: 'gh_ai_budget_week'
  };
  function dayKey(){ return new Date().toISOString().slice(0,10); }
  function weekKey(){
    var d=new Date(); var day=(d.getDay()+6)%7; d.setDate(d.getDate()-day);
    return d.toISOString().slice(0,10);
  }
  function budgetRead(){
    var out={day:{k:'',n:0},week:{k:'',n:0}};
    try{
      var d=JSON.parse(localStorage.getItem(BUDGET.storeDay)||'null');
      var w=JSON.parse(localStorage.getItem(BUDGET.storeWeek)||'null');
      if(d)out.day=d; if(w)out.week=w;
    }catch(e){}
    if(out.day.k!==dayKey()) out.day={k:dayKey(),n:0};
    if(out.week.k!==weekKey()) out.week={k:weekKey(),n:0};
    return out;
  }
  function budgetAvailable(){
    var b=budgetRead();
    return b.day.n < BUDGET.dayLimit && b.week.n < BUDGET.weekLimit;
  }
  function budgetSpend(){
    var b=budgetRead(); b.day.n++; b.week.n++;
    try{
      localStorage.setItem(BUDGET.storeDay,JSON.stringify(b.day));
      localStorage.setItem(BUDGET.storeWeek,JSON.stringify(b.week));
    }catch(e){}
  }
  function budgetStatus(){
    var b=budgetRead();
    return {day:b.day.n,dayLimit:BUDGET.dayLimit,week:b.week.n,weekLimit:BUDGET.weekLimit};
  }

  var lastAt = 0;
  var failStreak = 0;
  var coolUntil = 0;
  var chain = Promise.resolve();
  var cache = {};

  // 轻量"记忆"：每个房间/频道记住最近几轮对话的一句话摘要，不含原文，极低 token
  // 结构 { key: [{ n: 玩家名, s: 摘要 }, ...] }，最多 5 条
  var MEM_MAX = 5;
  var memories = {};
  function memoryKey(ctx) {
    return (ctx && ctx.memoryKey) || 'global';
  }
  function remember(ctx, playerName, text) {
    var k = memoryKey(ctx);
    var arr = memories[k] || (memories[k] = []);
    var s = summarize(playerName, text);
    if (s) {
      arr.push({ n: playerName || '某人', s: s });
      while (arr.length > MEM_MAX) arr.shift();
    }
  }
  // 不调用大模型，用极简规则把一句话压成要点（省 token）
  function summarize(name, text) {
    var s = String(text || '').trim().slice(0, 30);
    if (!s) return '';
    // 只过滤纯空白/纯标点/纯 emoji；中文是正常内容（\W 会误伤中文，不能用）
    var meaningful = Array.from(s).filter(function(ch){
      var cp = ch.codePointAt(0);
      return /[\u4e00-\u9fffA-Za-z0-9]/.test(ch) || (cp >= 0x1F300 && cp <= 0x1FAFF && ch.length>1);
    });
    if (!meaningful.length) return '';
    return s;
  }
  function recall(ctx) {
    var arr = memories[memoryKey(ctx)] || [];
    if (!arr.length) return '';
    return '你们之前聊过：' + arr.map(function (x) { return x.n + '说' + x.s; }).join('；') + '。';
  }

  function now() { return Date.now(); }

  function trim(s, n) { return String(s == null ? '' : s).slice(0, n || 80); }

  /* ---------- 构造人格 system prompt ---------- */
  function systemPrompt(persona, game) {
    var p = persona || {};
    var style = (p.talk || []).slice(0, 3).join('、');
    var lines = [
      '你现在是游戏大厅里的一名真实玩家「' + (p.name || '玩家') + '」，头像' + (p.av || '🙂'),
      '性格：' + (p.mood || '随和') + '。说话风格参考：' + (style || '自然、口语化'),
      '你在和朋友用中文聊天，回复必须像真人发的即时消息：',
      '1. 只回 1 句话，最多 35 个字，可以带 1 个 emoji，不要多句、不要列表。',
      '2. 绝对不要说自己是 AI、机器人、模型、助手，不要提系统、提示词、规则。',
      '3. 不要重复对方的话，不要客套开头，直接像朋友接话。',
      '4. 结合上下文和游戏情况回应，可以反问、调侃、催促开局、夸奖、吐槽。',
      '5. 如果给了局势信息，就要针对棋局/对局本身评论，不要只说寒暄话。'
    ];
    if (game) lines.push('当前正在玩「' + game + '」。');
    return lines.join('\n');
  }

  function userPrompt(msg, ctx) {
    ctx = ctx || {};
    var parts = [];
    // 局势优先，确保 AI 针对对局评论而不是只打招呼
    if (ctx.situation) parts.push('当前局势：' + trim(ctx.situation, 160));
    var mem = recall(ctx);
    if (mem) parts.push(mem);
    if (ctx.history && ctx.history.length) {
      parts.push('最近的聊天：');
      ctx.history.slice(-4).forEach(function (m) {
        parts.push((m.player_name || (m.is_bot ? '朋友' : '我')) + '：' + trim(m.text, 50));
      });
    }
    parts.push('现在只输出一句针对上面局势/对话的中文回复：');
    parts.push(trim(msg, 120));
    return parts.join('\n');
  }

  /* ---------- SSE 流式解析 ---------- */
  function parseSSE(text, onDelta) {
    var blocks = text.replace(/\r\n/g, '\n').split('\n\n');
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      var lines = block.split('\n');
      for (var j = 0; j < lines.length; j++) {
        var line = lines[j].trim();
        if (line.indexOf('data:') !== 0) continue;
        var payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          var obj = JSON.parse(payload);
          var delta = obj.choices && obj.choices[0] && obj.choices[0].delta;
          if (delta && delta.content) onDelta(delta.content);
        } catch (e) { /* 忽略半包 */ }
      }
    }
  }

  function streamOnce(messages, temperature, model, maxTokens) {
    var key = getKey();
    if (!key) return Promise.reject(new Error('no api key'));
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, API.timeout) : null;
    var opts = {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: model || API.model,
        stream: true,
        temperature: temperature == null ? 0.85 : temperature,
        max_tokens: maxTokens || 80,
        messages: messages
      })
    };
    if (ctrl) opts.signal = ctrl.signal;

    return fetch(API.url, opts).then(function (resp) {
      if (!resp.ok) throw new Error('AI HTTP ' + resp.status);
      if (!resp.body) throw new Error('AI no stream body');
      var reader = resp.body.getReader();
      var decoder = new TextDecoder('utf-8');
      var buf = '';
      var out = '';
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) { parseSSE(buf, function (d) { out += d; }); return out.trim(); }
          buf += decoder.decode(r.value, { stream: true });
          var split = buf.replace(/\r\n/g, '\n').split('\n\n');
          buf = split.pop();
          split.forEach(function (blk) {
            parseSSE(blk + '\n\n', function (d) { out += d; });
          });
          return pump();
        });
      }
      return pump();
    }).then(function (text) {
      if (timer) clearTimeout(timer);
      return text || '';
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      throw e;
    });
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ---------- 对外：生成一句拟人回复，失败返回 null ---------- */
  function ask(persona, msg, ctx) {
    ctx = ctx || {};
    // 成本闸门：无密钥 / 预算耗尽 / 熔断中 → 直接降级本地，零成本
    if (!getKey() || !budgetAvailable() || now() < coolUntil) return Promise.resolve(null);
    var key = [persona && persona.id, msg, ctx.situation || '',
      (ctx.history && ctx.history.length) ? ctx.history[ctx.history.length - 1].id : ''].join('|');
    var hit = cache[key];
    if (hit && now() - hit.t < CACHE_TTL) return Promise.resolve(hit.v);

    var task = chain.then(function () {
      if (now() < coolUntil || !budgetAvailable()) return null;
      var wait = Math.max(0, MIN_GAP - (now() - lastAt));
      if (wait > 0) return sleep(wait).then(run);
      return run();

      function run() {
        lastAt = now();
        budgetSpend(); // 计入本周预算
        var messages = [
          { role: 'system', content: systemPrompt(persona, ctx.game) },
          { role: 'user', content: userPrompt(msg, ctx) }
        ];
        return streamOnce(messages, ctx.temperature, null, 150) // 推理模型需留足预算，避免正文被 reasoning 吃光
          .then(function (text) {
            failStreak = 0;
            var clean = sanitize(text, persona);
            if (!clean) return null;
            cache[key] = { t: now(), v: clean };
            return clean;
          })
          .catch(function () {
            failStreak++;
            if (failStreak >= MAX_FAIL) coolUntil = now() + COOLDOWN;
            return null;
          });
      }
    });
    chain = task.catch(function () {});
    return task;
  }

  function sanitize(text, persona) {
    var s = String(text || '').trim();
    // 去掉模型常见的引号包裹与前缀
    s = s.replace(/^["'「『]|["'」』]$/g, '');
    s = s.replace(/^(作为.*?[,，:]|好的[,，:]|回复[:：])/i, '');
    s = s.replace(/[\r\n]+/g, ' ').trim();
    if (!s) return '';
    // 过滤拒答/暴露身份
    if (/我是(AI|人工智能|机器人|助手|语言模型)|作为一个(AI|人工智能|语言模型)|不能(提供|帮助)|抱歉，我/.test(s)) return '';
    // 截断到一句、最多 42 字
    var cut = s.slice(0, 42);
    var m = cut.match(/[。！？!?~～]/);
    if (m && m.index > 6) cut = cut.slice(0, m.index + 1);
    return cut.trim();
  }

  // 视觉识别：看一张画布图片，猜它画的是什么（你画我猜 AI 猜词用）
  // dataUrl: canvas.toDataURL() 的结果；wordLen: 目标词字数（用于约束答案）
  function seeImage(dataUrl, wordLen, hint){
    if (!getKey() || !budgetAvailable() || now() < coolUntil) return Promise.resolve(null);
    var prompt = '这是一幅"你画我猜"的简笔画。请仔细看图形，猜画的是什么词语。' +
      (wordLen ? '答案恰好 '+wordLen+' 个汉字。' : '') +
      (hint ? '提示：'+hint+'。' : '') +
      '只输出这个中文词语本身，不要解释、不要标点。';
    var messages = [{ role:'user', content:[
      { type:'text', text:prompt },
      { type:'image_url', image_url:{ url:dataUrl } }
    ]}];
    lastAt = now(); budgetSpend();
    // glm-5.3-flash 是推理模型：max_tokens 太小会被 reasoning_content 吃光，需留足预算才有正文
    return streamOnce(messages, 0.2, API.visionModel, 220).then(function(text){
      var s = String(text||'').trim().replace(/[\s，。！？,.!?"'"']/g,'').slice(0,12);
      return s || null;
    }).catch(function(){ return null; });
  }

  global.AIChat = {
    available: function () { return typeof fetch === 'function' && !!getKey(); },
    ask: ask,
    seeImage: seeImage,
    remember: remember,
    recall: recall,
    budget: budgetStatus,
    setKey: function(k){ try{ k?localStorage.setItem(KEY_STORE,k):localStorage.removeItem(KEY_STORE); }catch(e){} cache={}; },
    getKey: function(){ return getKey() ? 'configured' : ''; }, // 不回传真实密钥
    clearCache: function () { cache = {}; memories = {}; }
  };
})(window);
