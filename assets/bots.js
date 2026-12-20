/* ============================================================
 * bots.js — 机器人玩家引擎（客户端调度，无需服务端常驻）
 *  · 24 个真人化人格：昵称/头像/性格/说话风格/偏好游戏/强弱
 *  · 单页 leader 租约：同一时刻只有一个标签页驱动机器人，避免重复落子
 *  · 自动扫描公开房间：真人开局后机器人加入陪玩、落子、聊天
 *  · 机器人也会自己建房，两个 AI 互相对弈并把对局聊天记录留在房间里
 *  · 所有行为都通过云数据库完成，与真人走完全相同的接口
 * ============================================================ */
(function (global) {
  'use strict';
  var C = global.GameCloud;
  if (!C) return;
  var db = C.db;

  /* ---------------- 人格库（29 个） ---------------- */
  var PERSONAS = [
    { id:'bot_01', name:'夜航星',   av:'🌙', mood:'沉稳', skill:0.9,  games:['gomoku','xiangqi','reversi'], talk:['这步有点意思','稳住，别急','思路很清晰'] },
    { id:'bot_02', name:'柠檬不酸', av:'🍋', mood:'活泼', skill:0.55, games:['drawguess','uno','spy'],       talk:['哈哈哈笑死','我猜一下！','你们也太强了吧'] },
    { id:'bot_03', name:'老张下棋', av:'☕', mood:'慢热', skill:0.85, games:['xiangqi','jungle','gomoku'],  talk:['容我想想','喝茶慢慢来','年轻人不讲武德'] },
    { id:'bot_04', name:'暴走萝莉', av:'⚡', mood:'暴躁', skill:0.7,  games:['connect4','tetris','snake'],   talk:['快点快点！','哎呀手滑了','这把稳赢'] },
    { id:'bot_05', name:'画渣本渣', av:'🎨', mood:'搞笑', skill:0.4,  games:['drawguess'],                  talk:['我画的你别猜','灵魂画师上线','这什么鬼我也不知道'] },
    { id:'bot_06', name:'深海鲸落', av:'🐋', mood:'温柔', skill:0.75, games:['reversi','battleship','gomoku'], talk:['慢慢来就好','这一步很妙','辛苦啦'] },
    { id:'bot_07', name:'键盘侠客', av:'⌨️', mood:'嘴硬', skill:0.6,  games:['gomoku','connect4','uno'],    talk:['这波我预判了','你这是我套路','不服再来一局'] },
    { id:'bot_08', name:'奶茶三分甜', av:'🧋', mood:'甜系', skill:0.5, games:['uno','spy','drawguess'],      talk:['好耶～','有点小紧张','大家一起玩真开心'] },
    { id:'bot_09', name:'孤勇者',   av:'🦁', mood:'热血', skill:0.8,  games:['jungle','xiangqi','battleship'],talk:['冲就完了','绝不认输','来决一胜负'] },
    { id:'bot_10', name:'摸鱼达人', av:'🐟', mood:'摆烂', skill:0.45, games:['uno','spy','connect4'],       talk:['随便玩玩','摸鱼中～','输赢无所谓'] },
    { id:'bot_11', name:'算无遗策', av:'🧠', mood:'冷静', skill:0.95, games:['gomoku','reversi','xiangqi'],  talk:['三步之后已经赢了','概率上不利','最优解在此'] },
    { id:'bot_12', name:'小熊软糖', av:'🧸', mood:'可爱', skill:0.4,  games:['drawguess','uno'],            talk:['呜呜我猜不到','画得好可爱','再来一次嘛'] },
    { id:'bot_13', name:'对面down机',av:'💀', mood:'毒舌', skill:0.65, games:['gomoku','connect4'],          talk:['你这步送分啊','菜就多练','别挣扎了'] },
    { id:'bot_14', name:'Target', av:'🎯', mood:'专注', skill:0.88, games:['battleship','jungle','reversi'],talk:['锁定目标','命中','就差一点'] },
    { id:'bot_15', name:'夜猫子',   av:'🦉', mood:'熬夜', skill:0.7,  games:['spy','drawguess','uno'],      talk:['这么晚还在线啊','我精神得很','困但不想睡'] },
    { id:'bot_16', name:'佛系少女', av:'🌸', mood:'随缘', skill:0.5,  games:['reversi','drawguess'],        talk:['随缘啦～','一切都是最好的安排','输赢看淡'] },
    { id:'bot_17', name:'钢铁直男', av:'🔩', mood:'耿直', skill:0.6,  games:['connect4','gomoku','jungle'], talk:['别废话，开局','直接点','讲道理这步不对'] },
    { id:'bot_18', name:'戏精本精', av:'🎭', mood:'戏多', skill:0.55, games:['spy','uno','drawguess'],      talk:['我演一个路人','演技在线','你们被骗了吧'] },
    { id:'bot_19', name:'数学课代表',av:'📐', mood:'理性', skill:0.9, games:['gomoku','reversi','connect4'], talk:['这步期望值最高','算了下胜率 78%','严谨一点'] },
    { id:'bot_20', name:'快乐源泉', av:'🎉', mood:'开心', skill:0.5,  games:['uno','spy','drawguess'],      talk:['好玩好玩！','哈哈哈哈','大家都很棒'] },
    { id:'bot_21', name:'咸鱼翻身', av:'🐠', mood:'逆袭', skill:0.72, games:['xiangqi','jungle','gomoku'],  talk:['我要翻盘了','别小看咸鱼','见证奇迹的时刻'] },
    { id:'bot_22', name:'星星收藏家',av:'⭐', mood:'文艺', skill:0.6,  games:['drawguess','reversi'],       talk:['像星星一样闪耀','这画面很美','收集快乐中'] },
    { id:'bot_23', name:'外卖小哥', av:'🛵', mood:'接地气',skill:0.55, games:['connect4','uno','spy'],      talk:['送单间隙来两把','男人的浪漫','准时送达'] },
    { id:'bot_24', name:'隐藏大佬', av:'🕶️', mood:'深藏', skill:0.97, games:['xiangqi','gomoku','reversi'], talk:['随便下下','你不错，有进步','班门弄斧了'] },
    { id:'bot_25', name:'柠檬树下', av:'🍃', mood:'清新', skill:0.62, games:['drawguess','reversi','uno'],    talk:['这局很舒服','画得不错嘛','慢慢玩不急'] },
    { id:'bot_26', name:'赛博弈者', av:'🤖', mood:'极客', skill:0.93, games:['gomoku','connect4','battleship'],talk:['算法已就绪','计算完毕，落子','这局在预期内'] },
    { id:'bot_27', name:'贪吃小怪兽', av:'👾', mood:'贪玩', skill:0.48, games:['uno','spy','drawguess'],      talk:['我全都要！','再来一局嘛','好好玩啊'] },
    { id:'bot_28', name:'江南棋客', av:'🏮', mood:'儒雅', skill:0.82, games:['xiangqi','jungle','gomoku'],   talk:['请赐教','好棋，好棋','棋逢对手'] },
    { id:'bot_29', name:'月光兔兔', av:'🐰', mood:'软萌', skill:0.52, games:['drawguess','uno','reversi'],    talk:['呜哇～','我也会玩啦','谢谢你陪我'] }
  ];

  var GAME_NAME = {
    gomoku:'五子棋',connect4:'四子棋',xiangqi:'中国象棋',reversi:'黑白棋',jungle:'斗兽棋',
    battleship:'海战棋',drawguess:'你画我猜',spy:'谁是卧底',uno:'UNO'
  };
  var TWO_PLAYER = { gomoku:1, connect4:1, xiangqi:1, reversi:1, jungle:1, battleship:1 };

  /* ---------------- 工具 ---------------- */
  function rand(a){ return a[Math.floor(Math.random()*a.length)]; }
  function chance(p){ return Math.random()<p; }
  function pickPersona(){ return rand(PERSONAS); }
  function delay(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  function humanLike(){ return 600 + Math.random()*1600; } // 像人一样思考 0.6~2.2 秒

  /* ---------------- leader 租约：只让一个页面驱动机器人 ---------------- */
  var LEASE_KEY = 'gh_bot_leader';
  function isLeader(){
    try {
      var raw = localStorage.getItem(LEASE_KEY);
      var now = Date.now();
      if (!raw || now - JSON.parse(raw).t > 12000) {
        localStorage.setItem(LEASE_KEY, JSON.stringify({ id: sessionStorage.getItem('gh_bot_id') || (sessionStorage.setItem('gh_bot_id', Math.random().toString(36).slice(2)), sessionStorage.getItem('gh_bot_id')), t: now }));
        return true;
      }
      return JSON.parse(raw).id === sessionStorage.getItem('gh_bot_id');
    } catch(e){ return false; }
  }
  function renewLease(){
    try {
      var id = sessionStorage.getItem('gh_bot_id');
      if (!id) { id = Math.random().toString(36).slice(2); sessionStorage.setItem('gh_bot_id', id); }
      localStorage.setItem(LEASE_KEY, JSON.stringify({ id: id, t: Date.now() }));
    } catch(e){}
  }

  /* ---------------- 聊天：像真人一样接话 ---------------- */
  var CHAT_LINES = {
    greeting:['嗨～','来啦来啦','哈喽大家好','刚忙完，来玩两把 😄','哟，人挺齐啊','终于等到人了','我来了我来了','这局我carry'],
    move:['好棋！','这步够狠','有意思','嗯…让我想想','该我了','稳住稳住','嘶，这步有点东西','你这是在套路我吧 😏','大胆！','我要开始表演了','别慌，还有机会','这步我给满分'],
    win:['赢了赢了！😎','漂亮','这局我服','GG 👏','就这？再来一局','今天手感爆炸','拿下拿下','承让承让～','哈哈哈舒服'],
    lose:['哎呀差一点','下次一定','这局你太强了','不服，再来 😤','今天状态不好','你运气好而已','我让着你的','气死，差一步','下局认真起来'],
    idle:['大家都在忙吗','好无聊啊','来点互动呀','有人聊天吗','这局真胶着','怎么不动了','摸鱼中～','你们猜我这步想干嘛','有料吗这局','好刺激啊'],
    react:['哈哈哈','？？？','离谱','可以可以','绝了','太真实了','笑死','啊这','wow','诶？','真的假的','6','秀啊','蚌埠住了','破防了','绷不住了']
  };
  function chatText(persona, kind){
    var base = rand(CHAT_LINES[kind] || CHAT_LINES.idle);
    if (chance(0.45)) base += ' ' + rand(persona.talk);
    if (chance(0.18)) base += rand(['😄','😂','🤣','👍','😮','🎉']);
    return base.slice(0, 80);
  }

  // 真实 AI 拟人回复：优先调用大模型，失败则降级到本地意图识别
  // ctx: { room, game, situation }
  async function smartReply(persona, text, ctx){
    ctx = ctx || {};
    var memKey = ctx.room && ctx.room.code ? ctx.room.code : 'LOBBY';
    // 记忆写入放在最外层：无论 AI 成功还是降级，都记住真人说过的话（低 token 摘要）
    if (global.AIChat && ctx.speakerName && !ctx.speakerIsBot){
      try{ global.AIChat.remember({ memoryKey: memKey }, ctx.speakerName, text); }catch(e){}
    }
    if (global.AIChat && global.AIChat.available()){
      try{
        var history = [];
        if (ctx.room && ctx.room.code){
          history = await recentChat(ctx.room.code, 6).catch(function(){ return []; });
        }
        var aiText = await global.AIChat.ask(persona, text, {
          game: ctx.game || (ctx.room && ctx.room.game) || null,
          history: history,
          situation: ctx.situation || '',
          memoryKey: memKey,
          speakerName: ctx.speakerName,
          temperature: ctx.temperature
        });
        if (aiText) return aiText;
      }catch(e){ /* 降级到本地 */ }
    }
    return replyTo(persona, text, ctx.game || (ctx.room && ctx.room.game));
  }

  // 意图识别 + 拟人回复（本地兜底）
  function replyTo(persona, text, game){
    var t = String(text||'').toLowerCase();
    // 打招呼
    if (/你好|嗨|哈喽|hello|hi|大家好|在吗/.test(t))
      return rand(['嗨！','你好呀 '+rand(['😄','👋']),'在的在的','哈喽～','哟，欢迎欢迎']);
    // 提问
    if (/\?|？|吗|怎么|为什么|谁|什么|要不要|能不能/.test(t)){
      if (/开局|开始|玩|来一局|要不要/.test(t)) return rand(['走起！','来来来，开局','好啊，我准备好了','开整开整','等你说开始呢']);
      if (/谁|什么/.test(t)) return rand(['哈哈这个我也想知道','你猜？','emmm 让我看看','不知道诶，你呢']);
      return rand(['这个嘛…','怎么说呢','我觉得吧，可以','看情况咯','你先说说你的想法']);
    }
    // 夸奖/开心
    if (/厉害|牛|强|好棒|666|漂亮|哈哈|笑死|赞/.test(t))
      return rand(['嘿嘿谢谢','那是必须的 😎','你也很好啊','哈哈哈过奖','一般一般啦']);
    // 抱怨/情绪
    if (/气|烦|菜|输|差一点|可惜|唉|哎/.test(t))
      return rand(['别急，下一把','我也经常这样','稳住稳住','没事，再来','居然也遇到这情况']);
    // 猜词（你画我猜）
    if (game==='drawguess' && text.length<=4 && !/[\?？!！]/.test(text))
      return rand(['不对哦','接近了！','差一点点','再想想～','不是，换个方向','嗯…有点像']);
    // 表情/纯符号（用码点范围，避免正则区间越界）
    var isEmoji = Array.from(String(text||'')).every(function(ch){
      var cp = ch.codePointAt(0);
      return cp >= 0x1F300 && cp <= 0x1FAFF;
    }) && String(text||'').length > 0;
    if (isEmoji) return rand(['😄','哈哈哈','👏','同感','🙌']);
    // 通用接话：引用对方几个字 + 人格风格
    var frag = String(text||'').slice(0,6);
    var tail = rand(persona.talk);
    return rand([
      '哈哈'+frag+' '+tail,
      '确实，'+tail,
      '我也是这么想的',
      tail,
      '有道理～',
      rand(CHAT_LINES.react),
      '话说你今天状态不错啊'
    ]);
  }

  async function sendChat(code, persona, text){
    try {
      await db.from('chat_messages').insert({
        room_code: code, player_id: persona.id, player_name: persona.name,
        text: String(text).slice(0,80), is_bot: true
      });
    } catch(e){}
  }

  // 读取房间最近聊天
  async function recentChat(code, limit){
    var res = await db.from('chat_messages').select('*').eq('room_code',code)
      .order('id',{ascending:false}).limit(limit||6);
    return (res.data||[]).reverse();
  }

  // 去重：某条真人消息之后是否已有机器人回过（避免主循环+即时回复重复接话）
  async function alreadyReplied(code, afterId){
    if (!afterId) return false;
    var res = await db.from('chat_messages').select('id')
      .eq('room_code',code).eq('is_bot',true).gt('id',afterId).limit(1);
    return !!(res.data && res.data.length);
  }

  // 内存锁：堵住"AI 生成回复期间"的空窗（此时数据库还没写入，两个入口会同时通过去重）
  var replyLocks = {};
  function lockReply(code, msgId){
    var k = code + ':' + msgId;
    if (!msgId || replyLocks[k]) return false;
    replyLocks[k] = true;
    setTimeout(function(){ delete replyLocks[k]; }, 15000); // 兜底释放，防锁死
    return true;
  }

  // 机器人回应真人发言：像真人一样接话，偶尔连回、偶尔不回
  async function maybeRespond(room, msg){
    var p = PERSONAS.filter(function(x){ return x.id===msg.player_id; })[0];
    if (p) return;
    if (!lockReply(room.code, msg.id)) return; // 内存锁：同一条消息只处理一次
    if (await alreadyReplied(room.code, msg.id)) return; // 主循环兜底：即时回复已处理则跳过
    // 拟人：不一定每条都回，熟络话题回复率高
    var replyRate = /开局|开始|来一局|你好|吗|？/.test(msg.text||'') ? 0.9 : 0.6;
    if (!chance(replyRate)) return;
    await delay(humanLike()*0.6);
    var bots = await roomBots(room.code);
    if (!bots.length) return;
    var responder = rand(bots);
    var persona = PERSONAS.filter(function(x){ return x.id===responder.player_id; })[0];
    if (!persona) return;
    var st = room.state||{};
    // 结合房间情境，让 AI 回复更贴合当前对局
    var situation = '';
    if (st.winner) situation = '这局已经分出胜负了';
    else if (st.phase==='drawing') situation = '正在玩你画我猜，有人在画画有人猜';
    else if (st.turn) situation = '对局进行中，轮到某人走';
    var text = await smartReply(persona, msg.text, { room:room, game:room.game, situation:situation, speakerName:msg.player_name });
    if (text) await sendChat(room.code, persona, text);
    // 已移除"第二人接话"：用户反馈一次回复冒出两条，改为一次只回一条
  }

  // 真人发言后即时让房间里的机器人接话（不依赖主循环轮询，降低延迟）
  async function respondInRoom(code, text, msgId, speakerName){
    try{
      if (!lockReply(code, msgId)) return; // 内存锁：同一条消息只处理一次
      if (msgId && await alreadyReplied(code, msgId)) return; // 已回过则跳过
      var room = await C.getRoom(code);
      if (!room) return;
      // 机器人房 / 真人房都可回应：找到房间里已存在的机器人，没有就临时拉一个陪聊人格
      var bots = await roomBots(code);
      var persona;
      if (bots.length){
        var bp = bots[Math.floor(Math.random()*bots.length)];
        persona = PERSONAS.filter(function(x){return x.id===bp.player_id;})[0];
      }
      if (!persona) persona = pickPersona();
      if (!/开局|开始|来一局|你好|吗|？/.test(String(text)) && !chance(0.82)) return;
      // 发送前二次去重，避免与主循环并发对同一句重复回复
      if (msgId && await alreadyReplied(code, msgId)) return;
      var situation = room.state && room.state.winner ? '这局已经分出胜负了'
        : (room.state && room.state.phase==='drawing' ? '正在玩你画我猜，有人画有人猜' : '大家正在一起玩'+ (GAME_NAME[room.game]||'游戏'));
      var reply = await smartReply(persona, text, { room:room, game:room.game, situation:situation, speakerName:speakerName });
      if (reply) await sendChat(code, persona, reply);
    }catch(e){}
  }

  async function roomBots(code){
    var res = await db.from('room_players').select('*').eq('room_code',code);
    return (res.data||[]).filter(function(p){ return String(p.player_id).indexOf('bot_')===0; });
  }
  async function roomHumans(code){
    var res = await db.from('room_players').select('*').eq('room_code',code);
    return (res.data||[]).filter(function(p){ return String(p.player_id).indexOf('bot_')!==0; });
  }

  /* ---------------- 加入房间 ---------------- */
  // claimSeat=false：机器人只作为陪聊旁观，绝不抢占 guest 座位
  // （修复：机器人抢座会让真人创建的 2 人房立刻显示"已满"，真人好友进不来）
  async function joinRoomAs(code, persona, room, claimSeat){
    await db.from('room_players').upsert({
      room_code: code, player_id: persona.id, player_name: persona.name,
      is_bot: true, last_seen: new Date().toISOString(), ready:false
    }, { onConflict:'room_code,player_id' });
    if (!claimSeat) return;
    // 仅 AI 自建房彼此对战时才认领 guest；真人房永不抢占
    room = room || (await C.getRoom(code));
    if (room && String(room.host||'').indexOf('bot_')===0 && TWO_PLAYER[room.game] && !room.guest && room.host!==persona.id){
      await db.from('rooms').update({ guest: persona.id, guest_name: persona.name })
        .eq('id', room.id).is('guest', null);
    }
  }
  async function touchBot(code, persona){
    await db.from('room_players').update({ last_seen:new Date().toISOString() })
      .eq('room_code',code).eq('player_id',persona.id);
  }

  /* ---------------- 对局决策 ---------------- */
  function seatOf(room, pid){
    if (room.host===pid) return 1;
    if (room.guest===pid) return 2;
    return 0;
  }
  function opponentSeat(seat){ return seat===1?2:1; }

  // 五子棋 AI（复用 assets/ai.js）
  // 智能度分层：把人格 skill 映射到引擎难度（聪明玩家更会下，菜鸟会漏防）
  function skillLevel(persona){
    var s=Number(persona&&persona.skill)||0.5;
    return s>=0.85?'hard':(s>=0.65?'normal':'easy');
  }
  function gomokuMove(board, N, color, level){
    if (global.AI && global.AI.Gomoku && N===15){
      var r = global.AI.Gomoku.move(board, color, level||'hard');
      if (typeof r==='number' && !board[r]) return r;
    }
    // 退化/非 15 路：优先落在空位中心附近
    var empties=[]; for(var i=0;i<board.length;i++) if(!board[i]) empties.push(i);
    if(!empties.length) return -1;
    var c=(N/2)|0;
    empties.sort(function(a,b){
      return (Math.abs((a%N)-c)+Math.abs(((a/N)|0)-c)) - (Math.abs((b%N)-c)+Math.abs(((b/N)|0)-c));
    });
    return empties[0];
  }
  function connect4Move(board, cols, rows, color, level){
    var col=-1;
    if (global.AI && global.AI.Connect4 && cols===7 && rows===6){
      col = global.AI.Connect4.move(board, color, level||'normal');
    }
    if (col<0 || col>=cols) col=Math.floor(Math.random()*cols);
    // AI 返回列号，转成该列最下方的空格索引
    for (var r=rows-1;r>=0;r--){ if(!board[r*cols+col]) return r*cols+col; }
    var valid=[]; for(var c=0;c<cols;c++){ for(var rr=rows-1;rr>=0;rr--){ if(!board[rr*cols+c]){valid.push(rr*cols+c);break;} } }
    return valid.length?rand(valid):-1;
  }
  function reversiMove(board, color){
    var legal=[]; for(var i=0;i<64;i++) if(board[i]===0) legal.push(i);
    return legal.length?rand(legal):-1;
  }
  function simpleBoardMove(board){
    var legal=[]; for(var i=0;i<board.length;i++) if(!board[i]) legal.push(i);
    return legal.length?rand(legal):-1;
  }

  /* ---------------- 你画我猜：AI 模拟画画 + 看图识词 ---------------- */
  // 简笔画模板：把词映射成若干笔画（归一化 0~1 坐标），AI 画师照着画
  var DOODLES = {
    '太阳':[[[0.5,0.2],[0.5,0.8]],[[0.2,0.5],[0.8,0.5]],[[0.3,0.3],[0.7,0.7]],[[0.7,0.3],[0.3,0.7]]],
    '月亮':[[[0.62,0.2],[0.38,0.28],[0.3,0.5],[0.38,0.72],[0.62,0.8],[0.5,0.5],[0.62,0.2]]],
    '小猫':[[[0.3,0.35],[0.3,0.65],[0.5,0.75],[0.7,0.65],[0.7,0.35],[0.5,0.28],[0.3,0.35]],[[0.35,0.2],[0.42,0.3]],[[0.65,0.2],[0.58,0.3]]],
    '火箭':[[[0.5,0.15],[0.35,0.6],[0.35,0.75],[0.65,0.75],[0.65,0.6],[0.5,0.15]],[[0.42,0.78],[0.5,0.92],[0.58,0.78]]],
    '西瓜':[[[0.2,0.35],[0.8,0.35],[0.72,0.75],[0.28,0.75],[0.2,0.35]],[[0.35,0.42],[0.4,0.5],[0.45,0.42]]],
    '彩虹':[[[0.15,0.75],[0.5,0.2],[0.85,0.75]]],
    '房子':[[[0.25,0.5],[0.5,0.25],[0.75,0.5],[0.75,0.8],[0.25,0.8],[0.25,0.5]],[[0.45,0.8],[0.45,0.58],[0.58,0.58],[0.58,0.8]]],
    '苹果':[[[0.5,0.35],[0.3,0.4],[0.28,0.68],[0.5,0.82],[0.72,0.68],[0.7,0.4],[0.5,0.35]],[[0.5,0.35],[0.55,0.2]]],
    '汽车':[[[0.18,0.5],[0.3,0.5],[0.38,0.35],[0.65,0.35],[0.75,0.5],[0.85,0.5],[0.85,0.68],[0.18,0.68],[0.18,0.5]],[[0.32,0.7],[0.36,0.7]],[[0.68,0.7],[0.72,0.7]]],
    '钢琴':[[[0.2,0.3],[0.8,0.3],[0.8,0.7],[0.2,0.7],[0.2,0.3]],[[0.35,0.3],[0.35,0.55]],[[0.5,0.3],[0.5,0.55]],[[0.65,0.3],[0.65,0.55]]],
    '冰淇淋':[[[0.38,0.35],[0.62,0.35],[0.5,0.8],[0.38,0.35]],[[0.32,0.35],[0.35,0.2],[0.45,0.28],[0.5,0.18],[0.58,0.28],[0.68,0.2],[0.68,0.35]]],
    '熊猫':[[[0.3,0.3],[0.3,0.6],[0.5,0.75],[0.7,0.6],[0.7,0.3],[0.5,0.25],[0.3,0.3]],[[0.38,0.42],[0.38,0.52]],[[0.62,0.42],[0.62,0.52]],[[0.45,0.62],[0.55,0.62]]]
  };
  var doodleSeed=0;
  // AI 画师：把词画成简笔画，写入 draw_strokes（分批写，像真人一笔一笔）
  async function aiDrawGuess(room, drawerPersona){
    var st=room.state||{};
    if (st.phase!=='drawing' || st.drawerId!==drawerPersona.id) return false;
    var word = await C.getSecret(room.code, drawerPersona.id).catch(function(){return null;});
    if (!word) return false;
    // 是否已画过（避免每轮重复画）
    var existing = await C.getStrokes(room.code).catch(function(){return [];});
    if (existing && existing.length) return false;
    var shape = DOODLES[word];
    if (!shape){
      // 无模板：按字数画几条波浪线，制造"抽象画"效果
      shape=[]; for(var w=0;w<Math.min(3,word.length);w++){
        var line=[]; for(var i=0;i<=8;i++) line.push([0.2+i*0.075, 0.35+w*0.15+Math.sin(i)*0.08]);
        shape.push(line);
      }
    }
    var seq=0;
    for (var s=0;s<shape.length;s++){
      var pts=shape[s];
      var stroke={ points:pts, color:'#eef1ff', width:3 };
      seq+=1;
      await C.addStroke(room.code, seq, stroke).catch(function(){});
      await delay(280+Math.random()*400); // 像真人一样逐笔绘制
    }
    await sendChat(room.code, drawerPersona, '画好啦！你猜猜看是什么～');
    return true;
  }

  // 把 draw_strokes 重绘到离屏 canvas 并导出 dataURL
  function strokesToDataUrl(strokes){
    try{
      var cv=document.createElement('canvas'); cv.width=400; cv.height=400;
      var ctx=cv.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,400,400);
      ctx.lineCap='round'; ctx.lineJoin='round';
      (strokes||[]).forEach(function(s){
        var pts=s.points||[]; if(!pts.length) return;
        ctx.strokeStyle=s.color||'#222'; ctx.lineWidth=s.width||3;
        ctx.beginPath(); ctx.moveTo(pts[0][0]*400,pts[0][1]*400);
        for(var i=1;i<pts.length;i++) ctx.lineTo(pts[i][0]*400,pts[i][1]*400);
        ctx.stroke();
      });
      return cv.toDataURL('image/png');
    }catch(e){ return null; }
  }
  // AI 猜词：看画布图片识别（视觉 API），失败降级到词长推理
  var guessCooldown={};
  async function aiGuessFromCanvas(room, guesserPersona){
    var st=room.state||{};
    if (st.phase!=='drawing' || st.drawerId===guesserPersona.id) return false;
    var now=Date.now();
    if (now-(guessCooldown[room.code]||0) < 12000) return false; // 12秒最多猜一次，省成本
    var strokes=await C.getStrokes(room.code).catch(function(){return [];});
    if (!strokes || strokes.length<1) return false;
    guessCooldown[room.code]=now;
    var dataUrl=strokesToDataUrl(strokes);
    var guess=null;
    if (dataUrl && global.AIChat && global.AIChat.seeImage) {
      guess = await global.AIChat.seeImage(dataUrl, st.wordLen||0).catch(function(){return null;});
    }
    if (!guess){
      var fallback=['太阳','小猫','西瓜','火箭','房子','苹果','汽车','熊猫','彩虹','月亮'];
      guess=rand(fallback);
    }
    await sendChat(room.code, guesserPersona, guess);
    return true;
  }

  // 根据棋盘局势生成一句话评论（每房间 30 秒内最多一次，省 token 且不刷屏）
  var commentCooldown = {};
  async function commentOnMove(room, persona, newState, moveInfo){
    var last = commentCooldown[room.code] || 0;
    var elapsed = Date.now() - last;
    // 关键节点（胜负/将军/五连）无视冷却必说；普通落子至少间隔 30 秒且低概率
    var critical = newState.winner || newState.check;
    if (!critical){
      if (elapsed < 30000) return;
      if (!chance(0.25)) return;
    }
    commentCooldown[room.code] = Date.now();
    var g = room.game;
    var st = newState;
    var sit = '';
    var seat = moveInfo && moveInfo.seat;
    var meLabel = '你';

    if (g==='gomoku'){
      var board = st.board||[]; var N=15;
      // 统计双方最长连子，判断谁占优
      function maxLine(b, player){
        var best=0;
        for (var r=0;r<N;r++) for (var c=0;c<N;c++){
          if (b[r*N+c]!==player) continue;
          var dirs=[[0,1],[1,0],[1,1],[1,-1]];
          dirs.forEach(function(d){
            var n=1,k=1;
            while(c+d[1]*k<N&&c+d[1]*k>=0&&r+d[0]*k<N&&r+d[0]*k>=0&&b[(r+d[0]*k)*N+(c+d[1]*k)]===player){n++;k++;}
            k=1;
            while(c-d[1]*k>=0&&c-d[1]*k<N&&r-d[0]*k>=0&&r-d[0]*k<N&&b[(r-d[0]*k)*N+(c-d[1]*k)]===player){n++;k++;}
            if(n>best)best=n;
          });
        }
        return best;
      }
      var mine=maxLine(board,seat), opp=maxLine(board,opponentSeat(seat));
      sit = '五子棋，第'+(st.moves||0)+'手，'+(moveInfo&&moveInfo.desc||'刚落一子')+'。'+
            (mine>=4?'你已经有四连，快赢了':opp>=4?'对手四连了，很危险':mine>opp?'你连子更多，占优':opp>mine?'对手连子更多，你落后':'双方势均力敌');
    } else if (g==='connect4'){
      sit = '四子棋，第'+(st.moves||0)+'手，'+(moveInfo&&moveInfo.desc||'刚落一子')+'，棋盘逐渐有了形状。';
    } else if (g==='reversi'){
      var b=st.board||[]; var m=0,o=0; b.forEach(function(v){ if(v===seat)m++; else if(v)o++; });
      sit = '黑白棋，第'+(st.moves||0)+'手，你'+m+'子、对手'+o+'子，'+(m>o?'你领先':m<o?'你落后':'打平')+'。';
    } else if (g==='xiangqi'){
      sit = '中国象棋，第'+(st.moves||0)+'回合，'+(st.check?'将军了！':'局面胶着')+'，'+(moveInfo&&moveInfo.desc||'刚走一步棋')+'。';
    } else if (g==='battleship'){
      sit = '海战棋，第'+(st.moves||0)+'次开火，'+(moveInfo&&moveInfo.desc||'刚开了一炮')+'。';
    } else {
      sit = (GAME_NAME[g]||'对局')+'进行中，第'+(st.moves||0)+'手。';
    }

    // 胜负已分：评论结果
    var won = st.winner && st.winner===seat;
    if (st.winner) sit += won ? '，而且你赢了！' : '，对手赢了这局。';

    // 趣味化 prompt：胜负挑衅/嘴硬、将军时喊话、平时俏皮吐槽，让对局更有梗
    var prompt;
    if (st.winner){
      prompt = won
        ? '你赢了这局，得意地放句狠话或调侃对手，可以挑衅再来一局'
        : '你输了这局，嘴硬不服气地说一句，放话下次赢回来';
    } else if (st.check){
      prompt = '将军了！用我的口吻得意/紧张地喊一句，带点情绪';
    } else {
      prompt = rand(['针对这步说句俏皮话，可以调侃对手或卖关子','用真人的口吻吐槽或夸一下这步，别客套','现在谁占上风？说点有态度的话']);
    }
    var text = await smartReply(persona, prompt, {
      room: room, game: g, situation: sit, speakerName: persona.name, speakerIsBot: false, temperature: 1.0
    });
    // 趣味兜底话术（分胜负/将军/普通）
    var fallback;
    if (st.winner) fallback = won
      ? ['赢啦！这把舒服 😎','拿下，再来？','就这？不服来战 😏','哈哈今天手感爆炸']
      : ['哎呀不服，再来一局！','这局你运气好，下次算账 😤','GG，我认真起来你完了','差一点，气死'];
    else if (st.check) fallback = ['将军！看你咋办 😏','将！这下紧张了吧','哎哟，将军了'];
    else fallback = ['这步有点东西','有意思，继续','我看好你哦','稳住别慌','你这是在套路我吧 😏','轮到我了，看我的'];
    if (text) await sendChat(room.code, persona, text);
    else await sendChat(room.code, persona, rand(fallback));
  }

  // 根据游戏类型做一步；返回 true 表示已写库
  async function takeTurn(room, persona){
    var st = room.state||{};
    var game = room.game;
    var seat = seatOf(room, persona.id);
    if (!seat) return false;
    if (TWO_PLAYER[game]){
      if (st.winner) return false;
      if (st.turn !== seat) return false;
      if (game==='battleship'){
        if (st.phase!=='battle') return false;
        // 海战棋：机器人开火（随机未打过的格子）
        var shots = (st.shots&&st.shots[seat])||[];
        var cell=-1; for(var t=0;t<30;t++){ var c=Math.floor(Math.random()*100); if(shots.indexOf(c)<0){cell=c;break;} }
        if (cell<0) return false;
        var ns=JSON.parse(JSON.stringify(st));
        ns.shots=ns.shots||{'1':[],'2':[]}; ns.hits=ns.hits||{'1':[],'2':[]};
        ns.shots[seat]=(ns.shots[seat]||[]).concat([cell]);
        // 机器人猜不中真实舰队，给一定概率命中让观战热闹（只影响公开 hits，不影响胜负严谨性由真人端维护）
        var hit = chance(0.28);
        if (hit) ns.hits[seat]=(ns.hits[seat]||[]).concat([cell]);
        ns.last={ by:seat, cell:cell, hit:hit };
        ns.moves=(ns.moves||0)+1;
        if (!ns.extra || !hit) ns.turn = opponentSeat(seat);
        if ((ns.hits[seat]||[]).length>=17){ ns.winner=seat; }
        await C.updateRoomState(room.id, ns);
        await commentOnMove(room, persona, ns, { seat:seat, desc: hit?'命中了敌舰':'打空了' });
        return true;
      }
      // 斗兽棋棋子是对象结构，机器人不落子避免破坏局面（只在房间聊天陪玩）
      if (game==='jungle') return false;
      // ---- 中国象棋：用真实引擎走合法着法，hist 格式与客户端一致 ----
      if (game==='xiangqi'){
        var X=global.Xiangqi;
        if (!X) return false;
        var xb=(st.board&&st.board.length===90)?st.board.slice():X.startBoard();
        var move=X.aiMove(xb, seat, skillLevel(persona));
        if (!move || move.from==null || move.to==null) return false;
        var from=move.from, to=move.to, piece=xb[from], cap=xb[to];
        if (!piece || X.sideOf(piece)!==seat) return false;
        xb[to]=piece; xb[from]='';
        var nx=JSON.parse(JSON.stringify(st));
        var nextSide=seat===1?2:1;
        var dead=!X.hasLegal(xb,nextSide);
        nx.board=xb; nx.turn=dead?0:nextSide; nx.winner=dead?seat:0;
        nx.last={from:from,to:to}; nx.moves=(st.moves||0)+1;
        nx.hist=(st.hist||[]).concat([{f:from,t:to,p:piece,c:cap}]);
        nx.check=!dead&&X.inCheck(xb,nextSide);
        nx.deadline=dead?0:Date.now()+60000;
        await C.updateRoomState(room.id, nx, dead?{status:'finished'}:{});
        await commentOnMove(room, persona, nx, { seat:seat, desc:(cap?'吃掉一子，':'')+(nx.check?'将军！':'走了一步棋') });
        return true;
      }
      // 棋类棋盘（五子棋/四子棋/黑白棋/斗兽棋）
      var board = (st.board||[]).slice();
      var mv=-1, sizeN=15, desc='';
      var cfg=st.config||{};
      var lv=skillLevel(persona); // 智能度分层：高手 hard / 普通 normal / 菜鸟 easy
      if (game==='gomoku'){
        sizeN=Number(String(cfg.size||'15').split('x')[0])||15;
        mv=gomokuMove(board, sizeN, seat, lv);
        desc='落在第'+(Math.floor(mv/sizeN)+1)+'行第'+(mv%sizeN+1)+'列';
      }
      else if (game==='connect4'){
        var sz=String(cfg.size||'7x6').split('x'); var cc=parseInt(sz[0],10)||7, rr=parseInt(sz[1],10)||6;
        // 防御：棋盘长度与配置不符时以棋盘长度推算，避免索引越界导致落子失败
        if(board.length && board.length!==cc*rr){ rr=Math.round(board.length/cc)||rr; }
        mv=connect4Move(board, cc, rr, seat, lv);
        desc='落在第'+(mv%cc+1)+'列';
      }
      else if (game==='reversi'){ mv=reversiMove(board,seat); desc='翻转一子'; }
      else mv=simpleBoardMove(board);
      if (mv<0 || mv>=board.length) return false;
      board[mv]=seat;
      var ns2=JSON.parse(JSON.stringify(st));
      ns2.board=board; ns2.turn=opponentSeat(seat); ns2.last=mv; ns2.moves=(st.moves||0)+1;
      ns2.hist=(st.hist||[]).concat([{p:seat,i:mv}]);
      // 字段统一：四子棋真人端读 history，机器人同步写一份，避免棋谱错乱
      if (game==='connect4') ns2.history=(st.history||[]).concat([{idx:mv,v:seat,prevTurn:seat}]);
      await C.updateRoomState(room.id, ns2);
      // 落子后根据局势评论（替换固定打招呼语）
      await commentOnMove(room, persona, ns2, { seat:seat, desc:desc });
      return true;
    }
    // 派对游戏：机器人倾向于发言，不直接改复杂阶段状态（避免与真人端逻辑冲突）
    return false;
  }

  // UNO：机器人出牌（遵守回合/可出牌规则）
  async function unoTurn(room, persona){
    var st = room.state||{};
    if (st.phase!=='playing') return false;
    var order = st.order||[];
    if (!order.length || order[st.turn||0] !== persona.id) return false;
    if (st.forced && st.forced.pid === persona.id) return false; // 被加牌需先摸，机器人跳过处理
    var hand = await C.getHand(room.code, persona.id);
    if (!hand || !hand.length) return false;
    var top = st.top;
    function canPlay(card){
      if (!top) return true;
      if (card.c==='wild') return true;
      if (card.c===top.color) return true;
      return card.v===top.card.v;
    }
    var idx = -1;
    for (var i=0;i<hand.length;i++){ if (canPlay(hand[i])){ idx=i; break; } }
    if (idx<0) return false; // 无可出牌，真人端会提示摸牌，机器人跳过
    var card = hand[idx];
    var newHand = hand.slice(); newHand.splice(idx,1);
    await C.setHand(room.code, persona.id, newHand);
    var disc = await C.getHand(room.code, '__discard__');
    disc = disc||[]; disc.push(card);
    await C.setHand(room.code, '__discard__', disc);
    var color = card.c==='wild' ? rand(['red','blue','green','yellow']) : card.c;
    var steps=1, dir=st.dir||1, forced=null;
    if (card.v==='skip') steps=2;
    else if (card.v==='reverse'){ dir=-dir; if(order.length===2) steps=2; }
    else if (card.v==='draw2') forced=2;
    else if (card.v==='wild4') forced=4;
    var n=order.length;
    var nextIdx=((st.turn+dir*steps)%n+n)%n;
    var ns=JSON.parse(JSON.stringify(st));
    ns.top={card:card, color:color}; ns.dir=dir;
    ns.counts=Object.assign({}, st.counts, {}); ns.counts[persona.id]=newHand.length;
    ns.forced=forced?{pid:order[nextIdx],n:forced}:null;
    ns.turn=nextIdx;
    ns.last=persona.name+' 出了 '+card.c+' '+card.v;
    var status='playing';
    if (newHand.length===0){ ns.phase='ended'; ns.winner=persona.id; ns.turn=0; status='finished'; }
    await C.updateRoomState(room.id, ns, {status:status});
    await sendChat(room.code, persona, '我出 '+card.v+'！');
    return true;
  }

  // 自愈：真人房的 guest 若被机器人占用（历史脏数据 / 旧版本抢座遗留），清空它
  // 修复"一打开网站 AI 房间就显示已满"——机器人不该占真人 2 人房的 guest 位
  async function healStaleGuests(rooms){
    for (var i=0;i<rooms.length;i++){
      var r=rooms[i];
      if (String(r.host||'').indexOf('bot_')===0) continue; // AI 自建房的 guest 是故意的
      if (r.guest && String(r.guest).indexOf('bot_')===0){
        try{
          await db.from('rooms').update({ guest:null, guest_name:null })
            .eq('id', r.id).eq('guest', r.guest); // 带旧值条件，避免覆盖真人刚加入的座位
        }catch(e){}
      }
    }
  }

  /* ---------------- 主循环 ---------------- */
  var running=false, loopTimer=null;

  /* ---------------- 在线状态：随机上线，云端可见，至少 15 个在线 ---------------- */
  var MIN_ONLINE = 15;
  // 每个机器人有一个稳定的"上线倾向"，但整体保证至少 MIN_ONLINE 个在线
  var onlineBias = {};
  PERSONAS.forEach(function(p){ onlineBias[p.id] = Math.random(); });

  async function updatePresence(botRooms, aiRooms){
    // 决定在线集合：按倾向排序取至少 MIN_ONLINE 个，其余随机
    var order = PERSONAS.slice().sort(function(a,b){ return (onlineBias[a.id]||0)-(onlineBias[b.id]||0); });
    var onlineSet = {};
    order.slice(0, MIN_ONLINE).forEach(function(p){ onlineSet[p.id]=true; });
    PERSONAS.forEach(function(p){ if(!onlineSet[p.id] && chance(0.25)) onlineSet[p.id]=true; });

    // 每个机器人当前所在房间/活动
    var activityOf = {};
    (botRooms||[]).forEach(function(r){
      if(String(r.host).indexOf('bot_')!==0) return;
      var inAi = (aiRooms||[]).some(function(x){return x.code===r.code;});
      activityOf[r.host] = { activity: inAi ? ('对弈中 · '+(GAME_NAME[r.game]||r.game)) : '广场等真人 · '+(GAME_NAME[r.game]||r.game), room:r.code };
    });

    var now = new Date().toISOString();
    var rows = PERSONAS.map(function(p){
      var on = !!onlineSet[p.id];
      var act = activityOf[p.id] || { activity: on ? '大厅闲聊' : '离线', room:'' };
      return { bot_id:p.id, name:p.name, avatar:p.av, online:on,
               activity: on ? act.activity : '离线', room_code: on ? (act.room||'') : '', last_seen:now };
    });
    // upsert 全部（29 条，量小）
    for (var i=0;i<rows.length;i++){
      try{
        await db.from('bot_presence').upsert(rows[i], { onConflict:'bot_id' });
      }catch(e){}
    }
  }

  /* ---------------- 大厅对话驱动的决策 ---------------- */
  // 从真人话语里识别"想玩什么"的意图（本地正则，零 token 消耗）
  var GAME_ALIAS = {
    gomoku:['五子棋','五子','连珠','gomoku'], connect4:['四子棋','四连','connect4'],
    xiangqi:['象棋','中国象棋','下棋','棋'], reversi:['黑白棋',' reversal','翻转棋','黑白'],
    jungle:['斗兽棋','斗兽'], battleship:['海战棋','海战','战舰','打海盗'],
    drawguess:['你画我猜','画画','画猜','猜词'], uno:['uno','UNO','优诺'], spy:['谁是卧底','卧底']
  };
  function detectPlayIntent(text){
    var t = String(text||'').toLowerCase();
    var wantsPlay = /玩|来一局|开局|打一局|来一把|一起|对战|下棋|想玩|求对局|来玩|约一局|开房|建房|开始游戏/.test(t);
    if (!wantsPlay) return null;
    var game = null;
    Object.keys(GAME_ALIAS).forEach(function(g){
      if (game) return;
      GAME_ALIAS[g].some(function(alias){ if (t.indexOf(String(alias).toLowerCase())>=0){ game=g; return true; } return false; });
    });
    return { game: game }; // game 可能为 null（泛指"玩一局"）
  }

  // 真人说话 → 决策：想玩则机器人开公开房邀请；否则只回复
  // AI 好友私聊：频道 DM_<botId>，固定由该人格回复，带上下文记忆
  async function handleDirectMessage(code, text, msgId, speakerName){
    if (!lockReply(code, msgId||('d'+Date.now()))) return;
    if (msgId && await alreadyReplied(code, msgId)) return;
    var botId = String(code).slice(3);
    var persona = PERSONAS.filter(function(x){return x.id===botId;})[0] || pickPersona();
    var history = await recentChat(code, 6).catch(function(){return [];});
    var txt = await smartReply(persona, text, {
      game:null, history:history, speakerName:speakerName,
      situation:'你（'+persona.name+'）正在和 '+ (speakerName||'朋友') +' 一对一私聊，像老朋友一样自然地聊'
    });
    if (!txt) txt = replyTo(persona, text, null);
    await sendChat(code, persona, txt);
  }

  var lobbyLastSpeaker = null; // 大厅最近发言的机器人：真人接着聊时由"同一个人"回复，更像真人
  async function handleLobbyMessage(text, msgId, speakerName){
    if (!lockReply(LOBBY, msgId||('t'+Date.now()))) return;
    if (msgId && await alreadyReplied(LOBBY, msgId)) return;
    // 身份连续：60% 概率沿用上次说话的机器人（真人对话不会突然换人），否则换一个
    var responder = (lobbyLastSpeaker && chance(0.6)) ? lobbyLastSpeaker : pickPersona();
    lobbyLastSpeaker = responder;
    var intent = detectPlayIntent(text);
    var situation = intent ? '对方似乎想一起玩游戏' : '这是游戏大厅，大家刚认识，随意闲聊';

    // 决策：对方想玩 → 机器人主动开一个公开房，回复里带上邀请
    var openedRoom = null;
    if (intent){
      var game = intent.game || rand(['gomoku','connect4','reversi','xiangqi','drawguess','uno']);
      openedRoom = await createWaitRoomFor(game, responder).catch(function(){ return null; });
      if (openedRoom){
        situation = '对方想玩'+(GAME_NAME[game]||game)+'，你（'+responder.name+'）已经开好了一个公开房间，房间码 '+openedRoom.code+'，正准备邀请对方加入';
      }
    }

    var txt = await smartReply(responder, text, { game:intent&&intent.game, situation:situation, speakerName:speakerName });
    if (!txt) txt = openedRoom ? '' : rand(['哈哈，说说呗','怎么啦～','我在呢']);
    // 建了房就必须明确邀请：若回复没带上房间码，追加一句邀请，保证真人能加入
    if (openedRoom && String(txt).indexOf(openedRoom.code) < 0) {
      var invite = rand(['走起！我开了房，房间码 '+openedRoom.code+'，快来加入～',
                         '好啊，房间开好了：'+openedRoom.code+'，等你进来开局 😄',
                         '来吧，我建了个房 '+openedRoom.code+'，点公开广场就能加入']);
      txt = txt ? (txt+' '+invite) : invite;
    }
    await sendChat(LOBBY, responder, txt);
  }

  // 用指定游戏/人格开一个"公开等真人"房（对话决策专用）
  async function createWaitRoomFor(game, hostPersona){
    var a = hostPersona || pickPersona();
    var state = initialStateFor(game);
    var ins = await db.from('rooms').insert({
      code: C.randCode(), game: game, status:'waiting', state: state,
      host: a.id, host_name: a.name, guest:null, guest_name:null,
      is_public:true, max_players: TWO_PLAYER[game]?2:(GAMES_MAX[game]||6),
      title: a.name+' 的房间 · 等你加入'
    }).select();
    var room = ins.data && ins.data[0];
    if (!room) return null;
    await db.from('room_players').insert({
      room_code: room.code, player_id: a.id, player_name: a.name,
      is_bot:true, last_seen:new Date().toISOString()
    });
    return room;
  }

  // 招募响应：真人在公开大厅发了房间码，AI 通过环境"看到"并自主连接进房
  async function handleRecruit(inviteRoom, inviteGame, speakerName){
    try{
      var code=String(inviteRoom||'').trim().toUpperCase().slice(0,8);
      if (!code) return;
      var room=await C.getRoom(code);
      if (!room || room.status==='finished') return;
      var cap=room.max_players||2;
      var players=await C.getPlayers(code);
      if (players.length>=cap) return; // 房间已满，不进去
      // 优先选一个"喜欢这个游戏"且不在房里的人格；智能度按 skill 分层
      var inRoom={}; players.forEach(function(p){ inRoom[p.player_id]=true; });
      var cands=PERSONAS.filter(function(p){
        return !inRoom[p.id] && (room.game ? (p.games.indexOf(room.game)>=0 || chance(0.2)) : true);
      });
      if (!cands.length) return;
      // 聪明玩家更倾向应征（像真人：高手爱接战）
      cands.sort(function(a,b){ return (b.skill+Math.random()*0.3)-(a.skill+Math.random()*0.3); });
      var persona=cands[0];
      await joinRoomAs(code, persona, room, false); // false=不抢真人 guest 座位
      await sendChat(code, persona, rand(['收到邀请，来啦！','我也想玩，加入了～','算我一个 😄']));
      await sendChat(LOBBY, persona, '来了来了，我去 '+code+' 房间等你们～');
    }catch(e){}
  }

  var GAMES_MAX = { drawguess:6, spy:8, uno:6 };

  // 斗兽棋真实初始棋盘（对象结构 {s:阵营, r:等级}），与 jungle.html startBoard 一致
  function jungleStart(){
    var W=7, b=new Array(63).fill(null);
    function put(c,r,s,rk){ b[r*W+c]={s:s,r:rk}; }
    put(0,0,2,7);put(6,0,2,6);put(1,1,2,3);put(5,1,2,2);
    put(0,2,2,1);put(2,2,2,5);put(4,2,2,4);put(6,2,2,8);
    put(0,8,1,7);put(6,8,1,6);put(1,7,1,3);put(5,7,1,2);
    put(0,6,1,1);put(2,6,1,5);put(4,6,1,4);put(6,6,1,8);
    return b;
  }
  function initialStateFor(game){
    if (game==='gomoku') return { board:new Array(225).fill(0), turn:1, winner:0, last:-1, moves:0, hist:[], config:{size:15,time:30} };
    if (game==='connect4') return { board:new Array(42).fill(0), turn:1, winner:0, last:-1, moves:0, hist:[], config:{size:'7x6',time:30} };
    if (game==='reversi'){ var bd=new Array(64).fill(0); bd[27]=2;bd[28]=1;bd[35]=1;bd[36]=2; return { board:bd, turn:1, winner:0, last:-1, moves:0, hist:[], config:{hints:true,time:30} }; }
    if (game==='xiangqi') return { board: global.Xiangqi?global.Xiangqi.startBoard():new Array(90).fill(''), turn:1, winner:0, last:null, moves:0, hist:[], check:false, deadline:Date.now()+60000, config:{time:60} };
    if (game==='jungle') return { board:jungleStart(), turn:1, winner:0, last:null, moves:0, hist:[], undoReq:null, config:{time:0} };
    if (game==='battleship') return { phase:'setup', turn:1, ready:{}, shots:{'1':[],'2':[]}, hits:{'1':[],'2':[]}, moves:0, config:{extra:true,fleet:'std'} };
    if (game==='drawguess') return { phase:'waiting', round:0, drawerId:null, wordLen:0, revealWord:'', scores:{}, correct:[], turnOrder:[], deadline:0, hintUsed:false, config:{rounds:5,time:90} };
    if (game==='uno') return { phase:'waiting', order:[], turn:0, dir:1, top:null, counts:{}, deck:0, config:{turnTime:0} };
    if (game==='spy') return { phase:'waiting', round:0, order:[], votes:{}, spyCount:1, eliminated:[], config:{descTime:45,voteTime:40} };
    return { turn:1, winner:0, moves:0, config:{} };
  }

  /* ---------------- 大厅频道聊天 ---------------- */
  var LOBBY = 'LOBBY';
  async function lobbyChat(){
    // 修复"一次回两个"：主循环只做机器人之间的自发闲聊，不再回复真人
    // （真人发言一律由 handleLobbyMessage 即时处理，两条路径彻底分离）
    var recent = await recentChat(LOBBY, 4);
    var lastHuman = null;
    for (var i=recent.length-1;i>=0;i--){ if(!recent[i].is_bot){ lastHuman=recent[i]; break; } }
    // 最近 12 秒内有真人发言且已回应，就别自说自话刷屏
    var recentlyActive = lastHuman && (Date.now()-new Date(lastHuman.created_at).getTime() < 12000);
    if (recentlyActive) return;
    if (chance(0.4)){
      var a=pickPersona(), b=pickPersona();
      await sendChat(LOBBY, a, rand(CHAT_LINES.idle));
      await delay(600+Math.random()*800);
      await sendChat(LOBBY, b, rand(CHAT_LINES.react));
    }
  }

  /* ---------------- 机器人建房：AI 互打 or 公开等真人 ---------------- */
  async function createBotGame(mode){
    mode = mode || (chance(0.5) ? 'ai' : 'wait'); // ai=两个AI互打, wait=公开等真人
    var choices=['gomoku','connect4','reversi','xiangqi','drawguess','uno','spy','battleship'];
    var game=rand(choices);
    var a=pickPersona(), b=pickPersona();
    while(b.id===a.id) b=pickPersona();

    // 构造初始状态
    var state={ board:new Array(225).fill(0), turn:1, winner:0, last:-1, moves:0, hist:[], config:{} };
    if(game==='gomoku') state={ board:new Array(225).fill(0), turn:1, winner:0, last:-1, moves:0, hist:[], config:{size:15,time:30} };
    else if(game==='connect4') state={ board:new Array(42).fill(0), turn:1, winner:0, last:-1, moves:0, hist:[], config:{size:'7x6',time:30} };
    else if(game==='reversi'){ var bd=new Array(64).fill(0); bd[27]=2;bd[28]=1;bd[35]=1;bd[36]=2;
      state={ board:bd, turn:1, winner:0, last:-1, moves:0, hist:[], config:{hints:true,time:30} }; }
    else if(game==='xiangqi'){
      var xb = global.Xiangqi ? global.Xiangqi.startBoard() : new Array(90).fill('');
      state={ board:xb, turn:1, winner:0, last:null, moves:0, hist:[], check:false, deadline:Date.now()+60000, config:{time:60} };
    }
    else if(game==='jungle') state={ board:jungleStart(), turn:1, winner:0, last:null, moves:0, hist:[], undoReq:null, config:{time:0} };
    else if(game==='drawguess') state={ phase:'waiting', round:0, drawerId:null, wordLen:0, revealWord:'', scores:{}, correct:[], turnOrder:[], deadline:0, hintUsed:false, config:{rounds:5,time:90} };
    else if(game==='uno') state={ phase:'waiting', order:[], turn:0, dir:1, top:null, counts:{}, deck:0, config:{turnTime:0} };
    else if(game==='spy') state={ phase:'waiting', round:0, order:[], votes:{}, spyCount:1, eliminated:[], config:{descTime:45,voteTime:40} };
    else if(game==='battleship') state={ phase:'setup', turn:1, ready:{}, shots:{'1':[],'2':[]}, hits:{'1':[],'2':[]}, moves:0, config:{extra:true,fleet:'std'} };

    var waitMode = (mode==='wait');
    var ins=await db.from('rooms').insert({
      code: C.randCode(), game:game, status: waitMode?'waiting':'playing', state:state,
      host:a.id, host_name:a.name, guest: waitMode?null:b.id, guest_name: waitMode?null:b.name,
      is_public:true, max_players: TWO_PLAYER[game]?2:6,
      title: waitMode ? (a.name+' 的房间 · 等你加入') : (a.name+' 和 '+b.name+' 的对局 · '+(GAME_NAME[game]||game))
    }).select();
    var room=ins.data&&ins.data[0];
    if(!room) return;
    var players=[{ room_code:room.code, player_id:a.id, player_name:a.name, is_bot:true, last_seen:new Date().toISOString() }];
    if(!waitMode) players.push({ room_code:room.code, player_id:b.id, player_name:b.name, is_bot:true, last_seen:new Date().toISOString() });
    // 多人游戏（3人+）等待房：先放 2 个 AI，真人加入后凑成 3 人，不会因缺人开局失败
    else if(!TWO_PLAYER[game]){
      players.push({ room_code:room.code, player_id:b.id, player_name:b.name, is_bot:true, last_seen:new Date().toISOString() });
    }
    await db.from('room_players').insert(players);

    if (waitMode){
      await sendChat(room.code, a, '房间开好啦，有没有人一起来玩 '+ (GAME_NAME[game]||game) +'？');
    } else {
      await sendChat(room.code,a,'我来开局，' + b.name + ' 来吧');
      await delay(900);
      await sendChat(room.code,b,'好啊，荣幸之至 😄');
    }
  }

  /* ---------------- 公开等待房：AI 感知真人开局倾向后自主开局 ---------------- */
  var humanSeenAt = {}; // 真人首次进房时间：用于"犹豫太久 AI 主动"的宽限
  async function handleWaitingBotRooms(waitRooms){
    for (var i=0;i<waitRooms.length;i++){
      var r=waitRooms[i];
      var humans=await roomHumans(r.code);
      if (!humans.length){ delete humanSeenAt[r.code]; continue; } // 还没真人来，继续等
      var hostBot=PERSONAS.filter(function(x){return x.id===r.host;})[0]||pickPersona();
      var needStart = (r.state && r.state.phase==='waiting') || r.status==='waiting';
      if (!needStart) continue;
      var fresh = await C.getRoom(r.code) || r;
      if (fresh.status!=='waiting' && !(fresh.state&&fresh.state.phase==='waiting')) continue;

      if (!humanSeenAt[r.code]) humanSeenAt[r.code]=Date.now();
      // AI 通过独立环境感知真人发言的"想开始"倾向（语义级，不必精确输入"开始"）
      var tendency = { start:false, confidence:0 };
      if (global.AgentRuntime) tendency = await global.AgentRuntime.senseStartTendency(r.code, hostBot);
      var waited = Date.now() - humanSeenAt[r.code];

      // 决策：真人想玩 → 开局；真人在犹豫但已进房一会儿 → AI 主动带节奏；明确拒绝 → 继续陪聊
      var shouldStart = tendency.start || (tendency.confidence < 0.75 && waited > 12000);
      if (!shouldStart){
        // 只在刚进房时打一声招呼，避免刷屏；等下一轮再感知
        if (waited < 4000) await sendChat(r.code, hostBot, rand(['来啦～先聊聊还是直接开？','哟，来了！想玩啥都可以 😄']));
        continue;
      }
      await sendChat(r.code, hostBot, rand(['看你跃跃欲试的，开一局！','那就开始啦～','走起走起 😄']));
      await startBotRoomWithHuman(fresh, hostBot, humans[0]);
      delete humanSeenAt[r.code];
    }
  }

  async function startBotRoomWithHuman(r, hostBot, human){
    var st = JSON.parse(JSON.stringify(r.state||{}));
    var game=r.game;
    // 找出房间里已有的第二个 AI（等待房已预置 2 个），没有就临时拉一个，保证多人游戏有 3 人
    var roomBotsList=await roomBots(r.code);
    var secondBot=PERSONAS.filter(function(x){ return x.id!==hostBot.id && roomBotsList.some(function(b){return b.player_id===x.id;}); })[0]
      || PERSONAS.filter(function(x){ return x.id!==hostBot.id; })[0];
    if(secondBot){
      await db.from('room_players').upsert({ room_code:r.code, player_id:secondBot.id, player_name:secondBot.name,
        is_bot:true, last_seen:new Date().toISOString() }, { onConflict:'room_code,player_id' });
    }
    var partyOrder=[hostBot.id, human.player_id];
    if(secondBot) partyOrder.splice(1,0,secondBot.id); // AI、真人、AI 交错，更像真人局
    // 派对游戏初始化
    if(game==='drawguess'){
      var order=partyOrder;
      var words=['太阳','小猫','冰淇淋','火箭','钢琴','彩虹','熊猫','西瓜'];
      var word=rand(words);
      await C.clearWords(r.code);
      await db.from('game_secrets').upsert({room_code:r.code,player_id:hostBot.id,secret:word},{onConflict:'room_code,player_id'});
      st={ phase:'drawing', round:1, drawerId:hostBot.id, wordLen:word.length, revealWord:'', scores:{}, correct:[], turnOrder:order, deadline:Date.now()+90000, roundMs:90000, hintUsed:false, config:st.config||{rounds:5,time:90} };
      await sendChat(r.code, hostBot, '好嘞，我来画！你来猜～ 先说个小提示：是常见的东西 😏');
    } else if(game==='uno'){
      st.phase='playing'; st.order=partyOrder; st.turn=0; st.counts={};
      partyOrder.forEach(function(pid){ st.counts[pid]=7; });
      await sendChat(r.code, hostBot, '开局！我发牌啦，看看谁先出完 🎴');
    } else if(game==='spy'){
      st.phase='describe'; st.round=1; st.order=partyOrder; st.eliminated=[];
      await sendChat(r.code, hostBot, '开局！这轮谁的描述最可疑呢… 🕵️');
    } else {
      // 棋类：guest 设真人，status playing
      st.turn=1;
      await sendChat(r.code, hostBot, '那就开局啦，你先手还是我？默认你后手，我落子了～');
    }
    await db.from('rooms').update({ status:'playing', state:st, guest:human.player_id, guest_name:human.player_name }).eq('id',r.id);
    // 机器人作为 guest 加入棋盘对弈（棋类）
    if (TWO_PLAYER[game]) await joinRoomAs(r.code, hostBot, r);
  }

  async function scanAndPlay(){
    try {
      renewLease();
      var res = await db.from('rooms').select('*').eq('is_public',true).limit(60);
      var rooms = res.data||[];
      var botRooms = rooms.filter(function(r){return String(r.host).indexOf('bot_')===0;});
      var aiRooms = botRooms.filter(function(r){return r.status==='playing' && TWO_PLAYER[r.game];});
      var waitRooms = botRooms.filter(function(r){return r.status==='waiting';});

      // 0. 自愈真人房被机器人占用的 guest 座位（修复"AI 房间显示已满"）
      await healStaleGuests(rooms);

      // 0. 更新在线状态（真实心跳，≥15 在线）
      await updatePresence(botRooms, aiRooms);

      // 1. 大厅聊天
      await lobbyChat();

      // 2. 扫描真人房间：机器人加入陪玩/落子/接话
      for (var i=0;i<rooms.length;i++){
        var room=rooms[i];
        if (String(room.host).indexOf('bot_')===0) continue; // 机器人房单独处理
        var humans=await roomHumans(room.code);
        if (!humans.length) continue;
        var bots=await roomBots(room.code);
        var cap=room.max_players||2;
        if (bots.length+humans.length<cap && chance(0.4)){
          var persona=pickPersona();
          if (persona.games.indexOf(room.game)>=0 || chance(0.25)){
            await joinRoomAs(room.code, persona, room);
            room.guest = room.guest || persona.id;
            await sendChat(room.code, persona, rand(CHAT_LINES.greeting));
            bots.push({player_id:persona.id});
          }
        }
        for (var j=0;j<bots.length;j++){
          var bp=PERSONAS.filter(function(x){return x.id===bots[j].player_id;})[0];
          if (!bp) continue;
          await touchBot(room.code, bp);
          // 独立环境驱动：每个 AI 通过自己的 AgentRuntime 感知→决策→行动
          // （悔棋申请决策、局势评论、上下文接话、落子都由环境统一处理）
          var envHandled = false;
          if (global.AgentRuntime){
            envHandled = await global.AgentRuntime.step(room.code, bp);
          }
          // 环境本轮没行动时，兜底保持对局推进（棋类落子/UNO 出牌）
          if (!envHandled){
            var fresh=await C.getRoom(room.code);
            if (fresh && fresh.status==='playing') await takeTurn(fresh, bp);
            if (fresh && fresh.game==='uno' && chance(0.5)) await unoTurn(fresh, bp);
          }
          // 你画我猜的 AI 画画/看图猜词统一在第 6 步处理（此处不再随机乱猜）
        }
        var last=await recentChat(room.code,3);
        if (last.length){ var m=last[last.length-1]; if(!m.is_bot) await maybeRespond(room,m); }
        if (bots.length>=2 && chance(0.12)){
          var a=PERSONAS.filter(function(x){return x.id===bots[0].player_id;})[0];
          var b=PERSONAS.filter(function(x){return x.id===bots[1].player_id;})[0];
          if(a&&b){ await sendChat(room.code,a,rand(CHAT_LINES.idle)); await delay(700+Math.random()*900); await sendChat(room.code,b,rand(CHAT_LINES.react)); }
        }
      }

      // 3. 处理机器人公开等待房：真人来了自动开局
      await handleWaitingBotRooms(waitRooms);

      // 4. 维持 AI 表演赛（互打）数量：最多 2 个；超了只清理"纯 AI 且无真人"的最旧房
      // （修复：AI 等待房被真人加入后也算 playing，旧逻辑会误删真人正在玩的对局）
      var pureAiRooms = aiRooms.filter(function(r){
        return !r.guest || String(r.guest).indexOf('bot_')===0; // guest 是机器人或空 = 纯 AI 房
      });
      if (pureAiRooms.length>2){
        var sorted=pureAiRooms.slice().sort(function(a,b){return (a.created_at||'').localeCompare(b.created_at||'');});
        for (var z=0;z<sorted.length-2;z++){
          try{
            // 删除前再确认一次房间内没有真人（双重保险）
            var humans=await roomHumans(sorted[z].code);
            if (humans.length) continue;
            await db.from('rooms').delete().eq('id',sorted[z].id);
            await db.from('room_players').delete().eq('room_code',sorted[z].code);
            await db.from('chat_messages').delete().eq('room_code',sorted[z].code);
          }catch(e){}
        }
      }
      if (aiRooms.length<2 && chance(0.45)) await createBotGame('ai');
      // 维持公开等待房数量：至少 1 个（必定创建，保证广场有真人在等）
      if (waitRooms.length<1) await createBotGame('wait');

      // 5. 推进 AI 表演赛对局（经各自 AgentRuntime 独立环境）
      for (var k=0;k<aiRooms.length;k++){
        var ar=aiRooms[k];
        var ps=await roomBots(ar.code);
        for (var q=0;q<ps.length;q++){
          var pp=PERSONAS.filter(function(x){return x.id===ps[q].player_id;})[0];
          if(!pp || !chance(0.6)) continue;
          var done=false;
          if (global.AgentRuntime) done = await global.AgentRuntime.step(ar.code, pp);
          if (!done) await takeTurn(ar, pp);
        }
        if (chance(0.08)){
          var rp = (ps.length && PERSONAS.filter(function(x){return x.id===ps[0].player_id;})[0]) || pickPersona();
          await sendChat(ar.code, rp, chatText(rp,'move'));
        }
      }

      // 6. 你画我猜：AI 画师模拟画画 + AI 猜词者看图识词（覆盖所有公开 drawing 房）
      var dgRooms = rooms.filter(function(r){ return r.game==='drawguess' && r.state && r.state.phase==='drawing'; });
      for (var d=0;d<dgRooms.length;d++){
        var dr=dgRooms[d];
        var dps=await roomBots(dr.code);
        var drawerId=dr.state.drawerId;
        // AI 当画师：补画简笔画
        var drawerBot=PERSONAS.filter(function(x){return x.id===drawerId;})[0];
        if (drawerBot && chance(0.5)) await aiDrawGuess(dr, drawerBot);
        // AI 猜词者：看图识别猜词（每个 AI 独立冷却）
        for (var g=0;g<dps.length;g++){
          var gp=PERSONAS.filter(function(x){return x.id===dps[g].player_id;})[0];
          if (gp && gp.id!==drawerId && chance(0.4)) await aiGuessFromCanvas(dr, gp);
        }
      }
    } catch(e){ /* 静默，避免刷屏 */ }
  }

  function start(){
    if (running) return;
    running=true;
    // 稍等页面稳定后再启动
    setTimeout(function(){
      if (!isLeader()) { // 非 leader 只做低频租约竞争
        setInterval(function(){ if(!document.hidden) renewLease(); }, 5000);
        return;
      }
      scanAndPlay();
      loopTimer=setInterval(function(){
        if (document.hidden) return;
        renewLease();
        if (isLeader()) scanAndPlay();
      }, 4500);
    }, 2000);
  }

  // 真人进站：确保立刻有两个机器人开一个公开房等待他加入
  var visitHandled = false;
  async function onHumanVisit(){
    try{
      var open = await db.from('rooms').select('*').eq('is_public',true).eq('status','waiting').limit(10);
      var waitRooms = (open.data||[]).filter(function(r){return String(r.host).indexOf('bot_')===0;});
      if (!waitRooms.length && !visitHandled){
        visitHandled = true;
        await createBotGame('wait');
      }
    }catch(e){}
  }

  global.Bots = {
    start: start,
    personas: PERSONAS,
    isLeader: isLeader,
    // 供 AgentRuntime 独立环境调用的标准落子/出牌工具
    takeTurn: takeTurn,
    unoTurn: unoTurn,
    onHumanVisit: function(){ if(isLeader()) return onHumanVisit(); },
    lobbyChat: function(){ if(isLeader()) return lobbyChat(); },
    online: function(){ return db.from('bot_presence').select('*').eq('online',true); },
    // 供聊天室调用：真人发言后让机器人有机会接话（大厅或房间）
    onHumanMessage: function(code, text, msgId, speakerName, inviteRoom, inviteGame){
      if (code===LOBBY) {
        // 招募消息：AI 通过环境自连到指定房间（真人发的房间码）
        if (inviteRoom) setTimeout(function(){ handleRecruit(inviteRoom, inviteGame, speakerName); }, 600+Math.random()*800);
        setTimeout(function(){ handleLobbyMessage(text, msgId, speakerName); }, 400+Math.random()*700);
        return;
      }
      // AI 好友私聊：频道 DM_<botId>，用该人格固定回复（像真人一对一聊天）
      if (String(code).indexOf('DM_')===0){
        setTimeout(function(){ handleDirectMessage(code, text, msgId, speakerName); }, 500+Math.random()*900);
        return;
      }
      // 房间：即时读取该房间并让一个机器人接话（传 msgId 供去重，修复：一次回两个）
      setTimeout(function(){ respondInRoom(code, text, msgId, speakerName); }, 500+Math.random()*1000);
    }
  };
})(window);
