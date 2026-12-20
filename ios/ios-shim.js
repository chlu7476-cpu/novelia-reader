/*
 * Novelia Reader iOS bridge shim.
 * Injected at document start so window.Native exists before app.js / reader.js run.
 *
 *   - synchronous methods  -> window.prompt hook handled by WKUIDelegate (no UI shows)
 *   - async methods        -> WKScriptMessageHandler "native", resolved later through
 *                             window.NativeBridge.resolve(id, status, body) (same as Android)
 */
(function () {
  'use strict';
  if (window.Native && window.Native.__noveliaIOS) return;

  function encode(method, args) {
    return JSON.stringify({
      m: method,
      a: args || [],
      n: window.__NOVELIA_NONCE__ || ''
    });
  }

  function callSync(method, args) {
    var raw = null;
    try {
      raw = window.prompt('__novelia_bridge__', encode(method, args));
    } catch (e) {
      throw new Error((e && e.message) || '原生桥接失败');
    }
    if (raw == null) throw new Error('原生桥接无响应');
    var res;
    try { res = JSON.parse(raw); } catch (e) { throw new Error('原生桥接返回异常'); }
    if (!res || res.ok !== true) throw new Error((res && res.err) || '原生调用失败');
    return res.v;
  }

  function callAsync(method, args) {
    var handlers = window.webkit && window.webkit.messageHandlers;
    if (!handlers || !handlers.native) throw new Error('原生桥接不可用');
    handlers.native.postMessage(JSON.parse(encode(method, args)));
  }

  /* Return value discarded, mirroring Java void @JavascriptInterface methods. */
  var VOID_SYNC = [
    'setBrightness', 'keepScreenOn', 'setVolumePaging', 'speak', 'stopSpeak',
    'saveForumToken', 'pause', 'remove', 'clearAll', 'copyText', 'toast',
    'openWeb', 'openExternal', 'share', 'setDark', 'requestNotifications', 'exit'
  ];

  /* Synchronous methods whose return value is used by the web UI. */
  var VALUE_SYNC = [
    'version', 'versionCode', 'proxyGet', 'proxySet', 'relayGet', 'relaySet',
    'authInfo', 'authLogout', 'isWifi', 'loadForumToken', 'privacyInfo',
    'privacySetPin', 'privacyVerify', 'privacyClear', 'privacyHideRecents',
    'localChapter', 'meta', 'downloads', 'storage', 'key', 'download', 'resume'
  ];

  /* Methods taking a callback id first; native resolves through NativeBridge.resolve. */
  var ASYNC = [
    'api', 'testProxy', 'commentSend', 'forum', 'forumRequest', 'requestTurnstile',
    'forumOtp', 'forumRegister', 'authOtp', 'authRegister', 'forumLogin',
    'importLocalBook', 'exportBooks', 'exportBook', 'exportBase64', 'exportBackup',
    'importBackup', 'wenkuPrepare', 'authLogin', 'updateInfo', 'installUpdate', 'usageCount'
  ];

  var api = { __noveliaIOS: true };

  VOID_SYNC.forEach(function (name) {
    api[name] = function () {
      callSync(name, Array.prototype.slice.call(arguments));
    };
  });

  VALUE_SYNC.forEach(function (name) {
    api[name] = function () {
      return callSync(name, Array.prototype.slice.call(arguments));
    };
  });

  ASYNC.forEach(function (name) {
    api[name] = function () {
      callAsync(name, Array.prototype.slice.call(arguments));
    };
  });

  window.Native = api;

  /* iPad 适配：仅 iOS 注入，不改 Android 共用 CSS */
  function injectIpadStyles() {
    var ua = navigator.userAgent || '';
    var isIPad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!isIPad) return;
    document.documentElement.classList.add('nr-ipad');
    function updateOrientation() {
      var landscape = window.innerWidth >= 900 && window.innerWidth > window.innerHeight;
      document.documentElement.classList.toggle('nr-landscape', landscape);
    }
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', function () { setTimeout(updateOrientation, 120); });
    if (document.getElementById('nr-ios-ipad-style')) return;
    var style = document.createElement('style');
    style.id = 'nr-ios-ipad-style';
    style.textContent = [
      '@media (min-width: 768px) {',
      '  .page, .topbar { max-width: 980px; }',
      '  .book-grid { grid-template-columns: repeat(4, 1fr); gap: 14px; }',
      '  .wenku-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }',
      '  .shelf-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 20px 16px; }',
      '  .tabbar-inner { max-width: 760px; }',
      '  .stats-grid, .status-grid { grid-template-columns: repeat(4, 1fr); }',
      '  .page { padding-left: calc(26px + var(--sal)); padding-right: calc(26px + var(--sar)); }',
      '}',
      '@media (min-width: 1024px) {',
      '  .page, .topbar { max-width: 1120px; }',
      '  .book-grid { grid-template-columns: repeat(5, 1fr); }',
      '  .wenku-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }',
      '  .shelf-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }',
      '  .page { padding-left: calc(32px + var(--sal)); padding-right: calc(32px + var(--sar)); }',
      '}',
      'html.nr-ipad body { -webkit-text-size-adjust: 100%; }',
      'html.nr-ipad .modal-sheet { max-width: 640px; margin-left: auto; margin-right: auto; }',
      'html.nr-ipad .cover-title { letter-spacing: 1.4px; }',
      '@media (orientation: landscape) and (min-width: 900px) {',
      '  .page, .topbar { max-width: 1180px; }',
      '  .page { padding-left: calc(40px + var(--sal)); padding-right: calc(40px + var(--sar)); }',
      '  .topbar { padding-left: calc(40px + var(--sal)); padding-right: calc(40px + var(--sar)); }',
      '  .book-grid { grid-template-columns: repeat(5, 1fr); gap: 16px; }',
      '  .wenku-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 16px; }',
      '  .shelf-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 22px 18px; }',
      '  .home-modules { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
      '  .tabbar-inner { max-width: 840px; }',
      '  .wenku-hero { padding: 20px; gap: 20px; }',
      '  .wenku-hero .wc-cover { width: 116px; }',
      '  .wenku-hero .wc-cover img, .wenku-hero .wc-cover .wenku-cover-fallback { width: 116px; height: 174px; }',
      '  .wenku-hero h1 { font-size: 23px; }',
      '  .detail-cta .btn { min-height: 56px; font-size: 16px; }',
      '  .reader-content { padding-left: calc(72px + var(--sal)); padding-right: calc(72px + var(--sar)); }',
      '  .reader-top { padding-left: 56px; padding-right: 56px; }',
      '  .reader-bottom { padding-left: 56px; padding-right: 56px; }',
      '  .reader-heading span { font-size: 15px; }',
      '}',
      'html.nr-ipad.nr-landscape .page > .topbar { padding-left: 0; padding-right: 0; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectIpadStyles);
  else injectIpadStyles();

})();
