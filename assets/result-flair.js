/* ============================================================
 * result-flair.js — 结算弹窗趣味化（无需改各游戏页）
 *  · 监听 #resultOverlay 从 hidden 变为显示
 *  · 追加「赛后评语」+「对局数据」，让胜负更有趣、更像真人对局
 *  · 评语：根据胜负 + 对手人格口吻，本地生成（零 token 成本）
 * ============================================================ */
(function (global) {
  'use strict';

  // 分游戏 / 胜负的趣味赛后评语（真人化）
  var WIN = [
    '这局赢得漂亮 😎','嘿嘿，手感来了挡不住','承让承让～','就这？再来一局我让你先手','今天开挂了属于是',
    '舒服，这波我给满分','你刚才那步还挺狠的，可惜我更狠 😏','赢得我都不好意思了'
  ];
  var LOSE = [
    '哎呀，这局你太强了 😤','不服，再来一把我一定赢回来','我让着你的，别得意','手滑了手滑了，不算不算',
    '这局你运气好，下局认真点','气死，差一步就赢了','gg，不过我还没发力呢','行吧，这局归你 😑'
  ];
  var DRAW = ['平局，看来我们旗鼓相当','打平了，谁也不服谁 😄','这局算和棋，再来定胜负'];

  function rand(a){ return a[Math.floor(Math.random()*a.length)]; }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }

  // 从房间对手推断人格口吻（真人对局用通用口吻，AI 房用该人格风格）
  function opponentFlavor(){
    try{
      var m = location.search.match(/[?&]room=([^&]+)/);
      if (!m || !global.GameCloud) return '';
      var code = decodeURIComponent(m[1]);
      // 异步查房间，这里先返回空，评语用通用口吻即可（避免阻塞结算展示）
      return code;
    }catch(e){ return ''; }
  }

  function buildFlair(){
    var title = document.getElementById('resultTitle');
    var sub = document.getElementById('resultSub');
    var overlay = document.getElementById('resultOverlay');
    if (!title || !sub || !overlay) return;

    // 已注入过则不重复（每局只注入一次）
    if (document.getElementById('resultFlair')) return;

    var t = title.textContent || '';
    var isWin = /你赢|获胜|胜利|赢了/.test(t) && !/AI 获胜|对手获胜/.test(t);
    var isLose = /AI 获胜|对手获胜|你输了|失败|获胜/.test(t) && !isWin;
    var isDraw = /平局|和棋/.test(t);
    var line = isDraw ? rand(DRAW) : (isWin ? rand(WIN) : rand(LOSE));

    // 对局数据：从 resultSub 已有的"共N手"里提取，补一个用时感
    var movesTxt = (sub.textContent||'').trim();
    var flair = document.createElement('div');
    flair.id = 'resultFlair';
    flair.style.cssText = 'margin:10px auto 4px;max-width:320px;padding:10px 14px;border-radius:12px;'+
      'background:rgba(139,156,255,.1);border:1px solid rgba(139,156,255,.2);font-size:12px;line-height:1.6;color:#eef1ff';
    var emoji = isWin ? '🏆' : (isDraw ? '🤝' : '💪');
    flair.innerHTML = '<div style="font-size:10px;color:#96a0c4;margin-bottom:4px">对手想说</div>'+
      '<div>'+emoji+' '+esc(line)+'</div>'+
      (movesTxt ? '<div style="font-size:10px;color:#96a0c4;margin-top:6px">'+esc(movesTxt)+'</div>' : '');
    // 插到 resultSub 后、按钮行前
    sub.parentNode.insertBefore(flair, sub.nextSibling);
  }

  // MutationObserver：监听 resultOverlay class 变化（hidden → 显示）
  function watch(){
    var overlay = document.getElementById('resultOverlay');
    if (!overlay){
      // DOM 还没就绪，稍后重试
      setTimeout(watch, 500);
      return;
    }
    var wasHidden = overlay.classList.contains('hidden');
    var obs = new MutationObserver(function(){
      var hidden = overlay.classList.contains('hidden');
      if (wasHidden && !hidden){
        wasHidden = true;
        // 结算显示后延迟一点注入，确保游戏页已填好 resultTitle/resultSub
        setTimeout(buildFlair, 60);
      } else if (hidden){
        wasHidden = true;
        var old = document.getElementById('resultFlair');
        if (old) old.remove(); // 关闭结算时移除，下局重新生成
      }
    });
    obs.observe(overlay, { attributes:true, attributeFilter:['class'] });
  }

  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded', watch);
  else watch();

  global.ResultFlair = { build: buildFlair };
})(window);
