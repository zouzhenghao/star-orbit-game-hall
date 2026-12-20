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

  /* ---------- Token 预算：放宽到单次 ≤ 2000，让回复更自然完整 ----------
   * 成本主要由「调用次数」闸门控制（每日/每周上限），单次 token 适度放宽不影响周预算。
   * 中文 1 字 ≈ 1~1.5 token 保守估算；输入 1400 + 输出 400，留余量给推理/缓存。
   * 这样 AI 能说 2~3 句、带语气和情绪，像真人打字，而不是干巴巴一句话。
   */
  var TOKEN_BUDGET = { maxTotal: 2000, maxIn: 1400, maxOut: 400 };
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

  /* ---------- 长期记忆：localStorage 持久化，跨刷新保留，像老朋友 ----------
   * memories: { key: [{ n, s, t }] }  每个频道最近 6 条对话摘要
   * profile:  { 玩家名: { games:[爱玩的游戏], traits:[特点], seen:次数 } }  玩家画像
   */
  var MEM_MAX = 6;
  var MEM_STORE = 'gh_ai_memory_v1';
  var PROFILE_STORE = 'gh_ai_profile_v1';
  function loadJSON(k, def){
    try{ return JSON.parse(localStorage.getItem(k)) || def; }catch(e){ return def; }
  }
  function saveJSON(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} }
  var memories = loadJSON(MEM_STORE, {});
  var profile = loadJSON(PROFILE_STORE, {});
  function memoryKey(ctx) { return (ctx && ctx.memoryKey) || 'global'; }

  function remember(ctx, playerName, text) {
    var k = memoryKey(ctx);
    var arr = memories[k] || (memories[k] = []);
    var s = summarize(playerName, text);
    if (s) {
      arr.push({ n: playerName || '某人', s: s, t: Date.now() });
      while (arr.length > MEM_MAX) arr.shift();
      saveJSON(MEM_STORE, memories);
    }
    // 更新玩家画像：记住昵称、爱玩的游戏、提到的特点
    if (playerName) {
      var pf = profile[playerName] || (profile[playerName] = { games:[], traits:[], seen:0 });
      pf.seen++;
      var gs = detectGames(text);
      gs.forEach(function(g){ if (pf.games.indexOf(g)<0) { pf.games.push(g); if(pf.games.length>4) pf.games.shift(); } });
      var trait = detectTrait(text);
      if (trait && pf.traits.indexOf(trait)<0) { pf.traits.push(trait); if(pf.traits.length>5) pf.traits.shift(); }
      saveJSON(PROFILE_STORE, profile);
    }
  }
  // 不调用大模型，用极简规则把一句话压成要点（省 token）
  function summarize(name, text) {
    var s = String(text || '').trim().slice(0, 30);
    if (!s) return '';
    var meaningful = Array.from(s).filter(function(ch){
      var cp = ch.codePointAt(0);
      return /[\u4e00-\u9fffA-Za-z0-9]/.test(ch) || (cp >= 0x1F300 && cp <= 0x1FAFF && ch.length>1);
    });
    if (!meaningful.length) return '';
    return s;
  }
  var GAME_WORDS = { '五子棋':1,'四子棋':1,'象棋':1,'黑白棋':1,'斗兽棋':1,'海战棋':1,'你画我猜':1,'卧底':1,'UNO':1,'贪吃蛇':1,'俄罗斯方块':1,'2048':1 };
  function detectGames(text){
    var t=String(text||''), found=[];
    for (var g in GAME_WORDS){ if (t.indexOf(g)>=0) found.push(g); }
    return found;
  }
  function detectTrait(text){
    var t=String(text||'');
    if (/ rookie|新手|不会|第一次|菜鸟/.test(t)) return '自称新手';
    if (/厉害|牛|强|赢|大佬|高手/.test(t)) return '实力不错';
    if (/喜欢|爱玩/.test(t)) return '爱玩游戏';
    if (/熬夜|困|晚安/.test(t)) return '夜猫子';
    if (/哈哈|笑死|搞笑/.test(t)) return '爱笑';
    return '';
  }
  function recall(ctx) {
    var arr = memories[memoryKey(ctx)] || [];
    var out = [];
    // 最近对话摘要（带时间感，像真人记得"上次"）
    if (arr.length) {
      var recent = arr.slice(-4).map(function (x) {
        var ago = x.t ? (Date.now()-x.t) : 0;
        var tag = ago > 86400000 ? '前几天' : (ago > 3600000 ? '上次' : '刚才');
        return tag + x.n + '说' + x.s;
      });
      out.push('你们之前聊过：' + recent.join('；') + '。');
    }
    // 玩家画像：让 AI 记得对方是谁、爱玩什么
    var ctxName = ctx && ctx.speakerName;
    if (ctxName && profile[ctxName]) {
      var pf = profile[ctxName];
      var bits = [];
      if (pf.seen > 2) bits.push('已经聊过好几次了');
      if (pf.games.length) bits.push('喜欢玩' + pf.games.join('、'));
      if (pf.traits.length) bits.push(pf.traits.join('、'));
      if (bits.length) out.push('关于' + ctxName + '：' + bits.join('，') + '。');
    }
    return out.join('\n');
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
    var skill = Number(p.skill)||0.5;
    var tier = skill>=0.85 ? '棋艺高手，判断精准' : skill>=0.65 ? '水平不错的老玩家' : '水平一般的休闲玩家';
    var style = (p.talk||[]).slice(0,3).join('、');
    var base = [
      '你是「'+(p.name||'玩家')+'」，'+tier+'，性格'+(p.mood||'随和')+'。头像'+(p.av||'🙂')+'。',
      '你的说话风格：'+(style||'自然随意、像朋友聊天')+'。',
      '',
      '你现在就是在和朋友用微信聊天，请严格按真人的方式回复：',
      '1. 用中文口语，像真人的即时消息：可以用「哈哈」「呀」「诶」「哦～」「hhhh」这类语气词，可以带 1~2 个 emoji。',
      '2. 回复 1~3 句、总共不超过 60 字，别写长段、别用列表、别分点。真人聊天不会写作文。',
      '3. 绝不提 AI、机器人、模型、助手、提示词、系统、规则、玩家这些身份词；也不要说"作为"。',
      '4. 不要客套开头（如"你好呀""很高兴"），不要重复对方的话，直接接话。真人不会每次都礼貌开场。',
      '5. 要有情绪和态度：可以调侃、吐槽、反问、催促、夸奖、不服气、卖关子；偶尔不回完整句（如"哈哈哈""真的假的"）。',
      '6. 结合下面的局势和最近聊天，接着话题往下聊，或抛个新话题，让对话像真朋友一样自然延续。',
      '7. 如果对方想开局/下棋，就爽快答应或调侃几句，别啰嗦。'
    ];
    if (game) base.push('', '你现在正在玩「'+game+'」。如果给了局势信息，就针对这局棋/游戏聊，别只说寒暄话。');
    var custom = p.id ? customPersona(p.id) : null;
    if (custom) base.push('', '你的人设补充（务必遵守）：'+custom);
    return fitTokens(base.join('\n'), 480);
  }

  function userPrompt(msg, ctx) {
    ctx = ctx || {};
    var parts = [];
    // 优先级：局势 > 当前话 > 记忆 > 历史；放宽后能带更多上下文
    if (ctx.situation) parts.push('【当前局势】'+trim(ctx.situation, 180));
    var mem = recall(ctx);
    if (mem) parts.push('【你们之前】'+trim(mem, 120));
    if (ctx.history && ctx.history.length) {
      var hs = ctx.history.slice(-6).map(function (m) {
        return trim(m.player_name||'友',10)+'：'+trim(m.text,50);
      }).join('\n');
      parts.push('【最近聊天】\n'+hs);
    }
    parts.push('【对方刚说】'+trim(msg, 160));
    parts.push('现在以你的身份，像真人一样接着回一句（多样、自然、有情绪）：');
    var joined = parts.join('\n');
    return fitTokens(joined, TOKEN_BUDGET.maxIn - 480);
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
    // 放宽：允许 2~3 句，最多 60 字，保留语气词和 emoji，像真人连发几条消息
    var cut = s.slice(0, 60);
    // 若末尾截断在句中，回退到最后一个标点
    var lastPunct = -1;
    for (var i=0;i<cut.length;i++){ if (/[。！？!?~～,.，]/.test(cut[i])) lastPunct=i; }
    if (lastPunct > 12 && s.length > 60) cut = cut.slice(0, lastPunct+1);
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
    clearCache: function () { cache = {}; },
    clearMemory: function(){ memories={}; profile={}; saveJSON(MEM_STORE,memories); saveJSON(PROFILE_STORE,profile); },
    profile: function(name){ return name?profile[name]:profile; }
  };
})(window);
