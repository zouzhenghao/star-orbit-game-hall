/* ============================================================
 * audio.js — 轻量合成音效（Web Audio API，无外部资源）
 * 首次用户交互后解锁；用户可一键静音，偏好持久化。
 * ============================================================ */
(function (global) {
  'use strict';

  var ctx = null, enabled = true;
  try { enabled = localStorage.getItem('gh_mute') !== '1'; } catch (e) {}

  function ensure() {
    if (!ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, dur, type, vol, slideTo) {
    if (!enabled) return;
    var c = ensure();
    if (!c) return;
    var osc = c.createOscillator(), gain = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, c.currentTime);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + dur);
    gain.gain.setValueAtTime(0.0001, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(vol || 0.12, c.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    osc.connect(gain); gain.connect(c.destination);
    osc.start(); osc.stop(c.currentTime + dur + 0.02);
  }

  var S = {
    tap:    function () { tone(520, 0.07, 'sine', 0.07); },
    place:  function () { tone(320, 0.09, 'triangle', 0.09, 240); },
    score:  function () { tone(660, 0.10, 'sine', 0.10, 990); },
    eat:    function () { tone(440, 0.08, 'square', 0.06, 720); },
    flap:   function () { tone(480, 0.07, 'triangle', 0.07, 700); },
    hit:    function () { tone(180, 0.28, 'sawtooth', 0.10, 60); },
    win:    function () { [523, 659, 784, 1047].forEach(function (f, i) { setTimeout(function () { tone(f, 0.18, 'sine', 0.10); }, i * 110); }); },
    lose:   function () { [400, 330, 250].forEach(function (f, i) { setTimeout(function () { tone(f, 0.20, 'triangle', 0.09); }, i * 130); }); },
    correct:function () { tone(784, 0.09, 'sine', 0.09); setTimeout(function () { tone(1047, 0.14, 'sine', 0.09); }, 90); },
    wrong:  function () { tone(200, 0.18, 'square', 0.07, 140); },
    toggle: function () {
      enabled = !enabled;
      try { localStorage.setItem('gh_mute', enabled ? '0' : '1'); } catch (e) {}
      if (enabled) S.tap();
      return enabled;
    },
    isOn: function () { return enabled; },
    unlock: function () { ensure(); }
  };

  global.SFX = S;
})(window);
