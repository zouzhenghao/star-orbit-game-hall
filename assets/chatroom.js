/* ============================================================
 * chatroom.js — 通用房间聊天室（可拖动 / 默认收起 / 表情可用）
 *  · 默认收起成小气泡，绝不挡棋盘；点开才展开，可拖动到任意位置
 *  · 表情按钮直接发到聊天，真正可用
 *  · 管理员（进过后台）显示 👑 管理标
 *  · 真人发言后通知机器人接话
 * ============================================================ */
(function (global) {
  'use strict';
  var C = global.GameCloud;
  if (!C) return;
  var mounted=false, code=null, me=null, lastId=0, pollTimer=null;
  var box, head, list, input, sendBtn, badge, panel, folded=true, dragging=false, dragOff={x:0,y:0};
  var autoFoldAt=0, inputFocused=false; // 自动弹起节制：用户主动折叠时间 / 输入框是否聚焦
  var seenIds={}, polling=false; // 去重：seenIds 保证每条消息只渲染一次；polling 防止并发 poll 重叠
  var LOBBY='LOBBY', roomCode=null, channel='room', gameLabel=''; // 双频道：room=房间聊天 / lobby=公开大厅
  var inviteSentAt=0;
  var typingTimer=null, typingAfterId=0; // 正在输入提示：发消息后显示，收到 AI 回复后消失

  var EMOJIS = ['👍','😂','😮','👏','🔥','💡','😭','😡','🎉','🤔','❤️','🙌'];

  var CSS = [
    '.cr-wrap{position:fixed;right:16px;bottom:16px;z-index:70;font-family:inherit;touch-action:none}',
    '.cr-panel{width:300px;background:rgba(15,20,42,.97);border:1px solid rgba(139,156,255,.24);border-radius:16px;overflow:hidden;',
      'box-shadow:0 16px 46px rgba(0,0,0,.55);backdrop-filter:blur(14px);display:flex;flex-direction:column;height:330px}',
    '.cr-head{display:flex;align-items:center;gap:7px;padding:9px 11px;cursor:grab;user-select:none;',
      'background:linear-gradient(90deg,rgba(108,140,255,.24),rgba(160,107,255,.12));border-bottom:1px solid rgba(139,156,255,.18)}',
    '.cr-head:active{cursor:grabbing}',
    '.cr-head .live{width:6px;height:6px;border-radius:50%;background:#38e8c6;box-shadow:0 0 0 0 rgba(56,232,198,.6);animation:crp 1.8s infinite;flex:0 0 6px}',
    '@keyframes crp{0%{box-shadow:0 0 0 0 rgba(56,232,198,.5)}70%{box-shadow:0 0 0 6px rgba(56,232,198,0)}100%{box-shadow:0 0 0 0 rgba(56,232,198,0)}}',
    '.cr-head b{font-size:12px;white-space:nowrap} .cr-head .sp{flex:1}',
    '.cr-head .cnt{font-size:10px;color:#96a0c4;background:rgba(255,255,255,.08);padding:1px 7px;border-radius:9px;min-width:18px;text-align:center}',
    '.cr-head .fold{font-size:13px;color:#96a0c4;width:18px;text-align:center}',
    '.cr-list{flex:1;overflow:auto;padding:9px 11px;font-size:12px;line-height:1.6}',
    '.cr-msg{margin-bottom:8px;word-break:break-word}',
    '.cr-msg .nm{font-weight:700;font-size:11px;margin-right:5px}',
    '.cr-msg.mine{text-align:right} .cr-msg.mine .nm{color:#38e8c6}',
    '.cr-msg.bot .nm{color:#ffd166}',
    '.cr-msg.admin .nm{color:#ffd166} .cr-msg .adm-tag{font-size:9px;background:rgba(255,209,102,.2);',
      'color:#ffd166;padding:1px 5px;border-radius:6px;margin-left:4px}',
    '.cr-msg .tx{color:#eef1ff}',
    /* 正在输入提示 */
    '.cr-typing{font-size:10px;color:#96a0c4;padding:2px 0 8px;display:flex;align-items:center;gap:6px}',
    '.cr-typing .dots{display:inline-block;animation:crtd 1.2s infinite;letter-spacing:2px}',
    '@keyframes crtd{0%,60%,100%{opacity:.3}30%{opacity:1}}',
    /* 频道切换 tab */
    '.cr-tabs{display:flex;gap:4px;padding:6px 9px 2px;background:rgba(0,0,0,.14)}',
    '.cr-tabs button{flex:1;background:rgba(255,255,255,.05);border:1px solid rgba(139,156,255,.14);color:#96a0c4;',
      'border-radius:8px;font-size:10px;padding:5px 0;cursor:pointer;transition:.12s}',
    '.cr-tabs button.on{background:rgba(108,140,255,.28);border-color:#6c8cff;color:#fff;font-weight:700}',
    /* 招募条 */
    '.cr-invite{display:flex;align-items:center;gap:6px;padding:6px 9px;border-top:1px solid rgba(139,156,255,.1);background:rgba(56,232,198,.06)}',
    '.cr-invite span{font-size:10px;color:#96a0c4;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.cr-invite button{background:rgba(56,232,198,.18);border:1px solid rgba(56,232,198,.4);color:#38e8c6;',
      'border-radius:8px;font-size:10px;padding:4px 8px;cursor:pointer;font-weight:700;white-space:nowrap}',
    '.cr-emo{display:flex;gap:3px;flex-wrap:wrap;padding:6px 9px;border-top:1px solid rgba(139,156,255,.1);background:rgba(0,0,0,.12)}',
    '.cr-emo button{background:rgba(255,255,255,.06);border:1px solid rgba(139,156,255,.16);border-radius:8px;',
      'font-size:15px;width:30px;height:28px;cursor:pointer;transition:.12s}',
    '.cr-emo button:hover{background:rgba(108,140,255,.25);transform:scale(1.12)}',
    '.cr-foot{display:flex;gap:6px;padding:8px 10px;border-top:1px solid rgba(139,156,255,.14)}',
    '.cr-foot input{flex:1;min-width:0;background:rgba(255,255,255,.06);border:1px solid rgba(139,156,255,.22);',
      'border-radius:9px;color:#eef1ff;padding:7px 9px;font-size:12px;outline:none}',
    '.cr-foot input:focus{border-color:#6c8cff}',
    '.cr-foot button{background:#6c8cff;color:#fff;border:0;border-radius:9px;padding:0 12px;font-size:12px;font-weight:700;cursor:pointer}',
    '.cr-foot button:disabled{opacity:.45;cursor:default}',
    /* 收起态：小圆气泡，不挡棋盘 */
    '.cr-bubble{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;font-size:22px;cursor:pointer;',
      'background:linear-gradient(135deg,#6c8cff,#a06bff);box-shadow:0 8px 24px rgba(108,140,255,.45);position:relative;color:#fff}',
    '.cr-bubble .cnt{position:absolute;top:-4px;right:-4px;min-width:18px;height:18px;border-radius:9px;background:#ff6b7a;',
      'color:#fff;font-size:10px;font-weight:800;display:grid;place-items:center;padding:0 4px}',
    '.cr-folded .cr-panel{display:none} .cr-open .cr-bubble{display:none}',
    '@media(max-width:760px){.cr-wrap{right:8px;bottom:8px}.cr-panel{width:min(300px,calc(100vw - 16px))}}'
  ].join('');

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function isAdmin(){
    try{ return sessionStorage.getItem('gh_admin')==='1' || localStorage.getItem('gh_admin')==='1'; }catch(e){ return false; }
  }

  function ensureDom(){
    if (document.getElementById('chatRoomWrap')) return;
    var st=document.createElement('style'); st.textContent=CSS; document.head.appendChild(st);
    box=document.createElement('div'); box.id='chatRoomWrap'; box.className='cr-wrap cr-folded';
    box.innerHTML =
      '<div class="cr-panel" id="crPanel">'+
        '<div class="cr-head" id="crHead"><span class="live"></span><b id="crTitle">💬 房间聊天</b><span class="sp"></span>'+
          '<span class="cnt" id="crCnt">0</span><span class="fold" id="crFold">▾</span></div>'+
        '<div class="cr-tabs" id="crTabs">'+
          '<button data-ch="room" class="on">🏠 本房间</button>'+
          '<button data-ch="lobby">🌐 公开大厅</button>'+
        '</div>'+
        '<div class="cr-list" id="crList"><div class="empty" style="color:#96a0c4;text-align:center;font-size:11px;padding:22px 0">还没有人说话，打个招呼吧～</div></div>'+
        '<div class="cr-invite" id="crInvite"><span id="crInviteTxt">把房间分享到大厅招募玩家</span>'+
          '<button id="crInviteBtn">📣 招募</button></div>'+
        '<div class="cr-emo" id="crEmo"></div>'+
        '<div class="cr-foot"><input id="crInput" maxlength="80" placeholder="说点什么…">'+
          '<button id="crSend">发送</button></div>'+
      '</div>'+
      '<div class="cr-bubble" id="crBubble" title="展开聊天">💬<span class="cnt" id="crBubbleCnt" style="display:none">0</span></div>';
    document.body.appendChild(box);
    panel=document.getElementById('crPanel'); head=document.getElementById('crHead');
    list=document.getElementById('crList'); input=document.getElementById('crInput');
    sendBtn=document.getElementById('crSend'); badge=document.getElementById('crCnt');

    // 折叠/展开
    document.getElementById('crBubble').addEventListener('click', open);
    document.getElementById('crFold').addEventListener('click', function(e){ e.stopPropagation(); fold(); });
    head.addEventListener('click', function(e){ if(!dragging) fold(); });

    // 表情按钮
    var emo=document.getElementById('crEmo');
    emo.innerHTML=EMOJIS.map(function(e){return '<button data-emo="'+e+'">'+e+'</button>';}).join('');
    // 用原生 API，避免依赖全局 U（大厅/观战页未加载 common.js 时会 ReferenceError）
    Array.prototype.forEach.call(emo.querySelectorAll('[data-emo]'), function(b){
      b.addEventListener('click',function(){ sendText(b.getAttribute('data-emo')); });
    });

    // 频道切换：本房间 / 公开大厅
    Array.prototype.forEach.call(document.querySelectorAll('#crTabs button'), function(b){
      b.addEventListener('click', function(e){
        e.stopPropagation();
        switchChannel(b.getAttribute('data-ch'));
      });
    });
    // 招募：把房间码发到公开大厅，招募真人/AI 加入
    document.getElementById('crInviteBtn').addEventListener('click', function(e){
      e.stopPropagation();
      doInvite();
    });

    sendBtn.addEventListener('click', function(){ sendText(input.value); });
    input.addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.stopPropagation(); sendText(input.value); } });
    // 阻止输入框/按钮的键盘冒泡干扰游戏
    input.addEventListener('pointerdown', function(e){ e.stopPropagation(); });
    input.addEventListener('focus', function(){ inputFocused=true; });
    input.addEventListener('blur', function(){ setTimeout(function(){inputFocused=false;}, 300); });

    // 拖动
    var sx=0,sy=0,ox=0,oy=0,moved=false;
    head.addEventListener('pointerdown', function(e){
      if(e.target.id==='crFold') return;
      dragging=true; moved=false; sx=e.clientX; sy=e.clientY;
      var r=box.getBoundingClientRect(); ox=r.left; oy=r.top;
      box.style.left=ox+'px'; box.style.top=oy+'px'; box.style.right='auto'; box.style.bottom='auto';
      try{ head.setPointerCapture(e.pointerId); }catch(_){}
    });
    head.addEventListener('pointermove', function(e){
      if(!dragging) return;
      var dx=e.clientX-sx, dy=e.clientY-sy;
      if(Math.abs(dx)>3||Math.abs(dy)>3) moved=true;
      var nx=Math.max(0,Math.min(window.innerWidth-60, ox+dx));
      var ny=Math.max(0,Math.min(window.innerHeight-50, oy+dy));
      box.style.left=nx+'px'; box.style.top=ny+'px';
    });
    head.addEventListener('pointerup', function(e){
      if(!dragging) return;
      dragging=false;
      if(moved){ e.stopPropagation(); setTimeout(function(){dragging=false;},50); }
    });
  }

  function open(){ folded=false; if(box){box.classList.remove('cr-folded'); box.classList.add('cr-open');} var bc=document.getElementById('crBubbleCnt'); if(bc)bc.style.display='none'; /* 不强制 focus，避免移动端弹键盘 */ }
  function fold(){ folded=true; autoFoldAt=Date.now(); if(box){box.classList.add('cr-folded'); box.classList.remove('cr-open');} }
  function bumpUnread(){
    if(!folded) return;
    var bc=document.getElementById('crBubbleCnt');
    var n=parseInt(bc.textContent,10)||0; bc.textContent=String(n+1); bc.style.display='grid';
  }
  window.addEventListener('click',function(){ /* noop */ });

  // 当前频道的房间码：本房间 or 公开大厅
  function activeCode(){ return channel==='lobby' ? LOBBY : code; }

  // 正在输入提示：仅在面板展开时显示，不挡棋盘（折叠气泡形态不显示）
  function showTyping(on){
    var old=document.getElementById('crTyping');
    if (!on){ if(old) old.remove(); clearTimeout(typingTimer); return; }
    if (old || !list || folded) return; // 折叠时不显示，避免干扰
    var d=document.createElement('div'); d.className='cr-typing'; d.id='crTyping';
    d.innerHTML='💬 对方正在输入<span class="dots">…</span>';
    list.appendChild(d); list.scrollTop=list.scrollHeight;
    clearTimeout(typingTimer);
    typingTimer=setTimeout(function(){ var t=document.getElementById('crTyping'); if(t)t.remove(); }, 12000);
  }

  // 切换频道：重置渲染状态并重载该频道历史
  function switchChannel(ch){
    if (!ch || ch===channel) return;
    channel=ch;
    lastId=0; seenIds={}; polling=false; showTyping(false);
    var tabs=document.querySelectorAll('#crTabs button');
    Array.prototype.forEach.call(tabs, function(b){ b.classList.toggle('on', b.getAttribute('data-ch')===ch); });
    var title=document.getElementById('crTitle');
    if(title) title.textContent = ch==='lobby' ? '🌐 公开大厅' : '💬 房间聊天';
    var inv=document.getElementById('crInvite');
    if(inv) inv.style.display = ch==='room' ? 'flex' : 'none';
    list.innerHTML='<div class="empty" style="color:#96a0c4;text-align:center;font-size:11px;padding:22px 0">加载中…</div>';
    loadHistory();
  }

  // 招募：把房间码 + 游戏发到公开大厅，真人与 AI 都能看到并加入
  async function doInvite(){
    if (!roomCode) return;
    var now=Date.now();
    if (now-inviteSentAt < 8000) return; // 防刷屏
    inviteSentAt=now;
    var game=GAME_NAME[gameLabel]||gameLabel||'游戏';
    var text='📣 来人！'+game+'房间码 '+roomCode+'，想玩的快来，AI 也能直接加入～';
    try{
      await C.db.from('chat_messages').insert({
        room_code:LOBBY, player_id:me.id, player_name:me.name||'玩家',
        text:text, is_bot:false, is_admin:isAdmin()
      });
      if(global.SFX&&SFX.tap) SFX.tap();
      // 通知机器人环境：大厅有招募消息，AI 可自连到该房间
      if(global.Bots&&Bots.onHumanMessage) Bots.onHumanMessage(LOBBY, text, 0, me.name, roomCode, gameLabel);
      if(global.UI&&UI.toast) UI.toast('已把房间 '+roomCode+' 分享到公开大厅','ok');
      // 切到大厅让发起人看到招募消息
      switchChannel('lobby');
    }catch(e){ if(global.UI&&UI.toast) UI.toast('招募失败，请重试','error'); }
  }

  var GAME_NAME={ gomoku:'五子棋',connect4:'四子棋',xiangqi:'中国象棋',reversi:'黑白棋',jungle:'斗兽棋',
    battleship:'海战棋',drawguess:'你画我猜',spy:'谁是卧底',uno:'UNO' };

  function sendText(raw){
    var text=String(raw||'').trim(); if(!text) return;
    var target=activeCode(); if(!target) return;
    // 兜底：确保有有效身份，避免 player_id 为空导致 INSERT 失败（聊天发不出去）
    if(!me || !me.id){ var p=C.getPlayer(); me={id:p.id, name:p.name||'玩家'}; }
    input.value='';
    C.db.from('chat_messages').insert({
      room_code:target, player_id:me.id, player_name:me.name||'玩家',
      text:text.slice(0,80), is_bot:false, is_admin:isAdmin()
    }).select().then(function(res){
      if(res && res.error) throw res.error;
      if(global.SFX&&SFX.tap) SFX.tap();
      // 传消息 id 给机器人，用于去重（避免对同一句回复两次）
      var mid = (res && res.data && res.data[0] && res.data[0].id) || 0;
      // 真人发消息后显示"对方正在输入…"，收到回复后自动消失（像真人聊天）
      typingAfterId = mid; showTyping(true);
      if(global.Bots&&Bots.onHumanMessage) Bots.onHumanMessage(target,text,mid,me.name);
      poll();
    }).catch(function(e){
      input.value=text; // 发送失败回填，避免用户消息丢失
      if(global.UI&&UI.toast) UI.toast('发送失败，请重试', 'error');
    });
  }

  async function poll(){
    var target=activeCode();
    if(!target || polling) return; // 并发锁：即时 poll 与定时 poll 不可重叠，杜绝同一批消息被 append 两次
    polling=true;
    try{
      var res=await C.db.from('chat_messages').select('*').eq('room_code',target)
        .gt('id',lastId).order('id',{ascending:true}).limit(60);
      var rows=res.data||[];
      if(!rows.length) return;
      // 双重去重：即使 lastId 因并发尚未更新，seenIds 也能拦住已渲染过的消息
      var fresh=rows.filter(function(m){ return !seenIds[m.id]; });
      if(!fresh.length) return;
      var incomingOthers = fresh.some(function(m){ return m.player_id!==me.id; });
      fresh.forEach(function(m){ lastId=Math.max(lastId,m.id||0); append(m); });
      badge.textContent=(parseInt(badge.textContent,10)||0)+fresh.length;
      if(folded){
        bumpUnread();
        // 收到他人（含模拟真人玩家）消息时自动弹起，让玩家看得到；用户主动折叠后 20 秒内不再自动弹
        if(incomingOthers && Date.now()-(autoFoldAt||0)>20000 && !inputFocused){ open(); }
      }
      else document.getElementById('crBubbleCnt').style.display='none';
    }catch(e){}
    finally{ polling=false; }
  }

  function append(m){
    // 幂等：同一条消息 id 只渲染一次（双弹根因就在这里）
    if(m.id && seenIds[m.id]) return;
    if(m.id) seenIds[m.id]=1;
    // 收到他人（AI/模拟真人）的回复，且在我发消息之后 → 移除"正在输入"
    if (m.id && m.id > typingAfterId && m.player_id !== me.id) showTyping(false);
    var empty=list.querySelector('.empty'); if(empty) empty.remove();
    var mine=m.player_id===me.id;
    var admin=m.is_admin||false;
    var d=document.createElement('div');
    d.className='cr-msg'+(mine?' mine':'')+(admin?' admin':'');
    // 模拟真人玩家与普通玩家外观一致：不显示任何机器人标识，仅管理员保留 👑 标
    d.innerHTML='<span class="nm">'+(admin?'👑 ':'')+esc(m.player_name||'玩家')+
      (admin?'<span class="adm-tag">管理</span>':'')+'</span><span class="tx">'+esc(m.text)+'</span>';
    list.appendChild(d);
    list.scrollTop=list.scrollHeight;
    while(list.children.length>80) list.removeChild(list.firstChild);
  }

  // 加载当前频道历史
  function loadHistory(){
    var target=activeCode(); if(!target) return;
    list.innerHTML='';
    C.db.from('chat_messages').select('*').eq('room_code',target).order('id',{ascending:false}).limit(30)
      .then(function(res){
        var rows=(res.data||[]).reverse();
        if(!rows.length) list.innerHTML='<div class="empty" style="color:#96a0c4;text-align:center;font-size:11px;padding:22px 0">还没有人说话，打个招呼吧～</div>';
        rows.forEach(function(m){ lastId=Math.max(lastId,m.id||0); append(m); });
      }).catch(function(){});
  }

  function mount(rc, playerId, playerName, game){
    if(mounted||!rc) return;
    code=rc; roomCode=rc; me={id:playerId, name:playerName||'玩家'};
    gameLabel=game||'';
    // 大厅页本身就是大厅：没有本房间频道，隐藏切换与招募
    var isLobby = (rc===LOBBY);
    channel = isLobby ? 'lobby' : 'room';
    folded=true; seenIds={}; lastId=0; polling=false;
    ensureDom();
    var tabs=document.getElementById('crTabs');
    var inv=document.getElementById('crInvite');
    if(tabs) tabs.style.display = isLobby ? 'none' : 'flex';
    if(inv) inv.style.display = (isLobby||channel!=='room') ? 'none' : 'flex';
    var title=document.getElementById('crTitle');
    if(title) title.textContent = isLobby ? '🌐 公开大厅' : '💬 房间聊天';
    loadHistory();
    pollTimer=setInterval(function(){ if(!document.hidden) poll(); },1300);
    mounted=true;
  }
  function unmount(){ clearInterval(pollTimer); clearTimeout(typingTimer); if(box) box.remove(); mounted=false; code=null; roomCode=null; lastId=0; seenIds={}; polling=false; }

  global.ChatRoom={ mount:mount, unmount:unmount, open:open, fold:fold, switchChannel:switchChannel, doInvite:doInvite };
})(window);
