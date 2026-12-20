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
})();
