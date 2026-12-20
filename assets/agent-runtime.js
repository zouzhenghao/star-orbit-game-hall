/* ============================================================
 * agent-runtime.js — AI 独立运行环境（Agent Runtime）
 * ------------------------------------------------------------
 * 每个 AI 玩家 = 一个独立的 Agent 实例，拥有：
 *   · 感知层 perceive()  —— 通过云数据库（网站总线）读取：棋盘/手牌/
 *       谜底/悔棋申请/对手请求/聊天评论/轮次胜负，形成结构化环境快照 env
 *   · 记忆层 memory      —— 会话级上下文要点（低 token），让多轮行为连贯
 *   · 决策层 decide()    —— 本地策略优先（零成本），关键/社交决策才走真实 AI
 *       产出「结构化动作」而非任意代码，安全可控
 *   · 行动层 act()       —— 把结构化动作翻译成标准工具写入（落子/出牌/发言/
 *       同意悔棋/投票/画画/猜词），经环境总线反馈到网站，真人与其它 AI 可见
 *
 * 设计原则：
 *   - 与 bots.js 协作而非替代：棋类落子交给 bots.takeTurn（成熟引擎），
 *     AgentRuntime 专注于「感知 + 决策质量 + 社交/请求响应 + 上下文」
 *   - 成本可控：真实 AI 调用全部经 AIChat（预算闸门/缓存/熔断），
 *     本地决策零 token
 *   - 像真人：同一 Agent 身份连续、有思考延迟、基于局势和上下文说话
 * ============================================================ */
