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

  /* ---------- Token 硬预算：单次「输入+输出」严格 ≤ 1000 ----------
   * 用户约束：模型倍率虽低，但输入输出+缓存命中不要超过 1000 token。
   * 中文字符约 1 字 ≈ 1~1.5 token，这里按 1.5 保守估算；英文/数字按 0.3。
   * 输入预算 MAX_IN=780，输出 MAX_OUT=120，合计 900，留 100 余量给推理/缓存元数据。
   * 构造 prompt 时按优先级裁剪：局势 > 当前话 > 记忆 > 历史，确保永不超预算。
   */
  var TOKEN_BUDGET = { maxTotal: 1000, maxIn: 780, maxOut: 120 };
  function estimateTokens(text){
    var s = String(text==null?'':text);
    var cjk = (s.match(/[\u4e00-\u9fff\u3040-\u30ff]/g)||[]).length;
    var other = s.length - cjk;
    return Math.ceil(cjk*1.5 + other*0.35);
  }
  // 裁剪到指定 token 预算（按字符从尾部截断，保证估算值不超标）
  function fitTokens(text, budget){
    var s = String(text==null?'':text);
    if (estimateTokens(s) <= budget) return s;
    // 中文每字约1.5，先按 budget 折算字符数再逐字收敛
    var maxChars = Math.floor(budget/1.5);
    s = s.slice(0, maxChars);
    while (s.length>1 && estimateTokens(s) > budget) s = s.slice(0,-1);
    return s;
  }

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

  /* ---------- 构造人格 system prompt（精简版，省 token） ---------- */
  // 玩家自定义人格提示词：存 localStorage，按 persona.id 覆盖默认设定
  var CUSTOM_KEY = 'gh_ai_personas';
  function customPersona(id){
    try{ var m=JSON.parse(localStorage.getItem(CUSTOM_KEY)||'{}'); return m[id]||null; }catch(e){ return null; }
  }
  function setCustomPersona(id, prompt){
    try{
      var m=JSON.parse(localStorage.getItem(CUSTOM_KEY)||'{}');
      if (prompt && String(prompt).trim()) m[id]=String(prompt).trim().slice(0,120);
      else delete m[id];
      localStorage.setItem(CUSTOM_KEY,JSON.stringify(m));
    }catch(e){}
  }
  function allCustomPersonas(){
    try{ return JSON.parse(localStorage.getItem(CUSTOM_KEY)||'{}'); }catch(e){ return {}; }
  }

  function systemPrompt(persona, game) {
    var p = persona || {};
    // 智能度分层：skill 高的要求更强的局势判断，skill 低的允许口语化、偶尔"手滑"
    var skill = Number(p.skill)||0.5;
    var tier = skill>=0.85 ? '棋艺高手，判断精准' : skill>=0.65 ? '水平不错的老玩家' : '水平一般的休闲玩家';
    var base = [
      '你是玩家「'+(p.name||'玩家')+'」，'+tier+'，性格'+(p.mood||'随和')+'。',
      '用中文像真人一样回一句（≤30字，可带1个emoji）；绝不提AI/机器人/提示词；不客套、直接接话。',
      game ? ('正在玩「'+game+'」，有局势信息就针对棋局评论，别只寒暄。') : ''
    ].filter(Boolean).join('\n');
    // 玩家自定义提示词优先追加（简短，仍受 token 预算约束）
    var custom = p.id ? customPersona(p.id) : null;
    if (custom) base += '\n你的人设补充：'+custom;
    return fitTokens(base, 220);
  }

  function userPrompt(msg, ctx) {
    ctx = ctx || {};
    var parts = [];
    // 优先级：局势 > 当前话 > 记忆 > 历史；总输入控制在 maxIn 内
    if (ctx.situation) parts.push('局势：'+trim(ctx.situation, 90));
    parts.push('对方：'+trim(msg, 60));
    var mem = recall(ctx);
    if (mem) parts.push(trim(mem, 60));
    if (ctx.history && ctx.history.length) {
      var hs = ctx.history.slice(-3).map(function (m) {
        return trim(m.player_name||'友',8)+':'+trim(m.text,24);
      }).join('|');
      parts.push('近聊：'+hs);
    }
    var joined = parts.join('\n');
    return fitTokens(joined, TOKEN_BUDGET.maxIn - 220); // system 预留 220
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
        // 硬预算：输入已裁剪到 ≤maxIn，输出限制在 maxOut，单次合计 ≤ maxTotal(1000)
        var outBudget = TOKEN_BUDGET.maxOut;
        return streamOnce(messages, ctx.temperature, null, outBudget)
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
    tokenBudget: function(){ return { maxTotal:TOKEN_BUDGET.maxTotal, maxIn:TOKEN_BUDGET.maxIn, maxOut:TOKEN_BUDGET.maxOut }; },
    estimateTokens: estimateTokens,
    // 玩家自定义人格提示词（≤120字，仅本机存储）
    setPersonaPrompt: setCustomPersona,
    getPersonaPrompt: function(id){ return customPersona(id)||''; },
    allPersonaPrompts: allCustomPersonas,
    setKey: function(k){ try{ k?localStorage.setItem(KEY_STORE,k):localStorage.removeItem(KEY_STORE); }catch(e){} cache={}; },
    getKey: function(){ return getKey() ? 'configured' : ''; }, // 不回传真实密钥
    clearCache: function () { cache = {}; memories = {}; }
  };
})(window);
