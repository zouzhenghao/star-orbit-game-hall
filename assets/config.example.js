/* ============================================================
 * config.example.js — 站点配置示例（公开仓库用，不含真实密钥）
 *  用法：复制本文件为 config.js，填入自己的 AI 密钥即可启用真实 AI。
 *  不填也能玩：AI 会自动降级为内置拟人模板，游戏体验不受影响。
 * ============================================================ */
(function (global) {
  'use strict';
  global.SITE_CONFIG = {
    aiKey: '',  // 在这里填你的 API Key（留空 = 使用本地拟人 AI）
    aiBase: 'https://api.littlecold.cn/v1',
    aiModel: 'glm-5.3-flash',
    visionModel: 'glm-5.3-flash'
  };
})(window);