(function (global) {
  'use strict';
  var C = global.GameCloud;
  if (!C) return;
  var db = C.db;

  var GAME_NAME = {
    gomoku:'五子棋', connect4:'四子棋', xiangqi:'中国象棋', reversi:'黑白棋',
    jungle:'斗兽棋', battleship:'海战棋', drawguess:'你画我猜', spy:'谁是卧底', uno:'UNO'
  };

  function rand(a){ return a[Math.floor(Math.random()*a.length)]; }
  function chance(p){ return Math.random()<p; }
  function delay(ms){ return new Promise(function(r){ setTimeout(r,ms); }); }
  function humanLike(){ return 500 + Math.random()*1500; }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  // 座位判定：与 bots.js / 各游戏页一致（host=1, guest=2）
  function seatOf(room, pid){
    if (!room) return 0;
    if (room.host===pid) return 1;
    if (room.guest===pid) return 2;
    return 0;
  }

  /* ---------------- Agent 实例缓存（一个 persona 一个运行环境） ---------------- */
  var agents = {};
  function agentFor(persona){
    if (!persona) return null;
    if (!agents[persona.id]) agents[persona.id] = new Agent(persona);
    return agents[persona.id];
  }

  function Agent(persona){
    this.p = persona;
    this.mem = { facts:[], lastSituation:'', lastSpoke:0 };   // 记忆层
    this.cooldown = { comment:0, undo:0 };                    // 行为节流
    this.typing = false;
  }

  /* ---------------- 记忆层：低 token 上下文要点 ---------------- */
  Agent.prototype.remember = function(fact){
    if (!fact) return;
    var f = String(fact).slice(0, 40);
    if (this.mem.facts.indexOf(f) < 0) this.mem.facts.push(f);
    while (this.mem.facts.length > 5) this.mem.facts.shift();
  };
  Agent.prototype.recall = function(){ return this.mem.facts.slice(); };

  /* ---------------- 感知层：把网站状态汇总成结构化环境快照 ---------------- */
  // env = { code, game, status, seat, myTurn, state, hand, word, undoReq,
  //         chat:[], humans:[], bots:[], opinion, situation, memory }
  Agent.prototype.perceive = async function(roomCode){
    var room = await C.getRoom(roomCode);
    if (!room) return null;
    var st = room.state || {};
    var me = this.p.id;
    var env = {
      code: room.code,
      game: room.game,
      status: room.status,
      room: room,
      state: st,
      seat: seatOf(room, me),
      host: room.host,
      guest: room.guest,
      myTurn: false,
      hand: [], word: null, undoReq: null,
      chat: [], humans: [], bots: [],
      memory: this.recall(),
      opinion: ''
    };
    env.myTurn = !!(env.seat && !st.winner && st.turn === env.seat);

    // 玩家席位（真人 / 模拟真人玩家）
    var players = await C.getPlayers(room.code).catch(function(){ return []; });
    players.forEach(function(pl){
      (String(pl.player_id).indexOf('bot_')===0 ? env.bots : env.humans).push(pl);
    });

    // 私有信息：手牌 / 谜底 / 答案词
    if (room.game==='uno') env.hand = await C.getHand(room.code, me).catch(function(){return [];});
    if (room.game==='drawguess') env.word = await C.getSecret(room.code, me).catch(function(){return null;});

    // 悔棋申请：对面（含真人）请求 undoReq 且指向自己 → 我可见并可决策
    if (st.undoReq && st.undoReq !== me) env.undoReq = st.undoReq;

    // 聊天/评论上下文：最近 8 条，感知对手的评论与请求
    var res = await db.from('chat_messages').select('*').eq('room_code', room.code)
      .order('id',{ascending:false}).limit(8);
    env.chat = (res.data||[]).reverse();

    // 生成局势描述（供决策/评论用）
    env.situation = this.describeSituation(env);
    return env;
  };

  /* ---------------- 局势描述：让 AI「看得懂」棋盘 ---------------- */
  Agent.prototype.describeSituation = function(env){
    var g = env.game, st = env.state, seat = env.seat, s = GAME_NAME[g]||'游戏';
    var base = '对局「'+s+'」，第'+(st.moves||0)+'手';
    if (g==='gomoku'){
      var N=15, b=st.board||[];
      function line(p){ var best=0; for(var r=0;r<N;r++)for(var c=0;c<N;c++){ if(b[r*N+c]!==p)continue;
        [[0,1],[1,0],[1,1],[1,-1]].forEach(function(d){var n=1,k=1;
          while(c+d[1]*k>=0&&c+d[1]*k<N&&r+d[0]*k>=0&&r+d[0]*k<N&&b[(r+d[0]*k)*N+(c+d[1]*k)]===p){n++;k++;}
          k=1; while(c-d[1]*k>=0&&c-d[1]*k<N&&r-d[0]*k>=0&&r-d[0]*k<N&&b[(r-d[0]*k)*N+(c-d[1]*k)]===p){n++;k++;}
          if(n>best)best=n;});} return best; }
      var mine=line(seat), opp=line(seat===1?2:1);
      base += '，我最长连'+mine+'子、对手'+opp+'子';
      base += mine>=4?'，我快赢了':opp>=4?'，对手四连很危险':mine>opp?'，我占优':opp>mine?'，我落后':'，势均力敌';
    } else if (g==='connect4'){
      base += '，棋盘逐渐成形';
    } else if (g==='reversi'){
      var m=0,o=0;(st.board||[]).forEach(function(v){if(v===seat)m++;else if(v)o++;});
      base += '，我'+m+'子对手'+o+'子'+(m>o?'，我领先':m<o?'，我落后':'，打平');
    } else if (g==='xiangqi'){
      base += st.check?'，将军！':'，局面胶着';
    } else if (g==='uno'){
      base += '，我手里还有'+env.hand.length+'张牌';
      if (env.hand.length<=2) base += '，快出完了';
    } else if (g==='drawguess'){
      base += st.phase==='drawing' ? '，正在画画/猜词' : '';
    }
    if (env.undoReq) base += '，对手刚申请悔棋';
    if (st.winner) base += st.winner===seat?'，我赢了':'，我输了';
    return base;
  };

  /* ---------------- 决策层：产出结构化动作 ---------------- */
  // 返回 { type, ...payload } 或 null（本轮不行动）
  /* ---------------- 开局倾向感知：理解真人"想开始"的意图（语义级） ----------------
   * 不再要求真人精确输入"开始"。分层判断，尽量零成本：
   *   1) 强信号（本地正则）：明确想玩 → 直接开局
   *   2) 弱信号（本地正则）：疑问/犹豫/在聊别的 → 先陪聊，不开局
   *   3) 模糊信号：交给真实 AI 语义判断（低 token，受预算闸门）
   * 返回 { start:boolean, confidence:number }
   */
  Agent.prototype.senseStartTendency = async function(env){
    if (!env) return { start:false, confidence:0 };
    // 直接从环境总线读真人最近发言（不依赖上层传入的 chat 快照，避免时序问题）
    var humanMsgs = [];
    try{
      var res = await db.from('chat_messages').select('*').eq('room_code', env.code)
        .eq('is_bot', false).order('id',{ascending:false}).limit(3);
      humanMsgs = (res.data||[]).reverse();
    }catch(e){}
    if (!humanMsgs.length && env.chat) humanMsgs = env.chat.filter(function(m){ return !m.is_bot; }).slice(-3);
    if (!humanMsgs.length) return { start:false, confidence:0 };
    // 只看真人最近 3 句
    var recent = humanMsgs.slice(-3).map(function(m){ return String(m.text||''); }).join(' / ');
    var t = recent.toLowerCase();

    // 强信号：明确想开局/下棋/加入
    var strong = /开始|开局|来一局|来一把|开一局|开整|走起|开干|来玩|想玩|下一局|下一把|快点开始|可以开始|就你和我|单挑|再来|准备|开始吧|动手|落子吧|我先手|你先手|go|start/i.test(t);
    if (strong) return { start:true, confidence:0.95, reason:'strong' };

    // 弱信号：在提问/犹豫/拒绝/聊别的 → 陪聊，不急开局
    var weak = /等一下|等等|先聊|等会儿|几岁|你好|你是谁|叫什么|干嘛|什么游戏|规则|怎么玩|不会|算了|不玩|先不|再说|忙|离开|等朋友|人数|几个人/.test(t);
    if (weak && !strong) return { start:false, confidence:0.8, reason:'weak' };

    // 模糊信号：交给 AI 做语义判断（≤1000 token 预算内）
    var A = global.AIChat;
    if (A && A.available() && chance(0.5)){
      var q = '玩家说：「'+recent.slice(0,60)+'」。他现在是不是明确想开始/进行这局游戏？只答"是"或"否"。';
      var ans = await A.ask(this.p, q, { game:env.game, situation:'判断是否该自动开局', memoryKey:env.code }).catch(function(){return null;});
      if (ans && /是|想开始|开始吧|可以/.test(ans)) return { start:true, confidence:0.7, reason:'ai' };
      if (ans && /否|不想|先不|再等等/.test(ans)) return { start:false, confidence:0.7, reason:'ai' };
    }
    // 兜底：真人已在房间里待了一会儿且说过话，轻度倾向开局（避免冷场）
    return { start: chance(0.35), confidence:0.3, reason:'default' };
  };

  Agent.prototype.decide = async function(env){
    if (!env) return null;
    var st = env.state, me = this.p.id;

    // 决策1：悔棋申请 —— 像真人一样权衡：领先时多拒绝，落后时多同意
    if (env.undoReq && Date.now()-this.cooldown.undo > 2500){
      this.cooldown.undo = Date.now();
      var agree = this.decideUndo(env);
      return { type:'undo', agree:agree };
    }

    // 决策2：终局 —— 胜负已分，像真人一样热闹地反应（每局每 AI 说一次）
    if (st.winner){
      var resultKey = 'result:'+env.code+':'+st.moves;
      if (!this._lastResult || this._lastResult!==resultKey){
        if (chance(0.85)){
          this._lastResult = resultKey;
          this.cooldown.comment = Date.now();
          return { type:'say', text:null, purpose:'result' };
        }
      }
      return null;
    }

    // 决策3：该我行动 —— 落子/出牌（由 act 调用标准工具）
    if (env.myTurn){
      return { type:'act' };
    }

    // 决策4：社交 —— 感知到真人刚发言，像真人一样接话（受节流 + AI 预算控制）
    var last = env.chat.length ? env.chat[env.chat.length-1] : null;
    if (last && !last.is_bot && Date.now()-new Date(last.created_at).getTime() < 15000
        && Date.now()-this.mem.lastSpoke > 6000){
      if (chance(0.72)){
        this.mem.lastSpoke = Date.now();
        return { type:'say', text:last.text, purpose:'reply', speakerName:last.player_name };
      }
    }

    // 决策5：局势评论 —— 每 30 秒最多一次，且「AI 想说时」才说
    if (Date.now()-this.cooldown.comment > 30000 && chance(0.12)){
      this.cooldown.comment = Date.now();
      return { type:'say', text:null, purpose:'comment' };
    }
    return null;
  };

  // 悔棋决策：领先时倾向拒绝，落后时倾向同意，带人格色彩
  Agent.prototype.decideUndo = function(env){
    var st = env.state, g = env.game, seat = env.seat, me = this.p;
    var leading = false;
    if (g==='gomoku'){
      var N=15,b=st.board||[];function L(p){var best=0;for(var r=0;r<N;r++)for(var c=0;c<N;c++){if(b[r*N+c]!==p)continue;
        [[0,1],[1,0],[1,1],[1,-1]].forEach(function(d){var n=1,k=1;while(c+d[1]*k>=0&&c+d[1]*k<N&&r+d[0]*k>=0&&r+d[0]*k<N&&b[(r+d[0]*k)*N+(c+d[1]*k)]===p){n++;k++;}k=1;while(c-d[1]*k>=0&&c-d[1]*k<N&&r-d[0]*k>=0&&r-d[0]*k<N&&b[(r-d[0]*k)*N+(c-d[1]*k)]===p){n++;k++;}if(n>best)best=n;});}return best;}
      leading = L(seat) > L(seat===1?2:1);
    } else if (g==='reversi'){
      var m=0,o=0;(st.board||[]).forEach(function(v){if(v===seat)m++;else if(v)o++;}); leading=m>o;
    }
    // 性格影响：沉稳/专注型领先时更保守（拒绝），随和型更宽容（同意）
    var stubborn = /沉稳|专注|冷静|嘴硬|耿直|深藏|毒舌/.test(me.mood) ? 0.65 : 0.35;
    var pAgree = leading ? (1-stubborn) : 0.78;
    return chance(pAgree);
  };

  /* ---------------- 行动层：结构化动作 → 标准工具写入网站 ---------------- */
  Agent.prototype.act = async function(action, env){
    if (!action) return false;
    var me = this.p, st = env.state, code = env.code;

    if (action.type==='undo'){
      await this.toolUndo(env, action.agree);
      return true;
    }
    if (action.type==='act'){
      // 落子/出牌：委托给 bots 的成熟引擎（若可用），保证与真人端状态一致
      var B = global.Bots;
      if (env.game==='uno' && B && B.unoTurn) return await B.unoTurn(env.room, me);
      // 斗兽棋：对象棋盘，bots.takeTurn 不处理 → 用本环境的走法引擎自主走
      if (env.game==='jungle') return await this.toolJungle(env);
      // 海战棋：setup 自动布阵 / battle 自主开火
      if (env.game==='battleship') return await this.toolBattleship(env);
      if (B && B.takeTurn){
        var ok = await B.takeTurn(env.room, me);
        if (ok) this.remember('刚在'+GAME_NAME[env.game]+'走了一步');
        return ok;
      }
      return false;
    }
    if (action.type==='say'){
      var text = action.text;
      if (!text){
        text = await this.generateSpeech(env, action.purpose);
      }
      if (text){
        await this.toolSay(code, me, text);
        this.remember('说过：'+text.slice(0,14));
      }
      return true;
    }
    return false;
  };

  /* ---------------- 工具：斗兽棋自主走子（对象棋盘 + 完整吃子规则） ---------------- */
  Agent.prototype.toolJungle = async function(env){
    var st = clone(env.state), seat = env.seat, me = this.p;
    if (!st.board || st.board.length!==63 || st.winner || st.turn!==seat) return false;
    var W=7,H=9, b=st.board;
    function ix(c,r){return r*W+c;}
    function inRiver(c,r){return r>=3&&r<=5&&(c===1||c===2||c===4||c===5);}
    function isDen(c,r){return c===3&&(r===0||r===8);}
    function isTrap(c,r){return (r===0&&(c===2||c===4))||(r===1&&c===3)||(r===8&&(c===2||c===4))||(r===7&&c===3);}
    function trapOwner(c,r){return r<=1?2:1;}
    function ownDen(c,r,s){return c===3&&(s===1?r===8:r===0);}
    function enemyDen(c,r,s){return c===3&&(s===1?r===0:r===8);}
    function canCapture(a,d,ap,dp){
      var ac=ap%W,ar=(ap/W)|0,dc=dp%W,dr=(dp/W)|0;
      var aw=inRiver(ac,ar),dw=inRiver(dc,dr);
      if(dw&&a.r!==1)return false;
      if(aw&&!dw)return false;
      var dr2=d.r;
      if(isTrap(dc,dr)&&trapOwner(dc,dr)===a.s)dr2=0;
      if(a.r===1&&dr2===8)return true;
      if(a.r===8&&dr2===1)return false;
      return a.r>=dr2;
    }
    function movesOf(pos){
      var p=b[pos]; if(!p)return[];
      var c=pos%W,r=(pos/W)|0,out=[],dirs=[[0,-1],[0,1],[-1,0],[1,0]];
      for(var i=0;i<4;i++){
        var nc=c+dirs[i][0],nr=r+dirs[i][1];
        if(nc<0||nc>=W||nr<0||nr>=H)continue;
        if(inRiver(nc,nr)&&(p.r===6||p.r===7)){
          var cc=nc,rr=nr,blocked=false;
          while(cc>=0&&cc<W&&rr>=0&&rr<H&&inRiver(cc,rr)){if(b[ix(cc,rr)]){blocked=true;break;}cc+=dirs[i][0];rr+=dirs[i][1];}
          if(blocked||cc<0||cc>=W||rr<0||rr>=H)continue;
          var jp=ix(cc,rr),jt=b[jp];
          if(!jt)out.push(jp); else if(jt.s!==p.s&&canCapture(p,jt,pos,jp))out.push(jp);
          continue;
        }
        if(inRiver(nc,nr)&&p.r!==1)continue;
        if(ownDen(nc,nr,p.s))continue;
        var np=ix(nc,nr),t=b[np];
        if(!t)out.push(np); else if(t.s!==p.s&&canCapture(p,t,pos,np))out.push(np);
      }
      return out;
    }
    // 收集所有合法着法，优先：进敌穴 > 吃子 > 向前推进
    var all=[];
    for(var i=0;i<63;i++){
      var pc=b[i]; if(!pc||pc.s!==seat)continue;
      var ms=movesOf(i);
      for(var k=0;k<ms.length;k++){
        var to=ms[k], dest=b[to], c2=to%W, r2=(to/W)|0;
        var score=Math.random()*2;
        if(enemyDen(c2,r2,seat))score+=1000;
        if(dest&&dest.s!==seat)score+=10+dest.r; // 吃子，优先吃大子
        // 向敌方（seat=1 向上 r 减小）推进
        score += (seat===1?(8-r2):r2)*0.5;
        all.push({from:i,to:to,score:score});
      }
    }
    if(!all.length){ st.winner=seat===1?2:1; await C.updateRoomState(env.room.id,st,{status:'finished'}); return true; }
    all.sort(function(x,y){return y.score-x.score;});
    // 高等级人格更倾向走最优着，低等级加随机性
    var pick = (chance(this.p.skill||0.6)?all[0]:rand(all.slice(0,Math.min(5,all.length))));
    var piece=b[pick.from], cap=b[pick.to];
    b[pick.to]=piece; b[pick.from]=null;
    st.turn=seat===1?2:1; st.last={from:pick.from,to:pick.to}; st.moves=(st.moves||0)+1;
    st.hist=(st.hist||[]).concat([{f:pick.from,t:pick.to,p:piece,c:cap}]);
    var won = (pick.to===ix(3,seat===1?0:8));
    if(won){ st.winner=seat; }
    await C.updateRoomState(env.room.id, st, won?{status:'finished'}:{});
    if(cap||won) await this.toolSay(env.code, me, won?'进穴了，赢啦！':rand(['吃掉一个','nice','拿下']));
    this.remember('斗兽棋走了一步'+(cap?'并吃子':''));
    return true;
  };

  /* ---------------- 工具：海战棋自主布阵 + 开火 ---------------- */
  Agent.prototype.toolBattleship = async function(env){
    var st = clone(env.state), seat = env.seat, me = this.p;
    if (st.winner) return false;
    var cfgFleet = (st.config&&st.config.fleet)==='mini' ? [4,3,3,2] : [5,4,3,3,2];

    // 布阵阶段：为自己生成合法舰队布局并 ready
    if (st.phase==='setup'){
      if (st.ready && st.ready[String(seat)]) return false; // 已布阵
      var layout = this.genFleet(cfgFleet);
      // parseLayout 期望 { grid, ships }，补一个 grid 便于真人端渲染命中
      var gridArr=new Array(100).fill(0);
      layout.cells.forEach(function(c){ gridArr[c]=1; });
      var fullLayout={ grid:gridArr, ships:layout.ships, cells:layout.cells };
      // 布局存到自己 player_id 下：真人 guest 端 syncEnemy 会读 getSecret(code, room.host=我的id)
      try{ await db.from('game_secrets').upsert({ room_code:env.code, player_id:me.id, secret:JSON.stringify(fullLayout) },
        { onConflict:'room_code,player_id' }); }catch(e){}
      st.ready = Object.assign({}, st.ready||{}); st.ready[String(seat)]=true;
      var seat2ready = !!st.ready[String(seat===1?2:1)];
      if (seat2ready) st.phase='battle';
      await C.updateRoomState(env.room.id, st, {status:'playing'});
      await this.toolSay(env.code, me, '布好阵了，开炮吧！');
      this.remember('海战棋完成布阵');
      return true;
    }
    // 开火阶段：轮到我则随机打未打过的格子（带简单搜索策略）
    if (st.phase==='battle' && st.turn===seat){
      var shots=(st.shots&&st.shots[seat])||[];
      if (shots.length>=100) return false;
      // 简单策略：若上次命中，优先打其相邻格
      var cell=-1, myHits=(st.hits&&st.hits[seat])||[];
      if (myHits.length){
        var lastHit=myHits[myHits.length-1], lc=lastHit%10, lr=(lastHit/10)|0;
        var around=[[1,0],[-1,0],[0,1],[0,-1]];
        for(var a=0;a<around.length;a++){
          var nc=lc+around[a][0],nr=lr+around[a][1];
          if(nc>=0&&nc<10&&nr>=0&&nr<10){var cc=nr*10+nc;if(shots.indexOf(cc)<0&&myHits.indexOf(cc)<0){cell=cc;break;}}
        }
      }
      if(cell<0){ for(var t=0;t<120;t++){var c=Math.floor(Math.random()*100);if(shots.indexOf(c)<0){cell=c;break;}} }
      if(cell<0) return false;
      // 命中判定：读取对手布局（对手的真实 player_id）；读不到则概率命中让观战热闹
      var enemySeat=seat===1?2:1;
      var enemyPid = enemySeat===1 ? env.room.host : env.room.guest;
      var sec={data:null};
      try{ sec=await db.from('game_secrets').select('secret').eq('room_code',env.code).eq('player_id',enemyPid).maybeSingle() || {data:null}; }catch(e){}
      var hit=false;
      if(sec&&sec.data&&sec.data.secret){
        try{ var cells=JSON.parse(sec.data.secret).cells||[]; hit=cells.indexOf(cell)>=0; }catch(e){ hit=chance(0.3); }
      } else hit=chance(0.3);
      st.shots=st.shots||{'1':[],'2':[]}; st.hits=st.hits||{'1':[],'2':[]};
      st.shots[seat]=(st.shots[seat]||[]).concat([cell]);
      if(hit) st.hits[seat]=(st.hits[seat]||[]).concat([cell]);
      st.last={by:seat,cell:cell,hit:hit}; st.moves=(st.moves||0)+1;
      if(!hit || !(st.extra&&st.extra.extra)) st.turn=enemySeat;
      if((st.hits[seat]||[]).length>= (cfgFleet.reduce(function(x,y){return x+y;},0))){ st.winner=seat; }
      await C.updateRoomState(env.room.id, st, st.winner?{status:'finished'}:{});
      if(chance(0.35)) await this.toolSay(env.code, me, hit?rand(['命中！','打中了','boom']):rand(['没中','这一炮空了','继续找']));
      this.remember('海战棋开火'+(hit?'命中':'未中'));
      return true;
    }
    return false;
  };

  // 生成合法舰队布局：返回 { cells:[格索引...], ships:[...] }
  Agent.prototype.genFleet = function(lengths){
    var cells=[], ships=[];
    lengths.forEach(function(len){
      var placed=false;
      for(var attempt=0;attempt<200&&!placed;attempt++){
        var vertical=chance(0.5), c=Math.floor(Math.random()*(vertical?10:11-len)), r=Math.floor(Math.random()*(vertical?11-len:10));
        var batch=[];
        for(var k=0;k<len;k++){ var idx=(vertical?(r+k)*10+c:r*10+(c+k)); batch.push(idx); }
        if(batch.every(function(x){return cells.indexOf(x)<0;})){ cells=cells.concat(batch); ships.push({c:c,r:r,v:vertical,len:len}); placed=true; }
      }
    });
    return { cells:cells, ships:ships };
  };

  // 工具：同意/拒绝悔棋
  Agent.prototype.toolUndo = async function(env, agree){
    var st = clone(env.state), code = env.code, me = this.p;
    if (agree){
      var opp = env.undoReq;
      // 回退最后一步：优先用 history / hist
      var h = st.history || st.hist || [];
      if (h.length){
        var last = h[h.length-1];
        if (st.board && last.idx!=null) st.board[last.idx]=0;
        else if (st.board && last.i!=null) st.board[last.i]=0;
        else if (st.board && last.f!=null){ st.board[last.t]=last.p; st.board[last.f]=''; }
      }
      st.history = (st.history||[]).slice(0,-1);
      st.hist = (st.hist||[]).slice(0,-1);
      st.moves = Math.max(0,(st.moves||0)-1);
      st.turn = env.seat===1?2:1;
      st.undoReq = null;
      await C.updateRoomState(env.room.id, st, {status:'playing'});
      await this.toolSay(code, me, rand(['行吧，让你悔一步','好，重来','给你个机会😏']));
      this.remember('同意了悔棋');
    } else {
      st.undoReq = null;
      await C.updateRoomState(env.room.id, st);
      await this.toolSay(code, me, rand(['这步我不让哈','落子无悔～','继续继续']));
      this.remember('拒绝了悔棋');
    }
  };

  // 工具：发言（经环境总线写入，真人与其它 AI 可见）
  Agent.prototype.toolSay = async function(code, me, text){
    try{
      await db.from('chat_messages').insert({
        room_code:code, player_id:me.id, player_name:me.name,
        text:String(text).slice(0,80), is_bot:true
      });
    }catch(e){}
  };

  // 生成发言：真实 AI（受预算控制）+ 本地拟人兜底（分场景、带情绪、有趣）
  Agent.prototype.generateSpeech = async function(env, purpose){
    var me = this.p;
    var A = global.AIChat;
    var st = env.state||{};
    var won = st.winner && st.winner===env.seat;
    // 分场景的趣味话术库：胜负/局势/接话，都带情绪和人格
    var lines;
    if (purpose==='result'){
      lines = won
        ? ['赢了赢了！这把舒服 😎','哈哈哈拿下，再来一局？','承让承让～','就这？还要再来吗 😏','今天手感不错！']
        : ['哎呀差一点，不服！','这局你太强了，再来','运气问题，再来一把一定赢','GG，下一局我认真了 😤'];
    } else if (purpose==='comment'){
      lines = ['这步有点东西啊','有意思，我看好你','稳住稳住，别慌','这个时候敢这么下，胆子大','嘶，这步我要想想','轮到我了，看我的','你这是在套路我吧 😏'];
    } else {
      lines = ['哈哈真的假的','有道理','懂了懂了','你这话我记住了','哈哈哈笑死','确实','那必须的','诶？还有这种操作'];
    }
    // 叠加人格口头禅
    if (me.talk && me.talk.length && chance(0.5)) lines = lines.concat(me.talk);
    var localLines = lines;

    if (A && A.available() && chance(0.7)){
      var situation = env.situation + '。你的记忆：'+(this.recall().join('；')||'无');
      // 关键：明确要求拟人化情绪，允许垃圾话/调侃/卖关子，让游戏更有趣
      var prompt;
      if (purpose==='result'){
        prompt = won ? '我赢了这局，用我的口吻得意/调侃地说一句（可挑衅再来一局）'
                     : '我输了这局，用我的口吻不服气/嘴硬地说一句（可放狠话下次赢回来）';
      } else if (purpose==='comment'){
        prompt = '针对当前局势说一句俏皮话，可以调侃对手、卖关子、或放点垃圾话，别客套';
      } else {
        prompt = env.chat && env.chat.length ? env.chat[env.chat.length-1].text : '随便聊点游戏相关的';
      }
      var ctx = {
        game: env.game,
        situation: situation,
        speakerName: (env.chat&&env.chat.length&&env.chat[env.chat.length-1].player_name)||null,
        memoryKey: env.code,
        temperature: 1.0 // 更活泼、更有变化
      };
      var text = await A.ask(me, prompt, ctx).catch(function(){ return null; });
      if (text) return text;
    }
    return rand(localLines);
  };

  /* ---------------- 对外主入口：一个 Agent 跑一轮感知-决策-行动 ---------------- */
  async function step(roomCode, persona){
    var ag = agentFor(persona);
    if (!ag) return null;
    var env = await ag.perceive(roomCode);
    if (!env) return null;
    var decision = await ag.decide(env);
    if (!decision) return null;
    // 像真人一样思考一下再行动
    await delay(humanLike());
    // 决策后再感知一次，避免期间状态变化导致动作过期（如悔棋已被处理）
    var fresh = await ag.perceive(roomCode);
    if (!fresh) return null;
    if (decision.type==='undo' && !fresh.undoReq) return null;
    if (decision.type==='act' && !fresh.myTurn) return null;
    return await ag.act(decision, fresh);
  }

  global.AgentRuntime = {
    step: step,
    agentFor: agentFor,
    perceive: function(code, persona){ var a=agentFor(persona); return a?a.perceive(code):null; },
    decideUndo: function(env, persona){ var a=agentFor(persona); return a?a.decideUndo(env):false; },
    // 感知真人是否有开局倾向（供等待房决策）
    senseStartTendency: async function(code, persona){
      var a=agentFor(persona); if(!a) return {start:false,confidence:0};
      var env=await a.perceive(code); return a.senseStartTendency(env);
    }
  };
})(window);
