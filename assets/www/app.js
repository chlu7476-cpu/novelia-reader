(function () {
  'use strict';
  const EDITION = (typeof window !== 'undefined' && window.NOVELIA_EDITION === 'full') ? 'full' : 'pure';
  const R18_ENABLED = EDITION === 'full';
  function isR18Text(v) { return /R-?18|18禁|成人向|成人内容/i.test(String(v == null ? '' : v)); }
  function isR18Item(obj) {
    if (!obj) return false;
    const lists = [obj.attentions, obj.keywords, obj.tags];
    for (let i = 0; i < lists.length; i++) {
      const arr = lists[i];
      if (Array.isArray(arr) && arr.some(x => isR18Text(x))) return true;
    }
    return isR18Text(obj.level) || isR18Text(obj.titleZh) || isR18Text(obj.titleJp) || isR18Text(obj.title);
  }

  /* ------------------------------------------------------------------ *
   *  Basics
   * ------------------------------------------------------------------ */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
  const app = $('#app');
  const overlay = $('#overlay');
  const toastEl = $('#toast');
  const native = window.Native || null;

  const PROVIDERS = {
    syosetu: { label: '成为小说家吧', short: 'SYOSETU' },
    kakuyomu: { label: 'KAKUYOMU', short: 'KAKUYOMU' },
    hameln: { label: 'Hameln', short: 'HAMELN' },
    pixiv: { label: 'Pixiv', short: 'PIXIV' },
    novelup: { label: 'Novelup', short: 'NOVELUP' },
    alphapolis: { label: 'Alphapolis', short: 'ALPHAPOLIS' },
    local: { label: '本地导入', short: 'LOCAL' }
  };
  const PROVIDER_ORDER = ['syosetu', 'kakuyomu', 'novelup', 'hameln', 'pixiv', 'alphapolis'];

  const TAG_GROUPS = [
    { title: '题材 / 设定', tags: [
      { tag: '異世界転生', label: '异世界转生' }, { tag: '異世界', label: '异世界' },
      { tag: 'ファンタジー', label: '奇幻' }, { tag: '転生', label: '转生' },
      { tag: '魔法', label: '魔法' }, { tag: '冒険', label: '冒险' },
      { tag: 'チート', label: '龙傲天' }, { tag: '学園', label: '校园' },
      { tag: '日常', label: '日常' }, { tag: '恋愛', label: '恋爱' },
      { tag: 'ラブコメ', label: '恋爱喜剧' }, { tag: '青春', label: '青春' }
    ]},
    { title: '人物 / 关系', tags: [
      { tag: '男主人公', label: '男主视角' }, { tag: '女主人公', label: '女主视角' },
      { tag: 'ハーレム', label: '后宫' }, { tag: '百合', label: '百合' },
      { tag: '溺愛', label: '溺爱' }, { tag: 'ざまぁ', label: '爽文 / 复仇' },
      { tag: 'TS', label: 'TS' }
    ]},
    { title: '氛围 / 注意', tags: [
      { tag: '残酷描写', label: '残酷描写' }, { tag: 'R15', label: 'R15' }
    ]}
  ];
  const COMMON_TAGS = TAG_GROUPS[0].tags.slice(0, 10).concat(TAG_GROUPS[1].tags.slice(0, 4));
  const ALL_TAGS = TAG_GROUPS.reduce((a, g) => a.concat(g.tags), []);
  function tagLabel(tag) {
    const t = ALL_TAGS.find(x => x.tag === tag);
    return t ? t.label : tag;
  }

  let wenkuIndexPromise = null;
  function loadWenkuIndex() {
    if (window.WENKU_INDEX && window.WENKU_INDEX.length) return Promise.resolve(window.WENKU_INDEX);
    if (wenkuIndexPromise) return wenkuIndexPromise;
    const urls = [
      'wenku-index.js?v=1',
      'https://noveliarelay.dpdns.org/v1/hot/wenku-index.js?v=1',
      'https://novelia-api.gainful-mantis.workers.dev/v1/hot/wenku-index.js?v=1'
    ];
    wenkuIndexPromise = new Promise((resolve, reject) => {
      let i = 0;
      const tryNext = () => {
        if (i >= urls.length) { wenkuIndexPromise = null; reject(new Error('文库索引加载失败')); return; }
        const sc = document.createElement('script');
        sc.src = urls[i++];
        sc.onload = () => { wenkuIndexPromise = null; resolve(window.WENKU_INDEX || []); };
        sc.onerror = () => { sc.remove(); tryNext(); };
        document.head.appendChild(sc);
      };
      tryNext();
    });
    return wenkuIndexPromise;
  }
  function simplifyText(s) {
    const m = window.WENKU_SIMPLIFY_MAP || {};
    let out = '';
    const str = String(s == null ? '' : s).normalize('NFKC').toLowerCase();
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      out += (m[ch] || ch);
    }
    return out;
  }
  function normSearchText(s) { return simplifyText(s).replace(/\s+/g, ''); }
  function wenkuRowToItem(r) {
    return { providerId: 'wenku', novelId: r[0], titleZh: r[1], titleJp: r[2], author: r[3], cover: r[4], level: r[5], total: r[6] || 0, wenku: true };
  }
  async function searchWenkuIndex(q, level) {
    const idx = await loadWenkuIndex();
    const raw = String(q || '').trim();
    if (!raw) return [];
    const tokens = raw.split(/\s+/).map(normSearchText).filter(Boolean);
    if (!tokens.length) return [];
    const out = [];
    for (let i = 0; i < idx.length; i++) {
      const r = idx[i];
      if (!r) continue;
      if (level && Number(r[5]) !== Number(level)) continue;
      const hay = r[7] || normSearchText([r[1], r[2], r[3]].join(' '));
      let hit = true;
      for (let k = 0; k < tokens.length; k++) {
        if (hay.indexOf(tokens[k]) < 0) { hit = false; break; }
      }
      if (hit) out.push(r);
    }
    // exact author/title match first, then author matches
    out.sort((a, b) => {
      const na = normSearchText(a[3]), nb = normSearchText(b[3]);
      const ta = normSearchText(a[1]), tb = normSearchText(b[1]);
      const qn = tokens.join('');
      const sa = (na === qn ? 3 : ta === qn ? 4 : na.indexOf(qn) >= 0 ? 2 : ta.indexOf(qn) >= 0 ? 1 : 0);
      const sb = (nb === qn ? 3 : tb === qn ? 4 : nb.indexOf(qn) >= 0 ? 2 : tb.indexOf(qn) >= 0 ? 1 : 0);
      return sb - sa;
    });
    return out.slice(0, 60).map(wenkuRowToItem);
  }
  const EMPTY_BOOK = { titleZh: '', titleJp: '轻小说', type: '', attentions: [], keywords: [], total: 0, downloadable: 0 };
  const DEFAULT_SETTINGS = {
    theme: 'auto',
    wifiOnly: true,
    reader: { mode: 'zh', engine: 'auto', fontSize: 18, lineHeight: 1.8, theme: 'paper', serif: false, animation: 'slide', brightness: -1, keepAwake: true }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function loadJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function loadSettings() {
    const raw = loadJSON('nr.settings', {}) || {};
    return {
      theme: raw.theme || DEFAULT_SETTINGS.theme,
      wifiOnly: raw.wifiOnly !== false,
      autoSubscribe: raw.autoSubscribe !== false,
      autoCheckShelf: raw.autoCheckShelf !== false,
      autoDownloadNew: !!raw.autoDownloadNew,
      simpleMode: !!raw.simpleMode,
      reader: Object.assign({}, DEFAULT_SETTINGS.reader, raw.reader || {})
    };
  }
  function saveSettings() { saveJSON('nr.settings', settings); }

  let settings = loadSettings();
  let shelf = loadJSON('nr.shelf', []) || [];
  let categories = loadJSON('nr.categories', []) || [];
  let progress = loadJSON('nr.progress', {}) || {};
  let recent = loadJSON('nr.recent', []) || [];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function fmtNum(n) {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
    return String(n);
  }
  function fmtDate(sec) {
    sec = Number(sec) || 0;
    if (!sec) return '';
    const d = new Date(sec > 1e12 ? sec : sec * 1000);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
  }
  function relTime(sec) {
    if (!sec) return '';
    const ms = Number(sec) * 1000;
    const d = new Date(ms);
    const diff = Date.now() - ms;
    if (diff < 0) return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 7 * 86400 * 1000) return Math.floor(diff / 86400000) + ' 天前';
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }
  function hashStr(s) {
    let h = 0;
    s = String(s || '');
    for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    return Math.abs(h);
  }
  function initialOf(title) {
    const t = String(title || '?').trim().replace(/^[「『【\s]+/, '');
    if (!t) return 'N';
    if (/^[A-Za-z0-9]/.test(t)) {
      const parts = t.split(/\s+/);
      return (parts[0].slice(0, 1) + (parts[1] ? parts[1].slice(0, 1) : '')).toUpperCase();
    }
    return Array.from(t)[0] || 'N';
  }
  const PALETTES = [
    ['#1F5C8B', '#3E8BBD'], ['#3B5B92', '#6F8FC9'], ['#5B3F7E', '#8B6BB5'],
    ['#823954', '#BC6A87'], ['#6E4526', '#AF7443'], ['#2C6257', '#4F9B8A'],
    ['#59552D', '#90894C'], ['#3B3C55', '#6C6F96'], ['#7E4232', '#BD7360'],
    ['#285B74', '#5095B8']
  ];
  function coverHtml(title, opts) {
    opts = opts || {};
    const p = PALETTES[hashStr(title) % PALETTES.length];
    const t = String(title || '').trim();
    const short = t.length > 22 ? t.slice(0, 22) + '…' : t;
    const cat = opts.cat || 'NOVEL';
    const img = opts.cover ? '<img class="cover-img" src="' + esc(opts.cover) + '" alt="" loading="lazy" onerror="this.remove();this.parentNode.classList.remove(\'has-img\')">' : '';
    return '<div class="cover ' + (opts.lg ? 'lg' : '') + (opts.cover ? ' has-img' : '') + '" style="--ca:' + p[0] + ';--cb:' + p[1] + '">'
      + img
      + '<span class="cat">' + esc(cat) + '</span>'
      + '<span class="cover-title">' + esc(short) + '</span>'
      + '<span class="cover-mark">' + esc(initialOf(title)) + '</span></div>';
  }

  const ICON_MAP = {
    search: ['search', 0], home: ['home', 0], shelf: ['bookmarks', 0], download: ['download', 0],
    dlcircle: ['download_for_offline', 0], settings: ['settings', 0], back: ['arrow_back', 0],
    right: ['chevron_right', 0], down: ['expand_more', 0], up: ['expand_less', 0], refresh: ['refresh', 0],
    play: ['play_arrow', 1], bookmark: ['bookmark', 0], bookmarkFill: ['bookmark', 1],
    trash: ['delete', 0], pause: ['pause', 0], check: ['check', 0], share: ['share', 0],
    info: ['info', 0], wifi: ['wifi', 0], external: ['open_in_new', 0], list: ['view_list', 0],
    type: ['text_fields', 0], clock: ['schedule', 0], heart: ['favorite', 1], moon: ['dark_mode', 0],
    sun: ['light_mode', 0], folder: ['folder', 0], cloud: ['cloud', 0], alert: ['warning', 0],
    x: ['close', 0], edit: ['edit', 0], star: ['star', 1], book: ['menu_book', 0],
    user: ['person', 0], forum: ['forum', 0], grid: ['grid_view', 0], spine: ['auto_stories', 0], filter: ['tune', 0], tag: ['sell', 0], adult: ['18_up_rating', 0], forward: ['arrow_forward', 0]
  };
  function icon(name, cls) {
    const it = ICON_MAP[name] || ['help', 0];
    const def = (window.NOVELIA_ICONS || {})[it[0]] || {};
    const inner = it[1] ? (def.f || def.o || '') : (def.o || def.f || '');
    return '<span class="msym' + (it[1] ? ' msym-fill' : '') + (cls ? ' ' + cls : '') + '" aria-hidden="true"><svg class="msym-svg" viewBox="0 -960 960 960" focusable="false" aria-hidden="true">' + inner + '</svg></span>';
  }

  /* ------------------------------------------------------------------ *
   *  Native bridge
   * ------------------------------------------------------------------ */
  class ApiError extends Error {
    constructor(status, message) { super(message || '请求失败'); this.status = status; }
  }
  const pendingCalls = new Map();
  let callSeq = 0;

  function invoke(method) {
    const args = Array.prototype.slice.call(arguments, 1);
    return new Promise((resolve, reject) => {
      if (!native || typeof native[method] !== 'function') {
        reject(new ApiError(0, '请在 Novelia 阅读 App 内使用'));
        return;
      }
      const id = 'c' + (++callSeq);
      const timer = setTimeout(() => {
        pendingCalls.delete(id);
        reject(new ApiError(0, '请求超时，请检查网络或代理'));
      }, 46000);
      pendingCalls.set(id, { resolve, reject, timer });
      try {
        native[method].apply(native, [id].concat(args));
      } catch (e) {
        clearTimeout(timer);
        pendingCalls.delete(id);
        reject(new ApiError(0, e.message || '调用失败'));
      }
    });
  }

  function invokeLong(method) {
    const args = Array.prototype.slice.call(arguments, 1);
    return new Promise((resolve, reject) => {
      if (!native || typeof native[method] !== 'function') {
        reject(new ApiError(0, '请在 Novelia 阅读 App 内使用'));
        return;
      }
      const id = 'l' + (++callSeq);
      const timer = setTimeout(() => {
        pendingCalls.delete(id);
        reject(new ApiError(0, '操作超时'));
      }, 300000);
      pendingCalls.set(id, { resolve, reject, timer });
      try {
        native[method].apply(native, [id].concat(args));
      } catch (e) {
        clearTimeout(timer);
        pendingCalls.delete(id);
        reject(new ApiError(0, e.message || '调用失败'));
      }
    });
  }

  window.NativeBridge = {
    resolve(id, status, body) {
      const p = pendingCalls.get(id);
      if (!p) return;
      pendingCalls.delete(id);
      clearTimeout(p.timer);
      if (status === 200) p.resolve(body || '');
      else p.reject(new ApiError(status, cleanError(body)));
    }
  };

  function cleanError(body) {
    let s = String(body == null ? '' : body).trim();
    if (!s) return '请求失败';
    const pickMsg = j => {
      if (!j || typeof j !== 'object') return '';
      const d = j.data && typeof j.data === 'object' ? j.data : null;
      return String(j.readableMessage || j.message || j.error || (d && (d.readableMessage || d.message || d.error)) || '').trim();
    };
    try {
      const j = JSON.parse(s);
      const m = pickMsg(j);
      if (m) s = m;
      else if (j && j.name) s = String(j.name);
    } catch (e) {
      if (/^\s*\{/.test(s)) {
        const m = s.match(/"(?:readableMessage|message|error)"\s*:\s*"((?:\\.|[^"\\])*)"/);
        if (m) { try { s = JSON.parse('"' + m[1] + '"'); } catch (ee) { s = m[1]; } }
      }
    }
    s = s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length > 160 ? s.slice(0, 160) + '…' : s;
  }

  async function api(path) {
    return invoke('api', path);
  }
  async function apiJson(path) {
    const text = await api(path);
    try { return JSON.parse(text); }
    catch (e) { throw new ApiError(0, '返回数据格式异常'); }
  }
  async function forumApi(path) {
    const text = await invoke('forum', path);
    try { return JSON.parse(text); }
    catch (e) { throw new ApiError(0, '评论数据格式异常'); }
  }
  function sync(fn, fallback) {
    try { const v = fn(); return v == null || v === '' ? fallback : v; }
    catch (e) { return fallback; }
  }
  function nativeKey(provider, novel) {
    if (native && typeof native.key === 'function') {
      const k = sync(() => native.key(provider, novel), '');
      if (k) return k;
    }
    return (provider + '__' + novel).replace(/[^A-Za-z0-9._-]/g, '_');
  }
  function encodePath(s) { return encodeURIComponent(String(s == null ? '' : s)); }

  /* ------------------------------------------------------------------ *
   *  App state + routing
   * ------------------------------------------------------------------ */
  const state = {
    route: { name: 'home', seg: [], query: new URLSearchParams() },
    home: { provider: 'syosetu', feed: loadJSON('nr.homeFeed', 'update') || 'update', items: [], page: 0, pageCount: 1, loading: false, error: '', done: false, started: false },
    wenku: { items: [], page: 0, pageCount: 1, level: (R18_ENABLED ? 0 : 1), query: '', loading: false, error: '', started: false },
    wenkuBook: null, wenkuBookId: '', wenkuLoading: false, wenkuError: '',
    search: { q: '', provider: 'all', tags: [], sort: 0, type: 0, translate: 0, items: [], page: 0, pageCount: 1, loading: false, error: '', done: false, ran: false },
    webUrl: '',
    auth: { loggedIn: false, user: '', canR18: false, ageDays: 0 },
    r18: R18_ENABLED && !!loadJSON('nr.r18', false),
    pendingR18: false,
    loggingIn: false,
    book: null,
    bookRef: null,
    bookLoading: false,
    bookOffline: false,
    bookError: '',
    tocLimit: 120,
    tocQuery: '',
    tocCollapsed: false,
    tocGroupsOpen: {},
    downloads: [],
    commentPreview: { key: '', total: 0, items: [], loading: false, error: '', loaded: false },
    comments: { key: '', items: [], page: 0, total: 0, loading: false, error: '', done: false },
    commentRoot: 0,
    commentReplyName: '',
    privacy: { hasPin: false, hideRecents: true },
    locked: false,
    hiddenAt: 0,
    storage: { bytes: 0, free: 0 },
    proxy: { mode: 'none', host: '', port: '' },
    relay: 'auto',
    proxyTesting: false,
    proxyResult: null,
    dlChoice: 0,
    dlChoiceSet: false,
    usage: { count: null, loading: false, error: '' },
    online: { count: null, loading: false, error: '' },
    forum: { started: false, loading: false, items: [], total: 0, page: 0, sort: 'active', q: '', error: '', post: null, comments: [], postLoading: false, busy: false },
    appUpdate: { checking: false },
    pendingUpdate: null,
    shelfFilter: { q: '', status: 'all', cat: 'all', tag: 'all', sort: 'recent' },
    shelfView: ['list', 'spine'].indexOf(loadJSON('nr.shelfView', 'grid')) >= 0 ? loadJSON('nr.shelfView', 'grid') : 'grid',
    shelfSpine: 0,
    shelfManage: false,
    shelfSelected: new Set(),
    dlManage: false,
    dlSelected: new Set(),
    subChecking: false,
    statsYear: new Date().getFullYear(),
    settingsModule: 'general',
    sheet: null,
    confirmEl: null,
    booted: false
  };
  let dlTimer = null;
  let searchSeq = 0;
  let homeSeq = 0;

  function parseRoute() {
    const raw = String(location.hash || '').replace(/^#\/?/, '');
    const qIndex = raw.indexOf('?');
    const pathPart = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
    const queryPart = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
    const seg = pathPart.split('/').filter(Boolean);
    return { name: seg[0] || 'home', seg: seg, query: new URLSearchParams(queryPart) };
  }
  function navigate(hash) {
    if (location.hash === hash) { onRoute(); return; }
    location.hash = hash;
  }

  function onRoute() {
    stopDownloadPoll();
    const r = parseRoute();
    const changed = r.name !== state.route.name || r.seg.join('/') !== state.route.seg.join('/');
    state.route = r;
    if (changed) closeSheet();
    window.scrollTo(0, 0);
    if (r.name === 'home') {
      if (!state.home.started && !state.home.items.length) {
        try {
          const ck = 'nr.home.' + ((R18_ENABLED && state.r18) ? 2 : 1) + '.' + state.home.provider + '.' + (state.home.feed || 'update');
          const c = loadJSON(ck, null);
          if (c && Array.isArray(c.items) && c.items.length) {
            state.home.items = R18_ENABLED ? c.items : c.items.filter(it => !isR18Item(it));
            state.home.pageCount = c.pageCount || 1;
            state.home.started = true;
          }
        } catch (e) {}
      }
      if (!state.home.started) loadHome(0);
    } else if (r.name === 'search') {
      initSearch(r);
    } else if (r.name === 'book') {
      loadBook(r.seg[1], r.seg[2]);
    } else if (r.name === 'downloads') {
      refreshDownloads();
      startDownloadPoll();
    } else if (r.name === 'settings') {
      loadAuth();
      loadPrivacy();
      loadProxy();
      refreshStorage();
    } else if (r.name === 'wenku') {
      if (r.seg[1]) loadWenkuBook(r.seg[1]);
      else if (!state.wenku.started) loadWenku(0);
    } else if (r.name === 'forum') {
      if (r.seg[1]) loadForumPost(r.seg[1]);
      else loadForum(0);
    }
    renderWithTransition();
    if (!state.booted) {
      state.booted = true;
      setTimeout(() => {
        const b = $('#boot');
        if (b) { b.classList.add('out'); setTimeout(() => b.remove(), 420); }
      }, 260);
    }
  }

  function render() {
    applyTheme();
    const loadingNow = !!(state.home.loading || state.wenku.loading || state.wenkuLoading || state.search.loading || state.bookLoading || state.forum.loading || state.forum.postLoading);
    document.body.classList.toggle('is-loading', loadingNow);
    if (state.locked) {
      app.innerHTML = lockView();
      return;
    }
    const r = state.route;
    let view;
    if (r.name === 'home') view = homeView();
    else if (r.name === 'search') view = searchView();
    else if (r.name === 'book') view = bookView();
    else if (r.name === 'shelf') view = shelfView();
    else if (r.name === 'downloads') view = downloadsView();
    else if (r.name === 'settings') view = settingsView();
    else if (r.name === 'stats') view = statsView();
    else if (r.name === 'wenku') view = r.seg[1] ? wenkuBookView() : wenkuView();
    else if (r.name === 'forum') view = r.seg[1] ? forumPostView() : forumView();
    else if (window.Novelia && window.Novelia.ext && typeof window.Novelia.ext.routes[r.name] === 'function') {
      try { view = window.Novelia.ext.routes[r.name](r); } catch (e) { view = { html: shell(errorCard('扩展页面加载失败', 'retry-ext'), null), tab: null }; }
      if (!view || typeof view === 'object' && !view.html) view = homeView();
    }
    else view = homeView();
    const renderKey = r.name + '|' + JSON.stringify(r.seg || []);
    const routeChanged = state.lastRenderKey !== renderKey;
    let useMotion = false;
    if (routeChanged) {
      state.lastRenderKey = renderKey;
      if (!state.usingVT) {
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (window.Motion && typeof window.Motion.animate === 'function' && !reduce) {
          useMotion = true;
        } else {
          app.classList.remove('route-anim');
          void app.offsetWidth;
          app.classList.add('route-anim');
          clearTimeout(state.routeAnimTimer);
          state.routeAnimTimer = setTimeout(() => app.classList.remove('route-anim'), 500);
        }
      }
      try { window.scrollTo(0, 0); } catch (e) {}
    }
    app.innerHTML = view.html;
    if (view.tab) {
      app.insertAdjacentHTML('beforeend', tabbar(view.tab));
      const inner = app.querySelector('.tabbar-inner');
      if (inner) {
        const target = inner.getAttribute('data-tab-target') || '0%';
        requestAnimationFrame(() => requestAnimationFrame(() => {
          try { inner.style.setProperty('--tab-x', target); } catch (e) {}
        }));
      }
    }
    else app.insertAdjacentHTML('beforeend', '');
    if (app.querySelector('#iso-stage')) initSpineView();
    if (useMotion) {
      const pageEl = app.querySelector('.page');
      if (pageEl) {
        try {
          window.Motion.animate(pageEl, { opacity: [0, 1], y: [10, 0] }, { duration: 0.32, ease: [0.2, 0, 0, 1] });
        } catch (e) {}
      }
    }
  }

  function renderWithTransition() {
    // Keep transitions on the lightweight compositor path; avoid View Transition snapshots on low-end WebViews.
    render();
  }

  function applyTheme() {
    const dark = settings.theme === 'dark' ||
      (settings.theme === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.body.classList.toggle('simple-mode', !!settings.simpleMode);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#111318' : '#F5F5F5');
    if (native && typeof native.setDark === 'function') {
      try { native.setDark(dark); } catch (e) {}
    }
  }

  function lockView() {
    return '<div class="lock-screen"><div class="lock-logo">N</div>'
      + '<h1>已锁定</h1><p>输入隐私 PIN 解锁</p>'
      + '<div class="lock-box"><input id="lock-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="4-8 位数字">'
      + '<button data-action="unlock-pin">解锁</button></div>'
      + '<div class="lock-error" id="lock-error"></div>'
      + '<div class="lock-note">忘记 PIN 只能清除应用数据后重新设置</div></div>';
  }
  function loadPrivacy() {
    if (native && typeof native.privacyInfo === 'function') {
      const raw = sync(() => native.privacyInfo(), '{}');
      try { state.privacy = JSON.parse(raw || '{}'); } catch (e) {}
    }
    if (!state.privacy || typeof state.privacy !== 'object') state.privacy = { hasPin: false, hideRecents: true };
    return state.privacy;
  }
  function showPrivacySheet() {
    loadPrivacy();
    const p = state.privacy;
    const recents = '<div class="setting-row" style="padding:12px 0 6px;border:0"><div class="st"><b>隐藏最近任务预览</b><span>同时禁止系统截图，避免锁屏前内容出现在多任务里</span></div><button class="switch ' + (p.hideRecents !== false ? 'on' : '') + '" data-action="privacy-recents"></button></div>';
    if (p.hasPin) {
      showSheet('<h2>隐私锁</h2><p class="sheet-sub">已开启。应用冷启动会要求输入 PIN。</p>' + recents
        + '<div class="field" style="margin-top:8px"><label>输入当前 PIN 以关闭</label><input id="privacy-old" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></div>'
        + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">取消</button>'
        + '<button class="btn btn-danger" data-action="privacy-disable">关闭隐私锁</button></div>');
      return;
    }
    showSheet('<h2>设置隐私锁</h2><p class="sheet-sub">设置 4-8 位数字 PIN。应用冷启动时需要输入；忘记只能清除应用数据。</p>'
      + '<div class="field"><label>新 PIN</label><input id="privacy-new" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></div>'
      + '<div class="field" style="margin-top:8px"><label>再输一次</label><input id="privacy-confirm" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></div>'
      + recents
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button class="btn btn-primary" data-action="privacy-enable">开启隐私锁</button></div>');
  }
  function lockNow() {
    loadPrivacy();
    if (!state.privacy.hasPin) return;
    state.locked = true;
    render();
  }

  function topbar(opts) {
    opts = opts || {};
    const back = opts.back ? '<button class="icon-btn back-btn" data-action="back" aria-label="返回">' + icon('back') + '</button>' : '';
    const logo = opts.logo ? '<div class="logo">N</div>' : '';
    const title = opts.title ? '<div class="page-title">' + esc(opts.title) + (opts.sub ? '<small>' + esc(opts.sub) + '</small>' : '') + '</div>' : '';
    const brand = opts.brand ? '<div class="brand"><b>Novelia</b><span>轻小说机翻阅读器</span></div>' : '';
    const brandHit = (logo || brand) ? '<a class="brand-home" href="#/home" aria-label="首页">' + logo + brand + '</a>' : '';
    return '<header class="topbar' + (opts.plain ? ' plain' : '') + '">' + back + brandHit + title
      + '<div class="top-actions">' + (opts.actions || '') + '</div></header>';
  }
  function tabbar(active) {
    const running = state.downloads.some(d => d.status === 'downloading');
    const items = [
      ['shelf', '书架', 'shelf'],
      ['home', '最新', 'home'],
      ['wenku', '文库', 'book'],
      ['settings', '我的', 'settings']
    ];
    const idx = Math.max(0, items.findIndex(it => it[0] === active));
    const prev = state.lastTabIndex;
    state.lastTabIndex = idx;
    const from = prev == null ? idx : prev;
    return '<nav class="tabbar"><div class="tabbar-inner" data-tab-target="' + (idx * 100) + '%" style="--tab-x:' + (from * 100) + '%">'
      + '<span class="tab-indicator" aria-hidden="true"></span>' + items.map(it => {
      const badge = it[0] === 'settings' && running ? '<span class="badge"></span>' : '';
      const href = '#/' + it[0];
      return '<a class="tab ' + (active === it[0] ? 'active' : '') + '" href="' + href + '">'
        + icon(it[2]) + '<span>' + it[1] + '</span>' + badge + '</a>';
    }).join('') + '</div></nav>';
  }
  function shell(content, tab, cls) {
    return '<div class="page' + (tab ? '' : ' no-nav') + (cls ? ' ' + cls : '') + '">' + content + '</div>';
  }

  /* ------------------------------------------------------------------ *
   *  Home
   * ------------------------------------------------------------------ */
  function pageNavHtml(kind, page, pageCount) {
    if (!pageCount || pageCount <= 1) return '';
    return '<div class="page-nav">'
      + '<button data-action="' + kind + '-page" data-page="' + (page - 1) + '" ' + (page <= 0 ? 'disabled' : '') + '>上一页</button>'
      + '<span>第 ' + (page + 1) + ' / ' + pageCount + ' 页</span>'
      + '<button data-action="' + kind + '-page" data-page="' + (page + 1) + '" ' + (page >= pageCount - 1 ? 'disabled' : '') + '>下一页</button>'
      + '<input id="' + kind + '-page-input" inputmode="numeric" placeholder="页码">'
      + '<button data-action="' + kind + '-go">跳转</button></div>';
  }

  /* ------------------------------------------------------------------ *
   *  Native forum
   * ------------------------------------------------------------------ */
  const FORUM_CATEGORY = 'novel';
  function forumToken() {
    let t = '';
    try { t = localStorage.getItem('nr.forumToken') || ''; } catch (e) { return ''; }
    if (!t) return '';
    const parts = String(t).split('.');
    if (parts.length !== 3 || !parts[1] || !parts[2]) { forumSetToken(''); return ''; }
    try {
      let part = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      part += '='.repeat((4 - part.length % 4) % 4);
      const data = JSON.parse(decodeURIComponent(escape(atob(part))));
      if (!data || typeof data !== 'object') { forumSetToken(''); return ''; }
      if (data.exp && data.exp * 1000 <= Date.now()) { forumSetToken(''); return ''; }
      return t;
    } catch (e) { forumSetToken(''); return ''; }
  }
  function forumName() {
    const t = forumToken();
    if (!t) return '';
    try {
      let part = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      part += '='.repeat((4 - part.length % 4) % 4);
      const data = JSON.parse(decodeURIComponent(escape(atob(part))));
      return data.username || data.name || data.sub || '';
    } catch (e) { return ''; }
  }
  function parseForumToken(raw) {
    let j = null;
    try { j = JSON.parse(raw); } catch (e) { throw new Error('论坛登录返回格式异常'); }
    if (!j || typeof j !== 'object') throw new Error('论坛登录返回格式异常');
    const token = j.token || j.accessToken || (j.data && j.data.token) || '';
    if (typeof token !== 'string' || token.split('.').length !== 3 || token.length < 20) throw new Error('登录服务没有返回有效令牌');
    return token;
  }
  function forumLoggedIn() { return !!forumToken(); }
  function forumSetToken(t) {
    try { t ? localStorage.setItem('nr.forumToken', t) : localStorage.removeItem('nr.forumToken'); } catch (e) {}
    try { if (native && native.saveForumToken) native.saveForumToken(t || ''); } catch (e) {}
  }
  function restoreForumSession() {
    if (forumToken()) return;
    try {
      const saved = native && native.loadForumToken ? native.loadForumToken() : '';
      if (saved) localStorage.setItem('nr.forumToken', saved);
    } catch (e) {}
  }
  async function recordAccountInfo() {
    try {
      const forum = forumName();
      const novel = (state.auth && state.auth.user) || '';
      if (!forum && !novel) return;
      const body = { id: onlineInstallId(), forum, novel, version: sync(() => native && native.version ? native.version() : '', '') };
      await fetch(ONLINE_API + '/v1/account/record', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
    } catch (e) {}
  }
  function parseAuthResponse(raw) {
    let info = null;
    try { info = JSON.parse(raw); } catch (e) {}
    if (!info || typeof info !== 'object') throw new Error('登录服务返回格式异常');
    if (typeof info.loggedIn !== 'boolean' || typeof info.user !== 'string') throw new Error('登录服务返回数据不完整');
    return {
      loggedIn: info.loggedIn,
      user: info.user || '',
      role: typeof info.role === 'string' ? info.role : '',
      exp: Number(info.exp) || 0,
      createdAt: Number(info.createdAt) || 0,
      ageDays: Number(info.ageDays) || 0,
      canR18: !!info.canR18
    };
  }
  async function nativeForumApi(method, path, body) {
    let raw;
    try {
      raw = await invokeLong('forumRequest', method, path, body || '', forumToken());
    } catch (e) {
      const msg = e && e.message ? e.message : '';
      if (forumToken() && /令牌|401|unauthorized|登录/i.test(msg)) {
        forumSetToken('');
        if (method === 'GET') {
          raw = await invokeLong('forumRequest', method, path, body || '', '');
        } else {
          throw new Error('论坛登录已过期，请重新登录');
        }
      } else throw e;
    }
    try { return JSON.parse(raw || '{}'); } catch (e) { throw new Error('论坛返回格式异常'); }
  }
  function forumTime(value) {
    if (!value) return '';
    const d = new Date(value); if (isNaN(d)) return '';
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  async function loadForum(page) {
    const f = state.forum;
    if (f.loading) return;
    if (page === 0) { f.items = []; f.total = 0; f.page = 0; }
    f.loading = true; f.error = '';
    if (state.route.name === 'forum' && !state.route.seg[1]) render();
    try {
      const path = 'post/?page=' + ((page || 0) + 1) + '&page_size=20&category=' + FORUM_CATEGORY
        + '&q=' + encodeURIComponent(f.q || '') + '&sort=' + encodeURIComponent(f.sort || 'active');
      const data = await nativeForumApi('GET', path, '');
      f.items = (page === 0 ? [] : f.items).concat(Array.isArray(data.items) ? data.items : []);
      f.total = Number(data.total) || f.items.length;
      f.page = page || 0;
      f.started = true;
    } catch (e) { f.error = e.message || '论坛加载失败'; }
    f.loading = false;
    if (state.route.name === 'forum' && !state.route.seg[1]) render();
  }
  function forumView() {
    const f = state.forum;
    const logged = forumLoggedIn();
    const who = forumName() || '论坛账号';
    let list = '';
    if (f.loading && !f.items.length) list = skeletonRows(6);
    else if (f.error && !f.items.length) list = errorCard(f.error, 'forum-retry');
    else if (!f.items.length) list = emptyState('forum', '还没有帖子', '来发第一个主题，或稍后刷新。', '刷新', 'forum-retry');
    else {
      list = '<div class="forum-list">' + f.items.map(p => {
        const tags = (p.tags || []).slice(0, 2).map(t => '<span class="forum-tag">' + esc(t.name) + '</span>').join('');
        return '<button class="forum-item" data-action="open-forum-post" data-id="' + p.id + '">'
          + '<div class="fi-head"><b>' + esc(p.title || '无标题') + '</b>' + (p.pinOrder != null ? '<span class="forum-tag pin">置顶</span>' : '') + '</div>'
          + '<div class="fi-meta"><span>' + esc(p.authorUsername || '匿名') + '</span><span>' + forumTime(p.activeAt || p.createdAt) + '</span>'
          + '<span>' + (p.commentsCount || 0) + ' 评论</span><span>' + (p.viewsCount || 0) + ' 浏览</span>' + tags + '</div>'
          + (p.content ? '<div class="fi-excerpt">' + esc(String(p.content).replace(/[#>*`!\[\]]/g, '').slice(0, 110)) + '</div>' : '')
          + '</button>';
      }).join('') + '</div>';
      if (f.loading) list += '<div class="load-more"><span class="btn btn-sm btn-ghost"><span class="spin"></span> 加载中</span></div>';
      else if (f.items.length < f.total) list += '<div class="load-more"><button class="btn btn-sm btn-ghost" data-action="forum-more">加载更多</button></div>';
    }
    const content = topbar({ back: true, title: '小说讨论', sub: 'NOVELIA FORUM', actions:
      '<button class="icon-btn" data-action="forum-new-post" aria-label="发帖">' + icon('edit') + '</button>'
      + '<button class="icon-btn" data-action="forum-retry" aria-label="刷新">' + icon('refresh') + '</button>' })
      + '<div class="forum-hero"><div><div class="kicker">OFFICIAL COMMUNITY</div><h1>小说讨论区</h1><p>聊作品、聊翻译、聊剧情。登录论坛账号后可以直接发主题和回复。</p></div>'
      + '<div class="forum-self">' + (logged ? '<b>' + esc(who) + '</b><button class="link" data-action="forum-logout">退出</button>' : '<button class="btn btn-primary btn-sm" data-action="forum-login">登录论坛</button>') + '</div></div>'
      + '<div class="forum-tools"><input id="forum-q" placeholder="搜索帖子" value="' + esc(f.q || '') + '" maxlength="60">'
      + '<button class="btn btn-sm btn-ghost" data-action="forum-search">搜索</button></div>'
      + '<div class="chips forum-sorts">'
      + [['active', '最近活跃'], ['newest', '最新发布'], ['comments', '评论最多']].map(x => '<button class="chip ' + (f.sort === x[0] ? 'active' : '') + '" data-action="forum-sort" data-sort="' + x[0] + '">' + x[1] + '</button>').join('')
      + '</div>' + list;
    return { html: shell(content, null), tab: null };
  }
  function forumCommentHtml(c) {
    return '<div class="forum-comment"><div class="fc-head"><b>' + esc(c.authorUsername || '匿名') + '</b><span>' + forumTime(c.createdAt) + '</span></div>'
      + '<div class="fc-body">' + esc(c.content || '') + '</div>'
      + (c.replyCount ? '<div class="fc-replies">' + c.replyCount + ' 条回复</div>' : '') + '</div>';
  }
  function forumPostView() {
    const f = state.forum;
    if (f.postLoading && !f.post) return { html: shell(topbar({ back: true, title: '帖子', sub: 'NOVELIA FORUM' }) + skeletonRows(5), null), tab: null };
    if (!f.post) return { html: shell(topbar({ back: true, title: '帖子', sub: 'NOVELIA FORUM' }) + errorCard(f.error || '帖子不存在', 'forum-back'), null), tab: null };
    const p = f.post;
    const logged = forumLoggedIn();
    const content = topbar({ back: true, title: '帖子', sub: p.authorUsername || 'NOVELIA FORUM', actions:
      '<button class="icon-btn" data-action="forum-reload-post" aria-label="刷新">' + icon('refresh') + '</button>' })
      + '<article class="forum-post"><h1>' + esc(p.title || '') + '</h1>'
      + '<div class="forum-post-meta"><span>' + esc(p.authorUsername || '匿名') + '</span><span>' + forumTime(p.createdAt) + '</span><span>' + (p.viewsCount || 0) + ' 浏览</span></div>'
      + '<div class="forum-body">' + esc(p.content || '') + '</div></article>'
      + '<div class="section-head"><h2>评论 <span class="sub">' + (p.commentsCount || f.comments.length || 0) + '</span></h2></div>'
      + '<div class="forum-comments">' + (f.comments.length ? f.comments.map(forumCommentHtml).join('') : '<div class="note" style="padding:14px">还没有评论，来讨论吧。</div>') + '</div>'
      + (logged ? '<div class="forum-reply"><textarea id="forum-reply-text" maxlength="2000" placeholder="写下你的评论…"></textarea><button class="btn btn-primary btn-sm" data-action="forum-reply">发送评论</button></div>'
        : '<div class="forum-login-note"><span>登录论坛账号后可以评论</span><button class="btn btn-primary btn-sm" data-action="forum-login">登录</button></div>');
    return { html: shell(content, null), tab: null };
  }
  async function loadForumPost(id) {
    const f = state.forum;
    if (!id) return;
    f.postLoading = true; f.post = null; f.comments = []; f.error = '';
    if (state.route.name === 'forum' && state.route.seg[1]) render();
    try {
      const post = await nativeForumApi('GET', 'post/' + encodeURIComponent(id) + '/', '');
      f.post = post;
      try {
        const c = await nativeForumApi('GET', 'post/' + encodeURIComponent(id) + '/comment?page=1&page_size=30', '');
        f.comments = Array.isArray(c.items) ? c.items : [];
      } catch (e) { f.comments = []; }
    } catch (e) { f.error = e.message || '帖子加载失败'; }
    f.postLoading = false;
    if (state.route.name === 'forum' && state.route.seg[1]) render();
  }
  function forumLoginSheet(message) {
    showSheet('<h2>登录论坛</h2><p class="sheet-sub">' + esc(message || '使用你的 Novelia 论坛账号登录；密码不会保存在 App 里。') + '</p>'
      + '<div class="feedback-form"><label>用户名 / 邮箱<input id="forum-user" autocomplete="username" maxlength="120"></label>'
      + '<label>密码<input id="forum-pass" type="password" autocomplete="current-password" maxlength="200"></label></div>'
      + '<div class="sheet-actions"><button class="btn btn-primary btn-block" data-action="forum-do-login">登录</button>'
      + '<button class="btn btn-ghost btn-block" data-action="forum-register">没有账号？注册</button>'
      + '<button class="btn btn-ghost btn-block" data-action="close-sheet">取消</button></div>');
  }
  function forumRegisterSheet() {
    showSheet('<h2>注册论坛账号</h2><p class="sheet-sub">注册成功后会自动登录。需要邮箱验证码和人机验证。</p>'
      + '<div class="feedback-form"><label>用户名（2–16 个字符）<input id="forum-reg-user" autocomplete="username" maxlength="16"></label>'
      + '<label>邮箱<input id="forum-reg-email" type="email" autocomplete="email" maxlength="120"></label>'
      + '<label>密码（至少 8 个字符）<input id="forum-reg-pass" type="password" autocomplete="new-password" maxlength="100"></label>'
      + '<label>邮箱验证码（6 位数字）<input id="forum-reg-otp" inputmode="numeric" maxlength="6" placeholder="6 位数字"></label></div>'
      + '<div class="sheet-actions stack"><button class="btn btn-primary btn-block" data-action="forum-do-register">注册并登录</button>'
      + '<button class="btn btn-ghost btn-block" data-action="forum-send-otp">发送邮箱验证码</button>'
      + '<button class="btn btn-ghost btn-block" data-action="forum-login">已有账号，去登录</button></div>');
  }
  async function forumSendOtp() {
    const eEl = $('#forum-reg-email');
    const email = eEl ? eEl.value.trim() : '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('请填写有效邮箱'); return; }
    toast('请先完成人机验证…');
    try {
      const token = (await invokeLong('requestTurnstile')).trim();
      if (!token) throw new Error('人机验证未完成');
      await invokeLong('forumOtp', email, token);
      toast('验证码已发送，请查收邮箱');
    } catch (e) { toast(e.message || '验证码发送失败'); }
  }
  async function forumDoRegister() {
    const uEl = $('#forum-reg-user'), eEl = $('#forum-reg-email'), pEl = $('#forum-reg-pass'), oEl = $('#forum-reg-otp');
    const username = uEl ? uEl.value.trim() : '', email = eEl ? eEl.value.trim() : '';
    const password = pEl ? pEl.value : '', otp = oEl ? oEl.value.trim() : '';
    if (username.length < 2) { toast('用户名至少 2 个字符'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('请填写有效邮箱'); return; }
    if (password.length < 8) { toast('密码至少 8 个字符'); return; }
    if (!/^\d{6}$/.test(otp)) { toast('验证码应为 6 位数字'); return; }
    try {
      let raw = (await invokeLong('forumRegister', username, password, email, otp)).trim();
      const token = parseForumToken(raw);
      forumSetToken(token);
      recordAccountInfo();
      closeSheet(); toast('注册成功，已自动登录');
      if (state.route.name === 'forum') { if (state.route.seg[1]) loadForumPost(state.route.seg[1]); else loadForum(0); }
    } catch (e) { toast(e.message || '注册失败'); }
  }
  async function forumDoLogin() {
    const uEl = $('#forum-user'), pEl = $('#forum-pass');
    const u = uEl ? uEl.value.trim() : '', p = pEl ? pEl.value : '';
    if (!u || !p) { toast('请填写账号和密码'); return; }
    state.forum.busy = true;
    try {
      let raw = (await invokeLong('forumLogin', u, p)).trim();
      const token = parseForumToken(raw);
      forumSetToken(token);
      recordAccountInfo();
      closeSheet();
      toast('已登录论坛');
      if (state.route.name === 'forum') {
        if (state.route.seg[1]) loadForumPost(state.route.seg[1]); else render();
      }
    } catch (e) { toast(e.message || '登录失败'); }
    state.forum.busy = false;
  }
  function forumLogout() {
    forumSetToken('');
    toast('已退出论坛');
    if (state.route.name === 'forum') render();
  }
  function forumNewPostSheet() {
    if (!forumLoggedIn()) { forumLoginSheet('登录后才能发帖。'); return; }
    showSheet('<h2>发布主题</h2><p class="sheet-sub">发布到「小说讨论」分类。</p>'
      + '<div class="feedback-form"><label>标题<input id="forum-new-title" maxlength="120" placeholder="标题"></label>'
      + '<label>正文<textarea id="forum-new-content" maxlength="4000" rows="7" placeholder="想聊什么？"></textarea></label></div>'
      + '<div class="sheet-actions"><button class="btn btn-primary btn-block" data-action="forum-create-post">发布</button>'
      + '<button class="btn btn-ghost btn-block" data-action="close-sheet">取消</button></div>');
  }
  async function forumCreatePost() {
    const tEl = $('#forum-new-title'), cEl = $('#forum-new-content');
    const title = tEl ? tEl.value.trim() : '', content = cEl ? cEl.value.trim() : '';
    if (title.length < 2) { toast('标题至少 2 个字'); return; }
    if (content.length < 2) { toast('正文至少 2 个字'); return; }
    try {
      const p = await nativeForumApi('POST', 'post/', JSON.stringify({ categoryId: 100, title, content, tagIds: [] }));
      closeSheet(); toast('已发布');
      state.forum.started = false;
      navigate('#/forum/' + p.id);
    } catch (e) { toast(e.message || '发布失败'); }
  }
  async function forumReply() {
    const el = $('#forum-reply-text');
    const text = el ? el.value.trim() : '';
    if (text.length < 2) { toast('评论至少 2 个字'); return; }
    if (!state.forum.post) return;
    try {
      await nativeForumApi('POST', 'post/' + state.forum.post.id + '/comment', JSON.stringify({ content: text }));
      toast('评论已发送');
      loadForumPost(state.forum.post.id);
    } catch (e) { toast(e.message || '评论失败'); }
  }
  function forumSearch() {
    const el = $('#forum-q');
    state.forum.q = el ? el.value.trim() : '';
    loadForum(0);
  }
  function homeView() {
    const h = state.home;
    let listHtml = '';
    if (!h.started || (h.loading && h.items.length === 0)) {
      listHtml = skeletonRows(5) + '<div class="load-more"><button class="btn btn-sm btn-ghost" data-action="retry-home">重新加载</button></div>';
    } else if (h.error && h.items.length === 0) {
      listHtml = errorCard(h.error, 'retry-home');
    } else if (h.items.length === 0) {
      listHtml = emptyState('book', '这里还没有内容', '换一个书源，或稍后再试。', '刷新', 'retry-home');
    } else {
      const safeItems = R18_ENABLED ? h.items : h.items.filter(it => !isR18Item(it));
      listHtml = '<div class="book-list">' + safeItems.map(bookRow).join('') + '</div>';
      if (h.loading) listHtml += '<div class="load-more"><span class="btn btn-sm btn-ghost"><span class="spin"></span> 加载中</span></div>';
      else listHtml += pageNavHtml('home', h.page, h.pageCount);
    }
    const searchPill = '<button class="search-pill" data-action="go-search">' + icon('search')
      + '<span>搜索全站小说、作者或关键词</span></button>';
    const feed = h.feed || 'update';
    const feeds = [['update', '最近更新'], ['popular', '人气推荐'], ['completed', '完结精品']];
    const tabs = '<div class="feed-tabs">' + feeds.map(f =>
      '<button class="feed-tab ' + (feed === f[0] ? 'active' : '') + '" data-action="home-feed" data-feed="' + f[0] + '">' + f[1] + '</button>'
    ).join('') + '</div>';
    const sourceRow = '<div class="source-row">'
      + '<button class="source-trigger" data-action="open-source-sheet">' + icon('book')
      + '<span>' + esc(PROVIDERS[h.provider].label) + ((R18_ENABLED && state.r18) ? ' · R18' : '') + '</span>' + icon('down') + '</button>'
      + '<button class="icon-btn" data-action="refresh-home" aria-label="刷新">' + icon('refresh') + '</button></div>';
    const content = searchPill + tabs + sourceRow
      + '<div id="home-list">' + listHtml + '</div>';

    return { html: shell(content, 'home', 'screen-flush'), tab: 'home' };
  }

  function showSourceSheet() {
    const items = PROVIDER_ORDER.map(p => '<button class="opt ' + (state.home.provider === p ? 'active' : '') + '" data-action="provider" data-provider="' + p + '">'
      + '<div class="radio"></div><div><b>' + esc(PROVIDERS[p].label) + '</b><span>' + esc(p) + '</span></div></button>').join('');
    showSheet('<h2>选择书源</h2><p class="sheet-sub">切换作品来源站点' + (R18_ENABLED ? '；R18 需登录原站账号并确认成年' : '') + '。</p>'
      + '<div class="opt-list">' + items + '</div>'
      + (R18_ENABLED ? '<div class="opt-list" style="margin-top:10px"><button class="opt ' + (state.r18 ? 'active' : '') + '" data-action="toggle-r18">'
      + '<div class="radio"></div><div><b>R18 内容</b><span>' + (state.r18 ? '已开启' : '点击开启') + '</span></div></button></div>' : '')
      + '<div class="sheet-actions"><button class="btn btn-ghost btn-block" data-action="close-sheet">关闭</button></div>');
  }
  async function loadHome(page) {
    const h = state.home;
    const target = typeof page === 'number' ? Math.max(0, page) : 0;
    const seq = ++homeSeq;
    h.page = target;
    h.loadingAt = Date.now();
    if (target !== 0 || !h.items.length) h.items = [];
    h.loading = true;
    h.started = true;
    h.error = '';
    if (state.route.name === 'home') render();
    try {
      const feed = h.feed || 'update';
      const feedSort = feed === 'popular' ? 1 : 0;
      const feedType = feed === 'completed' ? 2 : 0;
      const base = 'novel?page=' + target + '&pageSize=15&level=' + ((R18_ENABLED && state.r18) ? 2 : 1)
        + '&provider=' + encodePath(h.provider) + '&query=&sort=' + feedSort + '&type=' + feedType + '&translate=0';
      const req = apiJson(base);
      const data = await Promise.race([
        req,
        new Promise((_, reject) => setTimeout(() => reject(new Error('首页加载超时，请点“重新加载”')), 20000))
      ]);
      if (seq !== homeSeq) return;
      const rawItems = Array.isArray(data.items) ? data.items : [];
      h.items = R18_ENABLED ? rawItems : rawItems.filter(it => !isR18Item(it));
      h.pageCount = Math.max(1, Number(data.pageNumber) || 1);
      h.page = target;
      h.error = '';
      if (target === 0) {
        try { saveJSON('nr.home.' + ((R18_ENABLED && state.r18) ? 2 : 1) + '.' + h.provider + '.' + (h.feed || 'update'), { items: h.items, pageCount: h.pageCount, at: Date.now() }); } catch (e) {}
      }
    } catch (e) {
      if (seq !== homeSeq) return;
      h.error = e.message || '加载失败';
    } finally {
      if (seq === homeSeq) h.loading = false;
      if (state.route.name === 'home') render();
    }
  }

  function bookRow(item) {
    const p = item.providerId || '';
    const n = item.novelId || '';
    const isWenku = p === 'wenku';
    const title = item.titleZh || item.titleJp || '';
    const providerLabel = isWenku ? (item.author || '文库') : ((PROVIDERS[p] || {}).label || p);
    const tags = [];
    if (isWenku) tags.push('<span class="tag green">文库</span>');
    if (item.type) tags.push('<span class="tag green">' + esc(item.type) + '</span>');
    (item.keywords || []).slice(0, 4).forEach(k => tags.push('<span class="tag">' + esc(tagLabel(k)) + '</span>'));
    (item.attentions || []).slice(0, 2).forEach(a => tags.push('<span class="tag red">' + esc(a) + '</span>'));
    if (item.sakura > 0) tags.push('<span class="tag">Sakura ' + fmtNum(item.sakura) + '</span>');
    else if (item.gpt > 0) tags.push('<span class="tag">GPT ' + fmtNum(item.gpt) + '</span>');
    const excerpt = item.titleZh && item.titleJp ? item.titleJp : '';
    const date = fmtDate(item.updateAt);
    const href = isWenku ? '#/wenku/' + encodePath(n) : '#/book/' + encodePath(p) + '/' + encodePath(n);
    return '<a class="book-row" href="' + href + '">'
      + coverHtml(title, { cat: isWenku ? '文库' : ((PROVIDERS[p] || {}).short || p), cover: isWenku ? item.cover : '' })
      + '<div class="book-main"><h3>' + esc(title) + '</h3>'
      + (providerLabel ? '<div class="book-author">' + esc(providerLabel) + '</div>' : '')
      + '<div class="book-meta">' + tags.join('') + '</div>'
      + (excerpt ? '<div class="book-excerpt">' + esc(excerpt) + '</div>' : '')
      + '<div class="book-footer"><span>' + (isWenku ? fmtNum(item.total) + ' 卷' : fmtNum(item.total) + ' 章') + '</span>' + (date ? '<span>' + date + '</span>' : '') + '</div>'
      + '</div></a>';
  }
  function skeletonRows(n) {
    let s = '';
    for (let i = 0; i < n; i++) {
      s += '<div class="sk-row"><div class="skeleton"></div><div class="sk-lines"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div></div>';
    }
    return s;
  }
  function errorCard(msg, action) {
    return '<div class="error-card"><b>加载失败</b><p>' + esc(msg) + '</p>'
      + '<button class="btn btn-sm btn-danger" data-action="' + action + '">重试</button></div>';
  }
  function emptyState(iconName, title, desc, btn, action) {
    return '<div class="empty"><div class="e-icon animate__animated animate__zoomIn animate__faster">' + icon(iconName) + '</div><h3>' + esc(title) + '</h3><p>' + esc(desc) + '</p>'
      + (btn ? '<button class="btn btn-primary" data-action="' + action + '">' + esc(btn) + '</button>' : '') + '</div>';
  }
  function latestProgress() {
    let best = null;
    Object.keys(progress).forEach(k => {
      const v = progress[k];
      if (!v || !v.chapterId) return;
      if (!best || (v.updatedAt || 0) > (best.updatedAt || 0)) best = Object.assign({ key: k }, v);
    });
    return best;
  }

  /* ------------------------------------------------------------------ *
   *  Wenku (published volumes)
   * ------------------------------------------------------------------ */
  const WENKU_LEVELS = R18_ENABLED
    ? [[0, '全部'], [1, '轻小说'], [2, '轻文学'], [3, '文学'], [4, '非小说'], [5, 'R18 男性向'], [6, 'R18 女性向']]
    : [[1, '轻小说'], [2, '轻文学'], [3, '文学'], [4, '非小说']];
  function wenkuCategory(b) {
    const lv = String((b && b.level) || '').trim();
    if (lv === '轻文学' || lv === '文学' || lv === '非小说') return lv;
    if (R18_ENABLED && /R18/i.test(lv)) return lv;
    if (lv && WENKU_LEVELS.some(x => x[1] === lv)) return lv;
    return '轻小说';
  }
  function shelfItemProgress(item) {
    if (!item) return {};
    let p = progress[item.key];
    if ((!p || !p.chapterId) && item.lastReaderKey && progress[item.lastReaderKey]) p = progress[item.lastReaderKey];
    return p || {};
  }
  function cleanVolumeTitle(id) {
    return String(id || '').replace(/\.epub$/i, '').replace(/\s*\([^)]*文庫\)\s*$/i, '').trim();
  }
  function wenkuCoverHtml(item) {
    const tag = '<span>' + esc((item.titleZh || item.title || '?').slice(0, 1)) + '</span>';
    return '<div class="wenku-cover-wrap"><img class="wenku-cover" src="' + esc(item.cover || '') + '" loading="lazy" alt="" onerror="this.remove()">'
      + '<div class="wenku-cover-fallback">' + tag + '</div></div>';
  }
  async function loadWenku(page) {
    const w = state.wenku;
    if (w.loading) return;
    w.page = typeof page === 'number' ? Math.max(0, page) : 0;
    w.items = [];
    w.loading = true;
    w.started = true;
    w.error = '';
    if (state.route.name === 'wenku' && !state.route.seg[1]) render();
    try {
      const lv = R18_ENABLED ? (w.level || 0) : ([1, 2, 3, 4].indexOf(Number(w.level)) >= 0 ? Number(w.level) : 1);
      const query = String(w.query || '').trim();
      const allowLocal = query && (!R18_ENABLED || [5, 6].indexOf(lv) < 0);
      if (allowLocal) {
        let rows = [];
        try {
          const idx = await loadWenkuIndex();
          const qn = normSearchText(query);
          const tokens = query.split(/\s+/).map(normSearchText).filter(Boolean);
          for (let i = 0; i < idx.length; i++) {
            const r = idx[i];
            if (!r) continue;
            if (lv && Number(r[5]) !== lv) continue;
            const hay = r[7] || normSearchText([r[1], r[2], r[3]].join(' '));
            let hit = true;
            for (let k = 0; k < tokens.length; k++) if (hay.indexOf(tokens[k]) < 0) { hit = false; break; }
            if (hit) rows.push(r);
          }
          const qnAll = tokens.join('');
          rows.sort((a, b) => {
            const sa = (normSearchText(a[3]).indexOf(qnAll) >= 0 ? 2 : 0) + (normSearchText(a[1]).indexOf(qnAll) >= 0 ? 1 : 0);
            const sb = (normSearchText(b[3]).indexOf(qnAll) >= 0 ? 2 : 0) + (normSearchText(b[1]).indexOf(qnAll) >= 0 ? 1 : 0);
            return sb - sa;
          });
          const pageSize = 20;
          const start = w.page * pageSize;
          w.items = rows.slice(start, start + pageSize).map(r => ({ id: r[0], titleZh: r[1], title: r[2], cover: r[4], level: r[5] }));
          w.pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
          w.page = page;
          w.error = '';
        } catch (e) {
          w.error = e.message || '文库搜索失败';
        }
      } else {
        const data = await apiJson('wenku?page=' + w.page + '&pageSize=20&level=' + lv + '&query=' + encodePath(w.query || ''));
        const rawW = Array.isArray(data.items) ? data.items : [];
        w.items = R18_ENABLED ? rawW : rawW.filter(it => !isR18Item(it));
        w.pageCount = Math.max(1, Number(data.pageNumber) || 1);
        w.page = page;
        w.error = '';
      }
    } catch (e) {
      w.error = e.message || '文库加载失败';
    }
    w.loading = false;
    if (state.route.name === 'wenku' && !state.route.seg[1]) render();
  }
  function wenkuCard(item) {
    return '<a class="wenku-card" href="#/wenku/' + encodePath(item.id) + '">' + wenkuCoverHtml(item)
      + '<div class="wc-body"><h3>' + esc(item.titleZh || item.title || '') + '</h3><p>' + esc(item.title || '') + '</p></div></a>';
  }
  function wenkuView() {
    const w = state.wenku;
    if (!w.started) setTimeout(() => loadWenku(0), 0);
    const levels = '<div class="chips">' + WENKU_LEVELS.map(x =>
      '<button class="chip ' + (w.level === x[0] ? 'active' : '') + '" data-action="wenku-level" data-level="' + x[0] + '">' + x[1] + '</button>').join('') + '</div>';
    let body = '';
    if (w.loading && w.items.length === 0) body = skeletonRows(4);
    else if (w.error && w.items.length === 0) body = errorCard(w.error, 'retry-wenku');
    else if (!w.items.length) body = emptyState('book', '没有找到文库书籍', '换个关键词或分级试试。', '刷新', 'retry-wenku');
    else body = '<div class="wenku-grid">' + w.items.map(wenkuCard).join('') + '</div>' + pageNavHtml('wenku', w.page, w.pageCount);
    const content = '<div class="search-box" style="margin:0 0 4px">' + icon('search')
      + '<input id="wenku-search" placeholder="文库书名 / 作者" value="' + esc(w.query || '') + '">'
      + '<button class="go" data-action="wenku-search" aria-label="搜索文库" title="搜索">' + icon('forward') + '</button></div>'
      + '<div class="section-head home-head"><h2>文库 <span class="sub">' + (w.query ? '搜索结果' : '出版轻小说') + '</span></h2>'
      + '<button class="link" data-action="retry-wenku">' + icon('refresh') + ' 刷新</button></div>'
      + levels + body;
    return { html: shell(content, 'wenku', 'screen-flush'), tab: 'wenku' };
  }
  async function loadWenkuBook(id) {
    if (!id) { navigate('#/wenku'); return; }
    if (state.wenkuBook && state.wenkuBookId === id) {
      if (state.route.name === 'wenku') render();
      return;
    }
    state.wenkuBook = null;
    state.wenkuBookId = id;
    state.wenkuLoading = true;
    state.wenkuError = '';
    render();
    try {
      const data = await apiJson('wenku/' + encodePath(id));
      if (state.wenkuBookId !== id) return;
      if (!R18_ENABLED && isR18Item(data)) {
        state.wenkuBook = null;
        state.wenkuLoading = false;
        state.wenkuError = '该作品暂不可用';
        if (state.route.name === 'wenku') render();
        return;
      }
      state.wenkuBook = data;
      state.wenkuLoading = false;
      if (state.route.name === 'wenku') render();
    } catch (e) {
      if (state.wenkuBookId !== id) return;
      state.wenkuLoading = false;
      state.wenkuError = e.message || '文库详情加载失败';
      if (state.route.name === 'wenku') render();
    }
  }
  function wenkuBookView() {
    const back = topbar({ back: true, title: '文库详情', sub: '出版轻小说', actions: '' });
    if (state.wenkuLoading) return { html: shell(back + skeletonRows(5), null), tab: null };
    if (state.wenkuError || !state.wenkuBook) return { html: shell(back + errorCard(state.wenkuError || '文库书籍不存在', 'retry-wenku-book'), null), tab: null };
    const b = state.wenkuBook;
    const cover = b.cover ? '<div class="wc-cover"><img class="wenku-cover" src="' + esc(b.cover) + '" alt="" onerror="this.remove()"></div>' : '<div class="wc-cover">' + wenkuCoverHtml(b) + '</div>';
    const title = b.titleZh || b.title || '';
    const badges = [];
    if (b.level) badges.push('<span class="tag green">' + esc(b.level) + '</span>');
    (b.keywords || []).slice(0, 6).forEach(k => badges.push('<button class="tag" data-action="tag-jump" data-tag="' + esc(k) + '">' + esc(k) + '</button>'));
    const hero = '<section class="wenku-hero">' + cover + '<div class="wc-main"><h1>' + esc(title) + '</h1>'
      + (b.title && b.titleZh ? '<div class="wc-sub">' + esc(b.title) + '</div>' : '')
      + '<div class="wc-sub">' + esc((b.authors || []).join(' / ')) + (b.artists && b.artists.length ? ' · 插画 ' + esc(b.artists.join(' / ')) : '') + '</div>'
      + '<div class="badges">' + badges.join('') + '</div></div></section>';
    const intro = '<div class="card"><div class="card-title"><b>简介</b><span>' + esc(b.publisher || '') + '</span></div>'
      + '<div class="intro" style="-webkit-line-clamp:8">' + esc(b.introduction || '暂无简介') + '</div></div>';
    const volumes = Array.isArray(b.volumeJp) ? b.volumeJp : [];
    let volHtml = '';
    if (!volumes.length) {
      volHtml = '<div class="comment-empty">这本书还没有可读的分卷。</div>';
    } else {
      volHtml = volumes.map((v, i) => {
        const vid = v.volumeId || '';
        const total = Number(v.total) || 0;
        const sakura = Number(v.sakura) || 0;
        const gpt = Number(v.gpt) || 0;
        const youdao = Number(v.youdao) || 0;
        const baidu = Number(v.baidu) || 0;
        const tr = sakura > 0 ? 'sakura' : (gpt > 0 ? 'gpt' : (youdao > 0 ? 'youdao' : (baidu > 0 ? 'baidu' : 'sakura')));
        const countText = total + ' 章' + (sakura ? ' · Sakura ' + sakura : (gpt ? ' · GPT ' + gpt : (youdao ? ' · 有道 ' + youdao : (baidu ? ' · 百度 ' + baidu : ''))));
        return '<div class="volume-row"><span class="vi">' + (i + 1) + '</span><div class="vt"><b>' + esc(cleanVolumeTitle(vid)) + '</b><span>' + countText + '</span></div>'
          + '<button class="vbtn" data-action="wenku-read" data-id="' + esc(state.wenkuBookId) + '" data-vid="' + esc(vid) + '" data-translator="' + tr + '" data-title="' + esc(cleanVolumeTitle(vid)) + '" ' + (total ? '' : 'disabled') + '>'
          + (total ? '阅读' : '暂无') + '</button></div>';
      }).join('');
    }
    const volCard = '<div class="card"><div class="card-title"><b>分卷</b><span>' + volumes.length + ' 卷 · EPUB 离线解析</span></div>' + volHtml + '</div>';
    const shelfEntry = shelf.find(x => x.provider === 'wenku' && x.novel === state.wenkuBookId) || null;
    const inShelf = !!shelfEntry;
    const cat = wenkuCategory(b);
    const actions = '<div class="wenku-actions detail-secondary">'
      + '<button class="btn btn-ghost icon-round" data-action="wenku-toggle-shelf" data-id="' + esc(state.wenkuBookId) + '" aria-label="' + (inShelf ? '移出书架' : '加入书架') + '" title="' + (inShelf ? '移出书架（' + esc(shelfEntry.category || cat) + '）' : '加入书架 · ' + esc(cat)) + '">' + icon(inShelf ? 'bookmarkFill' : 'bookmark') + '</button>'
      + '<button class="btn btn-ghost icon-round" data-action="wenku-web" data-id="' + esc(state.wenkuBookId) + '" aria-label="在网页版查看" title="在网页版查看">' + icon('external') + '</button>'
      + '</div>';
    return { html: shell(back + '<div class="fade-in">' + hero + actions + intro + volCard + '</div>', null), tab: null };
  }
  function wenkuToggleShelf(id) {
    const b = state.wenkuBook;
    if (!b || !id) return;
    const idx = shelf.findIndex(x => x.provider === 'wenku' && x.novel === id);
    if (idx >= 0) {
      shelf.splice(idx, 1);
      saveShelf();
      toast('已从书架移除');
      render();
      return;
    }
    const cat = '文库';
    if (categories.indexOf(cat) < 0) categories.push(cat);
    const volumes = Array.isArray(b.volumeJp) ? b.volumeJp : [];
    const first = volumes.find(v => Number(v.total) > 0) || volumes[0] || {};
    const tr = Number(first.sakura) > 0 ? 'sakura' : (Number(first.gpt) > 0 ? 'gpt' : (Number(first.youdao) > 0 ? 'youdao' : (Number(first.baidu) > 0 ? 'baidu' : 'sakura')));
    const tags = (b.keywords || []).slice(0, 6);
    if (b.imprint) tags.unshift(String(b.imprint));
    shelf.unshift({
      key: 'wenku_book__' + id, provider: 'wenku', novel: id,
      title: b.titleZh || b.title || '文库书籍', titleJp: b.title || '',
      author: (b.authors || []).join(' / '),
      total: volumes.length, downloadable: volumes.length,
      addedAt: Date.now(), status: 'reading', category: cat, tags: tags.filter(Boolean),
      subscribe: false, autoDownload: false, newChapters: 0, updateAt: Date.now(),
      cover: b.cover || '',
      wenkuVolumes: volumes.map(v => ({ volumeId: v.volumeId, total: Number(v.total) || 0, sakura: Number(v.sakura) || 0, gpt: Number(v.gpt) || 0, youdao: Number(v.youdao) || 0, baidu: Number(v.baidu) || 0 })),
      wenkuVolume: first.volumeId || '',
      wenkuTranslator: tr,
      lastReaderKey: ''
    });
    saveShelf();
    toast('已加入书架 · 文库');
    render();
  }
  async function readWenkuVolume(id, vid, translator, title) {
    if (!id || !vid) return;
    showSheet('<h2>准备文库</h2><p class="sheet-sub">正在下载 EPUB 并解析章节；译文引擎不可用时会自动重试其他引擎，仍失败则打开日文原版。</p><div class="comment-loading"><span class="spin"></span> 下载与解析中…</div>');
    const translators = ['sakura', 'gpt', 'youdao', 'baidu'];
    const first = translators.indexOf(translator) >= 0 ? translator : 'sakura';
    const order = [first].concat(translators.filter(t => t !== first));
    const labels = { sakura: 'Sakura', gpt: 'GPT', youdao: '有道', baidu: '百度', original: '日文原版' };
    let meta = null;
    let usedTranslator = first;
    let requestedTr = first;
    let lastErr = null;
    for (const tr of order) {
      try {
        const raw = await invokeLong('wenkuPrepare', id, vid, tr);
        let m = {};
        try { m = JSON.parse(raw); } catch (e) {}
        if (m && m._key) {
          meta = m;
          usedTranslator = m.translator || tr;
          requestedTr = m.requestedTranslator || tr;
          break;
        }
        lastErr = new Error('没有生成缓存');
      } catch (e) {
        lastErr = e;
      }
    }
    if (!meta) {
      closeSheet();
      toast('文库准备失败：' + ((lastErr && lastErr.message) || '译文与日文原版均不可用'));
      return;
    }
    const key = meta._key;
    const entry = shelf.find(x => x.provider === 'wenku' && x.novel === id);
    if (entry) {
      entry.lastReaderKey = key;
      entry.wenkuVolume = vid;
      entry.wenkuTranslator = requestedTr;
      entry.status = 'reading';
      entry.lastReadAt = Date.now();
      saveShelf();
    }
    closeSheet();
    openReader('wenku', id, '0', 0, title || meta.titleZh || '', key);
    if (meta.originalOnly || meta.translated === false) {
      toast('暂无译文，已打开日文原版');
    } else if (usedTranslator !== first) {
      toast('原文引擎不可用，已切换 ' + (labels[usedTranslator] || usedTranslator) + ' 译文');
    }
  }

  /* ------------------------------------------------------------------ *
   *  Search
   * ------------------------------------------------------------------ */
  function initSearch(route) {
    const q = route.query.get('q') || '';
    const p = route.query.get('p') || 'all';
    const tags = (route.query.get('t') || '').split(',').filter(Boolean);
    const sort = parseInt(route.query.get('s') || '0', 10) || 0;
    const type = parseInt(route.query.get('ty') || '0', 10) || 0;
    const translate = parseInt(route.query.get('tr') || '0', 10) || 0;
    const pg = parseInt(route.query.get('pg') || '0', 10) || 0;
    const changed = q !== state.search.q || p !== state.search.provider || tags.join(',') !== state.search.tags.join(',')
      || sort !== state.search.sort || type !== state.search.type || translate !== state.search.translate || pg !== state.search.page;
    if (changed) {
      state.search.q = q;
      state.search.provider = p;
      state.search.tags = tags;
      state.search.sort = sort;
      state.search.type = type;
      state.search.translate = translate;
      state.search.page = pg;
      state.search.pageCount = 1;
      state.search.ran = false;
      state.search.items = [];
      state.search.page = 0;
      state.search.done = false;
      state.search.error = '';
    }
    if ((q || tags.length) && !state.search.ran) {
      runSearch(true, state.search.page || 0);
    }
  }
  function tagPill(t, selected) {
    return '<button class="tag-pill' + (selected ? ' active' : '') + '" data-action="toggle-tag" data-tag="' + esc(t.tag) + '">'
      + esc(t.label) + '</button>';
  }
  function syncSearchUrl() {
    const s = state.search;
    const params = new URLSearchParams();
    if (s.q) params.set('q', s.q);
    params.set('p', s.provider || 'all');
    params.set('s', String(s.sort || 0));
    params.set('ty', String(s.type || 0));
    params.set('tr', String(s.translate || 0));
    if (s.page > 0) params.set('pg', String(s.page));
    if (s.tags.length) params.set('t', s.tags.join(','));
    try { history.replaceState(null, '', '#/search?' + params.toString()); } catch (e) {}
  }
  function tagSection() {
    const s = state.search;
    const selected = s.tags || [];
    const common = COMMON_TAGS.map(t => tagPill(t, selected.indexOf(t.tag) >= 0)).join('');
    const extras = selected.filter(t => !COMMON_TAGS.some(x => x.tag === t))
      .map(t => tagPill({ tag: t, label: tagLabel(t) }, true)).join('');
    return '<div class="tag-search"><div class="tag-search-head"><b>按标签找书</b>'
      + '<button class="link" data-action="open-tag-sheet">全部标签 ' + icon('right') + '</button></div>'
      + '<div class="tag-cloud tag-scroll">' + common + extras + '</div>'
      + (selected.length ? '<div class="tag-selected"><span>已选：' + selected.map(t => esc(tagLabel(t))).join(' + ') + '</span>'
        + '<button data-action="clear-tags">清除</button></div>' : '')
      + '</div>';
  }
  function showSearchFilters() {
    const s = state.search;
    const group = (title, arr, action, cur, keyName) => '<div class="filter-group"><b>' + title + '</b><div class="filter-options">'
      + arr.map(x => '<button class="chip ' + (cur === x[1] ? 'active' : '') + '" data-action="' + action + '" ' + keyName + '="' + x[1] + '">' + x[0] + '</button>').join('')
      + '</div></div>';
    showSheet('<h2>搜索筛选</h2><p class="sheet-sub">选择后自动重新搜索。</p>'
      + group('排序', [['更新', 0], ['点击', 1], ['相关', 2]], 'search-sort', s.sort, 'data-sort')
      + group('类型', [['全部', 0], ['连载中', 1], ['已完结', 2], ['短篇', 3]], 'search-type', s.type, 'data-value')
      + group('译本', [['全部', 0], ['GPT', 1], ['Sakura', 2]], 'search-translate', s.translate, 'data-value')
      + '<div class="sheet-actions"><button class="btn btn-primary btn-block" data-action="close-sheet">完成</button></div>');
  }
  function searchView() {
    const s = state.search;
    const chips = ['all'].concat(PROVIDER_ORDER).concat(['wenku']).map(p =>
      '<button class="chip ' + (s.provider === p ? 'active' : '') + '" data-action="search-provider" data-provider="' + p + '">'
      + (p === 'all' ? '全部书源' : (p === 'wenku' ? '文库' : PROVIDERS[p].label)) + '</button>'
    ).join('');
    const filterCount = (Number(s.sort || 0) ? 1 : 0) + (Number(s.type || 0) ? 1 : 0) + (Number(s.translate || 0) ? 1 : 0);
    const tools = '<div class="search-tools">'
      + '<button class="tool-chip icon-only ' + (filterCount ? 'active' : '') + '" data-action="open-search-filters" aria-label="筛选" title="筛选">' + icon('filter')
      + (filterCount ? '<span class="tool-badge">' + filterCount + '</span>' : '') + '</button>'
      + '<button class="tool-chip icon-only ' + (s.tags.length ? 'active' : '') + '" data-action="open-tag-sheet" aria-label="标签筛选" title="标签筛选">' + icon('tag')
      + (s.tags.length ? '<span class="tool-badge">' + s.tags.length + '</span>' : '') + '</button>'
      + (R18_ENABLED ? ('<button class="tool-chip icon-only ' + (state.r18 ? 'active' : '') + '" data-action="toggle-r18" aria-label="R18 内容" title="R18 内容">' + icon('adult') + '</button>') : '')
      + '</div>';
    const title = s.q || (s.tags.length ? s.tags.map(tagLabel).join(' + ') : '');
    let body = '';
    if (!s.q && !s.tags.length) {
      body = '<div class="card" style="margin-top:8px"><div class="card-title"><b>最近搜索</b><span>' + recent.length + ' 条</span></div>'
        + (recent.length ? '<div class="recent">' + recent.map(q => '<button class="chip" data-action="recent-search" data-q="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div>'
          : '<p style="font-size:12px;color:var(--faint);margin:8px 0 0">还没有搜索记录。试试「恋爱」「异世界」，或点标签筛选。</p>')
        + '</div>';
      if (!recent.length) body += emptyState('search', '找一本想读的书', '支持书名、作者、关键词；标签可多选组合。', '', '');
    } else if (s.loading && s.items.length === 0) {
      body = '<div class="search-meta"><span>正在搜索「' + esc(title) + '」…</span></div>' + skeletonRows(5);
    } else if (s.error && s.items.length === 0) {
      body = errorCard(s.error, 'retry-search');
    } else if (!s.loading && s.items.length === 0) {
      body = emptyState('search', '没有找到结果', '换个关键词或标签，或切换单个书源试试。', '', '');
    } else {
      body = '<div class="search-meta"><span>「' + esc(title) + '」 · ' + s.items.length + ' 个结果</span><span>' + (s.provider === 'all' ? '全部书源' : (s.provider === 'wenku' ? '文库' : PROVIDERS[s.provider].label)) + '</span></div>'
        + '<div class="book-list">' + s.items.map(bookRow).join('') + '</div>';
      if (s.loading) body += '<div class="load-more"><span class="btn btn-sm btn-ghost"><span class="spin"></span> 加载中</span></div>';
      else body += pageNavHtml('search', s.page, s.pageCount);
    }
    const content = topbar({
      back: true, title: '搜索', sub: '', actions: ''
    }) + '<div class="search-head"><div class="search-box">' + icon('search')
      + '<input id="search-input" type="search" placeholder="搜索全站小说、作者或关键词" value="' + esc(s.q) + '" autocomplete="off">'
      + '<button class="go" data-action="submit-search" aria-label="搜索" title="搜索">' + icon('forward') + '</button></div></div>'
      + '<div class="chips search-scope">' + chips + '</div>'
      + tools + tagSection() + body;
    return { html: shell(content, null, 'screen-search'), tab: null };
  }
  function openTagSheet() {
    const s = state.search;
    const groups = TAG_GROUPS.map(g =>
      '<div class="tag-group"><h3>' + esc(g.title) + '</h3><div class="tag-cloud">'
      + g.tags.map(t => tagPill(t, s.tags.indexOf(t.tag) >= 0)).join('') + '</div></div>'
    ).join('');
    showSheet('<h2>全部标签</h2><p class="sheet-sub">点标签筛选，可多选；多个标签为同时满足。再点一次取消。</p>'
      + groups
      + (R18_ENABLED ? '<div class="notice">' + icon('info') + '<span>R18 内容需要原站账号权限，请在网页版登录后查看；进入前会要求确认已满 18 岁。</span></div>' : '<div class="notice">' + icon('info') + '<span>部分内容需要原站账号权限，请在网页版登录后查看。</span></div>')
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="open-web-gate">网页版</button>'
      + '<button class="btn btn-primary" data-action="close-sheet">完成</button></div>');
  }
  function toggleTag(tag, close) {
    const s = state.search;
    if (!tag) return;
    const i = s.tags.indexOf(tag);
    if (i >= 0) s.tags.splice(i, 1); else s.tags.push(tag);
    s.items = []; s.page = 0; s.done = false; s.ran = false; s.error = '';
    const active = s.tags.indexOf(tag) >= 0;
    const pills = document.querySelectorAll('[data-action="toggle-tag"]');
    for (let k = 0; k < pills.length; k++) {
      if (pills[k].getAttribute('data-tag') === tag) pills[k].classList.toggle('active', active);
    }
    syncSearchUrl();
    if (close) closeSheet();
    if (s.q || s.tags.length) runSearch(true); else render();
  }
  async function runSearch(reset, page) {
    const s = state.search;
    const q = String(s.q || '').trim();
    const effective = [q].concat(s.tags.map(t => t + '$')).filter(Boolean).join(' ').trim();
    if (!effective) return;
    const target = typeof page === 'number' ? Math.max(0, page) : (reset ? 0 : s.page + 1);
    if (reset) {
      s.items = []; s.page = 0; s.pageCount = 1; s.done = false; s.error = '';
    }
    s.page = target;
    syncSearchUrl();
    const seq = ++searchSeq;
    s.loading = true;
    s.ran = true;
    if (q) addRecent(q);
    if (state.route.name === 'search') render();
    const list = s.provider === 'all' ? PROVIDER_ORDER : (s.provider === 'wenku' ? [] : [s.provider]);
    const path = p => 'novel?page=' + target + '&pageSize=15&level=' + ((R18_ENABLED && state.r18) ? 2 : 1) + '&provider=' + encodePath(p)
      + '&query=' + encodePath(effective) + '&sort=' + (s.sort || 0)
      + '&type=' + (s.type || 0) + '&translate=' + (s.translate || 0);
    const settled = await Promise.allSettled(list.map(p => apiJson(path(p))));
    if (seq !== searchSeq) return;
    let ok = 0, items = [], pageCount = 1;
    settled.forEach(r => {
      if (r.status === 'fulfilled' && r.value) {
        ok++;
        const arr = Array.isArray(r.value.items) ? r.value.items : [];
        items = items.concat(arr);
        pageCount = Math.max(pageCount, Number(r.value.pageNumber) || 1);
      }
    });
    let localItems = [];
    if (target === 0 && q && (s.provider === 'all' || s.provider === 'wenku')) {
      try { localItems = await searchWenkuIndex(q, 0); } catch (e) { localItems = []; }
      if (seq !== searchSeq) return;
    }
    if (ok === 0 && list.length > 0 && localItems.length === 0) {
      s.error = settled[0] && settled[0].reason ? settled[0].reason.message : '搜索失败';
    } else {
      const seen = new Set();
      items = items.filter(it => {
        if (!R18_ENABLED && isR18Item(it)) return false;
        const k = (it.providerId || '') + '/' + (it.novelId || '');
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (list.length === 0 || s.provider === 'all') items = localItems.concat(items);
      items.sort((a, b) => (b.updateAt || 0) - (a.updateAt || 0));
      if (s.provider === 'all') {
        // keep wenku matches at top
        const wFirst = items.filter(it => it.providerId === 'wenku');
        const rest = items.filter(it => it.providerId !== 'wenku');
        items = wFirst.concat(rest);
      }
      s.items = items;
      s.page = target;
      s.pageCount = list.length === 0 ? 1 : pageCount;
      s.done = list.length === 0 ? true : (target >= pageCount - 1);
      if (localItems.length && list.length > 0) s.done = target >= pageCount - 1;
      s.error = '';
    }
    s.loading = false;
    if (state.route.name === 'search') render();
  }
  function addRecent(q) {
    q = String(q || '').trim();
    if (!q) return;
    recent = [q].concat(recent.filter(x => x !== q)).slice(0, 10);
    saveJSON('nr.recent', recent);
  }

  /* ------------------------------------------------------------------ *
   *  Novel comments (forum external API; read is public, posting is on web)
   * ------------------------------------------------------------------ */
  function commentKey(provider, novel) { return 'web-' + provider + '-' + novel; }
  function commentPath(key, page, size) {
    return 'external/comment/novel/' + encodePath(key) + '?page=' + page + '&page_size=' + size;
  }
  function commentTime(s) {
    const t = Date.parse(String(s || ''));
    if (!isFinite(t)) return '';
    return relTime(Math.floor(t / 1000));
  }
  function commentBody(s) {
    return esc(String(s == null ? '' : s)).replace(/\n/g, '<br>');
  }
  function visibleComments(arr) {
    return (arr || []).filter(c => c && !c.authorBlocked && (c.status == null || c.status === 0));
  }
  function commentHtml(c, compact) {
    const name = c.authorUsername || '匿名';
    const replies = c.replies && Array.isArray(c.replies.items) ? visibleComments(c.replies.items) : [];
    const replyCount = Number(c.replyCount || (c.replies && c.replies.total) || 0);
    const palette = [['#D8E6FF', '#0B2960'], ['#D2ECF9', '#072B3A'], ['#F2DFCE', '#4A2C17'], ['#BEECE2', '#00201B'], ['#FFDCC2', '#462909'], ['#E4E9F2', '#44484F']];
    const col = palette[hashStr(String(name)) % palette.length];
    let replyHtml = '';
    if (replies.length) {
      replyHtml = '<div class="comment-replies">' + replies.slice(0, compact ? 1 : 3).map(r =>
        '<div class="reply-line"><b>' + esc(r.authorUsername || '') + '</b><span>' + commentBody(r.content) + '</span></div>'
      ).join('') + (replyCount > (compact ? 1 : 3) ? '<div class="reply-more">还有 ' + (replyCount - (compact ? 1 : 3)) + ' 条回复</div>' : '') + '</div>';
    } else if (replyCount > 0) {
      replyHtml = '<div class="comment-replies"><div class="reply-more">' + replyCount + ' 条回复</div></div>';
    }
    return '<article class="comment-item' + (compact ? ' compact' : '') + '">'
      + '<div class="avatar" style="background:' + col[0] + ';color:' + col[1] + '">' + esc(String(name).slice(0, 2).toUpperCase()) + '</div>'
      + '<div class="comment-main"><div class="comment-head"><b>' + esc(name) + '</b><span class="comment-time">' + esc(commentTime(c.createdAt)) + '</span></div>'
      + '<div class="comment-content">' + commentBody(c.content) + '</div>' + replyHtml
      + (!compact ? '<div class="comment-actions"><button class="comment-reply-btn" data-action="comment-reply" data-id="' + c.id + '" data-user="' + esc(name) + '" aria-label="回复" title="回复">' + icon('forum') + '</button></div>' : '')
      + '</div></article>';
  }
  function commentPreviewHtml() {
    const b = state.book;
    if (!b) return '';
    const key = commentKey(b._provider, b._novel);
    const p = state.commentPreview;
    if (p.key !== key) return '<div class="comment-loading"><span class="spin"></span> 正在加载书评…</div>';
    if (p.loading) return '<div class="comment-loading"><span class="spin"></span> 正在加载书评…</div>';
    if (p.error) return '<div class="comment-error">' + esc(p.error) + '<button data-action="retry-comment-preview">重试</button></div>';
    if (!p.items.length) return '<div class="comment-empty">还没有书评，去网页版写一条吧。</div>';
    return p.items.slice(0, 2).map(c => commentHtml(c, true)).join('');
  }
  async function loadCommentPreview(force) {
    const b = state.book;
    if (!b) return;
    const key = commentKey(b._provider, b._novel);
    if (!force && state.commentPreview.key === key && state.commentPreview.loaded) return;
    state.commentPreview = { key: key, total: 0, items: [], loading: true, error: '', loaded: false };
    updateCommentPreviewDom();
    try {
      const data = await forumApi(commentPath(key, 1, 4));
      if (state.book !== b) return;
      const items = visibleComments(data.items);
      state.commentPreview = { key: key, total: Number(data.total) || 0, items: items, loading: false, error: '', loaded: true };
    } catch (e) {
      if (state.book !== b) return;
      state.commentPreview = { key: key, total: 0, items: [], loading: false, error: e.message || '书评加载失败', loaded: false };
    }
    updateCommentPreviewDom();
  }
  function updateCommentPreviewDom() {
    const b = state.book;
    if (!b || state.route.name !== 'book') return;
    const key = commentKey(b._provider, b._novel);
    const preview = $('#comment-preview');
    if (preview && state.commentPreview.key === key) preview.innerHTML = commentPreviewHtml();
    const count = $('#comment-count');
    if (count && state.commentPreview.key === key) {
      count.textContent = state.commentPreview.total ? fmtNum(state.commentPreview.total) + ' 条' : (state.commentPreview.loading ? '加载中' : '0 条');
    }
    const more = $('#comment-more');
    if (more) more.textContent = state.commentPreview.total ? ('查看全部 ' + fmtNum(state.commentPreview.total) + ' 条书评') : '查看全部书评';
  }
  function commentComposerHtml() {
    loadAuth();
    if (!state.auth.loggedIn) {
      return '<div class="comment-login-hint">登录原站账号后可直接发表书评<button data-action="open-login">登录</button></div>';
    }
    const reply = state.commentRoot > 0;
    return '<div class="comment-compose"><textarea id="comment-input" rows="2" maxlength="4000" placeholder="'
      + (reply ? '回复 ' + esc(state.commentReplyName || '') + '…' : '写一条书评…') + '"></textarea>'
      + '<div class="compose-row"><span class="compose-hint" id="compose-hint">'
      + (reply ? '回复 ' + esc(state.commentReplyName || '') + ' <button data-action="cancel-reply">取消</button>' : '书评会提交到原站论坛')
      + '</span><button class="compose-send" id="comment-send" data-action="send-comment">发送</button></div></div>';
  }
  function updateComposer() {
    const wrap = $('#comment-compose-wrap');
    if (!wrap) return;
    wrap.innerHTML = commentComposerHtml();
  }
  function commentSheetHtml() {
    return '<h2>书评</h2><p class="sheet-sub"><span id="comment-total">' + (state.comments.total ? fmtNum(state.comments.total) + ' 条' : '') + '</span> · 书评来自原站论坛</p>'
      + '<div id="comment-compose-wrap">' + commentComposerHtml() + '</div>'
      + '<div id="comment-list"></div><div id="comment-footer"></div>';
  }
  async function loadComments(reset, page) {
    const b = state.book;
    if (!b) return;
    const key = commentKey(b._provider, b._novel);
    if (state.comments.key !== key && !reset) return;
    if (state.comments.loading) return;
    if (reset) {
      state.comments.key = key;
      state.comments.items = [];
      state.comments.page = 0;
      state.comments.pages = 1;
      state.comments.total = 0;
      state.comments.error = '';
    }
    const target = Math.max(1, parseInt(page || state.comments.page || 1, 10) || 1);
    state.comments.loading = true;
    state.comments.error = '';
    renderCommentsSheet();
    try {
      const size = 20;
      const data = await forumApi(commentPath(key, target, size));
      const items = visibleComments(data.items);
      const total = Number(data.total) || items.length;
      const pages = Math.max(1, Math.ceil(total / size));
      const safePage = Math.min(target, pages);
      state.comments.items = items;
      state.comments.page = safePage;
      state.comments.pages = pages;
      state.comments.total = total;
      state.comments.error = '';
      if (safePage !== target) {
        state.comments.loading = false;
        loadComments(false, safePage);
        return;
      }
    } catch (e) {
      state.comments.error = e.message || '书评加载失败';
      state.comments.items = [];
    }
    state.comments.loading = false;
    renderCommentsSheet();
  }
  function commentPagerHtml(c) {
    const pages = Math.max(1, Number(c.pages) || 1);
    const page = Math.min(pages, Math.max(1, Number(c.page) || 1));
    if (pages <= 1) return '';
    return '<div class="comment-pager">'
      + '<button class="btn btn-sm btn-ghost" data-action="comment-prev"' + (page <= 1 || c.loading ? ' disabled' : '') + '>上一页</button>'
      + '<span>第 ' + page + ' / ' + pages + ' 页</span>'
      + '<button class="btn btn-sm btn-ghost" data-action="comment-next"' + (page >= pages || c.loading ? ' disabled' : '') + '>下一页</button>'
      + '</div>'
      + '<div class="comment-jump">'
      + '<input id="comment-page-input" type="number" inputmode="numeric" min="1" max="' + pages + '" value="' + page + '" aria-label="评论页码">'
      + '<button class="btn btn-sm btn-ghost" data-action="comment-go"' + (c.loading ? ' disabled' : '') + '>跳转</button>'
      + '</div>';
  }
  function renderCommentsSheet() {
    const list = $('#comment-list');
    if (!list) return;
    const c = state.comments;
    if (c.loading && c.items.length === 0) {
      list.innerHTML = '<div class="comment-loading"><span class="spin"></span> 正在加载书评…</div>';
    } else if (c.error && c.items.length === 0) {
      list.innerHTML = '<div class="comment-error">' + esc(c.error) + '<button data-action="retry-comment-list">重试</button></div>';
    } else if (c.items.length === 0) {
      list.innerHTML = '<div class="comment-empty">还没有书评，去网页版写一条吧。</div>';
    } else {
      list.innerHTML = c.items.map(x => commentHtml(x, false)).join('');
    }
    const totalEl = $('#comment-total');
    if (totalEl) totalEl.textContent = c.total ? fmtNum(c.total) + ' 条' : '';
    const footer = $('#comment-footer');
    if (footer) {
      const b = state.book;
      const url = b ? ('https://books.fishhawk.top/novel/' + encodePath(b._provider) + '/' + encodePath(b._novel)) : 'https://books.fishhawk.top/';
      footer.innerHTML = (c.error && c.items.length ? '<div class="comment-error">' + esc(c.error) + '<button data-action="retry-comment-list">重试</button></div>' : '')
        + commentPagerHtml(c)
        + (c.loading ? '<div class="comment-loading" style="padding:8px"><span class="spin"></span> 加载中…</div>' : '')
        + '<button class="btn btn-ghost btn-block" data-action="comment-web" data-url="' + esc(url) + '">在网页版查看 / 管理书评</button>'
        + '<div class="note" style="text-align:center">书评提交到原站论坛；发布权限和频率由原站账号决定。</div>';
    }
  }

  function openComments() {
    const b = state.book;
    if (!b) return;
    const key = commentKey(b._provider, b._novel);
    state.comments = { key: key, items: [], page: 0, total: state.commentPreview.key === key ? state.commentPreview.total : 0, loading: false, error: '', done: false };
    state.commentRoot = 0;
    state.commentReplyName = '';
    showSheet(commentSheetHtml());
    loadComments(true);
  }

  /* ------------------------------------------------------------------ *
   *  Book detail
   * ------------------------------------------------------------------ */
  function localMetaBook(provider, novelId, key) {
    const raw = sync(() => native && native.meta ? native.meta(key) : '', '');
    let meta = null;
    try { meta = JSON.parse(raw || 'null'); } catch (e) {}
    if (!meta || typeof meta !== 'object') throw new Error(provider === 'local' ? '本地书籍数据缺失，请重新导入' : '本地缓存缺失');
    meta._provider = provider;
    meta._novel = novelId;
    meta._key = key;
    if (!Array.isArray(meta.authors) || !meta.authors.length) {
      const a = String(meta.author || '').trim();
      meta.authors = a ? a.split(/\s*\/\s*/).map(name => ({ name: name || '佚名' })).filter(x => x.name) : [];
    }
    if (!Array.isArray(meta.toc)) meta.toc = [];
    if (!Array.isArray(meta.keywords)) meta.keywords = [];
    if (!Array.isArray(meta.attentions)) meta.attentions = [];
    if (provider === 'local') {
      if (!meta.titleZh) meta.titleZh = meta.titleJp || meta.title || '本地书籍';
      if (!meta.type) meta.type = '本地导入';
      if (!meta.introductionZh) meta.introductionZh = '本地导入书籍，内容保存于本机，可离线阅读。';
    }
    return meta;
  }
  async function loadBook(provider, novelId) {
    if (!provider || !novelId) { navigate('#/home'); return; }
    const isLocal = provider === 'local';
    const key = isLocal ? novelId : nativeKey(provider, novelId);
    if (state.book && state.bookRef && state.bookRef.key === key) {
      if (state.route.name === 'book') { render(); if (!state.bookOffline && !isLocal) loadCommentPreview(); }
      return;
    }
    state.book = null;
    state.bookRef = { provider: provider, novelId: novelId, key: key };
    state.bookLoading = true;
    state.bookOffline = false;
    state.bookError = '';
    state.tocLimit = 120;
    state.tocQuery = '';
    state.tocCollapsed = false;
    state.tocGroupsOpen = {};
    state.dlChoiceSet = false;
    state.dlChoice = 0;
    render();
    if (isLocal) {
      try {
        const data = localMetaBook(provider, novelId, key);
        if (state.bookRef && state.bookRef.key === key) {
          state.book = data;
          state.bookLoading = false;
          state.bookOffline = true;
          if (state.route.name === 'book') render();
        }
      } catch (e) {
        if (state.bookRef && state.bookRef.key === key) {
          state.bookLoading = false;
          state.bookError = e.message || '本地书籍数据缺失，请重新导入';
          if (state.route.name === 'book') render();
        }
      }
      return;
    }
    try {
      const data = await apiJson('novel/' + encodePath(provider) + '/' + encodePath(novelId));
      if (!R18_ENABLED && isR18Item(data)) {
        if (state.bookRef && state.bookRef.key === key) {
          state.bookLoading = false;
          state.bookError = '该作品暂不可用';
          if (state.route.name === 'book') render();
        }
        return;
      }
      data._provider = provider;
      data._novel = novelId;
      data._key = key;
      if (state.bookRef && state.bookRef.key === key) {
        state.book = data;
        state.bookLoading = false;
        state.bookOffline = false;
        try { sessionStorage.setItem('novel:' + key, JSON.stringify(data)); } catch (e) {}
        if (state.route.name === 'book') { render(); loadCommentPreview(); }
      }
    } catch (e) {
      let fallback = null;
      try { fallback = localMetaBook(provider, novelId, key); } catch (ee) {}
      if (state.bookRef && state.bookRef.key === key) {
        if (fallback) {
          state.book = fallback;
          state.bookLoading = false;
          state.bookOffline = true;
          if (state.route.name === 'book') render();
        } else {
          state.bookLoading = false;
          state.bookError = e.message || '加载失败';
          if (state.route.name === 'book') render();
        }
      }
    }
  }
  function bookView() {
    const ref = state.bookRef;
    if (!ref) return { html: shell('<div class="empty">正在返回…</div>', null), tab: null };
    const isLocal = ref.provider === 'local';
    const offline = isLocal || state.bookOffline;
    const backBtn = topbar({
      back: true, title: '作品详情', sub: PROVIDERS[ref.provider] ? PROVIDERS[ref.provider].label : ref.provider,
      actions: isLocal ? '' : '<button class="icon-btn" data-action="share-book" aria-label="分享">' + icon('share') + '</button>'
    });
    if (state.bookLoading) {
      return { html: shell(backBtn + '<div style="display:flex;gap:16px;padding:18px 2px"><div class="skeleton" style="width:108px;height:150px;border-radius:15px;flex:none"></div><div class="sk-lines" style="padding-top:18px"><div class="skeleton" style="height:18px;width:85%"></div><div class="skeleton" style="height:11px;width:55%"></div><div class="skeleton" style="height:11px;width:70%"></div></div></div>' + skeletonRows(4), null), tab: null };
    }
    if (state.bookError || !state.book) {
      return { html: shell(backBtn + errorCard(state.bookError || '作品不存在', 'retry-book'), null), tab: null };
    }
    const b = state.book;
    const key = b._key || ref.key;
    const toc = Array.isArray(b.toc) ? b.toc : [];
    const downloadable = toc.filter(x => x && x.chapterId).length;
    const prog = progress[key];
    let readIndex = -1;
    if (prog) readIndex = toc.findIndex(x => x && x.chapterId === prog.chapterId);
    if (readIndex < 0) readIndex = toc.findIndex(x => x && x.chapterId);
    const readLabel = prog ? '继续阅读' : '开始阅读';
    const inShelf = shelf.some(x => x.key === key);
    const dl = state.downloads.find(x => x.key === key);
    const dlDone = !!(dl && dl.status === 'done');
    const dlLabel = dlDone ? '已下载' : (dl ? '下载中' : '下载');
    const tags = [];
    (b.attentions || []).forEach(a => tags.push('<button class="tag red" data-action="tag-jump" data-tag="' + esc(a) + '">' + esc(a) + '</button>'));
    (b.keywords || []).slice(0, 6).forEach(k => tags.push('<button class="tag" data-action="tag-jump" data-tag="' + esc(k) + '">' + esc(k) + '</button>'));
    tags.push('<span class="tag green">' + (PROVIDERS[ref.provider] ? PROVIDERS[ref.provider].label : ref.provider) + '</span>');
    const author = (b.authors || []).map(a => a && a.name).filter(Boolean).join(' / ') || '佚名';
    const coverTitle = b.titleZh || b.titleJp || '?';
    const heroTags = [];
    heroTags.push('<span class="tag green">' + esc(PROVIDERS[ref.provider] ? PROVIDERS[ref.provider].label : ref.provider) + '</span>');
    (b.attentions || []).forEach(a => heroTags.push('<button class="tag red" data-action="tag-jump" data-tag="' + esc(a) + '">' + esc(a) + '</button>'));
    (b.keywords || []).slice(0, 6).forEach(k => heroTags.push('<button class="tag" data-action="tag-jump" data-tag="' + esc(k) + '">#' + esc(k) + '</button>'));
    const updateText = b.updateAt ? (' · 更新于 ' + relTime(b.updateAt)) : '';
    const hero = '<section class="book-hero">' + coverHtml(coverTitle, { lg: true, cat: (PROVIDERS[ref.provider] || {}).short || ref.provider })
      + '<div class="bh-main"><div class="badges bh-top-tags">' + heroTags.slice(0, 2).join('') + '</div>'
      + '<h1>' + esc(coverTitle) + '</h1>'
      + (b.titleJp && b.titleZh ? '<p class="jp-title">' + esc(b.titleJp) + '</p>' : '')
      + '<div class="author"><span>作者：</span><b>' + esc(author) + '</b></div>'
      + '<div class="bh-meta">' + (isLocal ? ('本地导入 · ' + fmtNum(toc.length) + ' 章') : ('全文 ' + fmtNum(b.totalCharacters) + ' 字' + updateText)) + (state.bookOffline && !isLocal ? ' · 离线数据' : '') + '</div>'
      + '<div class="badges bh-keyword-tags">' + heroTags.slice(2).join('') + '</div></div></section>';
    const stats = isLocal
      ? '<div class="stats-grid"><div><b>' + fmtNum(toc.length) + '</b><span>章节</span></div><div><b>本地</b><span>来源</span></div><div><b>离线</b><span>可读</span></div><div><b>已导入</b><span>状态</span></div></div>'
      : '<div class="stats-grid">'
      + '<div><b>' + fmtNum(toc.length) + '</b><span>章节</span></div>'
      + '<div><b>' + fmtNum(b.totalCharacters) + '</b><span>字数</span></div>'
      + '<div><b>' + fmtNum(b.points) + '</b><span>热度</span></div>'
      + '<div><b>' + fmtNum(Math.max(b.sakura || 0, b.gpt || 0, b.youdao || 0)) + '</b><span>已译</span></div></div>';
    const readPct = prog && typeof prog.percent === 'number' ? ' · ' + Math.round(Math.max(0, Math.min(1, prog.percent)) * 100) + '%' : '';
    const actions = '<div class="detail-cta">'
      + '<button class="btn btn-primary btn-block" data-action="read" data-index="' + readIndex + '">' + icon('play') + readLabel + readPct + '</button>'
      + '</div>'
      + '<div class="action-row detail-secondary">'
      + '<button class="btn btn-ghost icon-round" data-action="toggle-shelf" aria-label="' + (inShelf ? '已在书架' : '加入书架') + '" title="' + (inShelf ? '已在书架' : '加入书架') + '">' + icon(inShelf ? 'bookmarkFill' : 'bookmark') + '</button>'
      + (isLocal ? '' : '<button class="btn btn-ghost icon-round" data-action="' + (dlDone ? 'read-dl' : 'download-sheet') + '" data-key="' + esc(key) + '" aria-label="' + dlLabel + '" title="' + dlLabel + '">' + icon(dlDone ? 'play' : 'download') + '</button>')
      + '</div>';
    const intro = b.introductionZh || b.introductionJp || (isLocal ? '本地导入书籍，内容保存于本机，可离线阅读。' : '暂无简介。');
    const introCard = '<div class="card"><div class="card-title"><b>简介</b><span>' + esc(b.type || '') + '</span></div>'
      + '<div class="intro" id="intro-text">' + esc(intro) + '</div>'
      + '<button class="intro-toggle" data-action="intro-toggle" aria-label="展开全部简介" title="展开全部">' + icon('down') + '</button></div>';
    const commentCard = isLocal ? '' : (state.bookOffline
      ? '<div class="card" id="comment-card"><div class="card-title"><b>书评</b><span>离线</span></div><div class="comment-empty">当前显示本地缓存，联网后重试可查看书评。</div></div>'
      : '<div class="card" id="comment-card"><div class="card-title"><b>书评</b><span id="comment-count">'
        + (state.commentPreview.key === key && state.commentPreview.total ? fmtNum(state.commentPreview.total) + ' 条' : '')
        + '</span></div><div id="comment-preview">' + commentPreviewHtml() + '</div>'
        + '<button class="btn btn-ghost btn-block" id="comment-more" data-action="open-comments" style="margin-top:10px">'
        + (state.commentPreview.key === key && state.commentPreview.total ? '查看全部 ' + fmtNum(state.commentPreview.total) + ' 条书评' : '查看全部书评')
        + '</button></div>');
    const curToc = prog ? toc.find(x => x && x.chapterId === prog.chapterId) : null;
    const firstToc = toc.find(x => x && x.chapterId);
    const collapsedHint = state.tocCollapsed
      ? '<button class="toc-collapsed" data-action="toc-toggle">'
        + '<span>' + esc((prog && prog.title) || (curToc && curToc.titleZh) || (firstToc && (firstToc.titleZh || firstToc.titleJp)) || '点击展开目录') + '</span>'
        + '<b>展开目录 ' + icon('down') + '</b></button>'
      : '';
    const tocHtml = '<div class="card toc-card' + (state.tocCollapsed ? ' collapsed' : '') + '">'
      + '<div class="card-title toc-head"><b>目录</b><span>' + downloadable + ' / ' + toc.length + ' 章可读</span>'
      + '<button class="icon-btn toc-fold" data-action="toc-toggle" aria-label="' + (state.tocCollapsed ? '展开目录' : '折叠目录') + '">' + icon(state.tocCollapsed ? 'down' : 'up') + '</button></div>'
      + collapsedHint
      + (state.tocCollapsed ? '' : '<div class="toc-tools"><input id="toc-search" placeholder="在目录中查找…" value="' + esc(state.tocQuery) + '"></div>'
      + '<div class="toc-list" id="toc-list">' + tocListHtml() + '</div>')
      + '</div>';
    return { html: shell(backBtn + '<div class="fade-in">' + hero + stats + actions + introCard + commentCard + tocHtml + '</div>', null), tab: null };
  }
  function filteredToc() {
    const b = state.book;
    if (!b || !Array.isArray(b.toc)) return [];
    const q = state.tocQuery.trim().toLowerCase();
    const out = [];
    b.toc.forEach((item, i) => {
      if (!item) return;
      if (q) {
        const hay = ((item.titleZh || '') + ' ' + (item.titleJp || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return;
      }
      out.push({ item: item, index: i });
    });
    return out;
  }
  function tocGroups() {
    const b = state.book;
    if (!b || !Array.isArray(b.toc)) return [];
    const groups = [];
    let cur = null;
    const volRe = /^(第[0-9一二三四五六七八九十百千零〇两]+[卷部册卷]|卷[0-9一二三四五六七八九十]+|[0-9]+[卷册]|Volume\s*\d+|本篇|本編|番外|短篇集?|后日谈|後日談)/i;
    b.toc.forEach((item, index) => {
      if (!item) return;
      const title = String(item.titleZh || item.titleJp || '').trim();
      const isVolTitle = volRe.test(title);
      const isMarker = !item.chapterId && title.length > 0 && title.length <= 18;
      if (isVolTitle || isMarker) {
        cur = { title: title || '正文', index: index, items: [], marker: !item.chapterId };
        groups.push(cur);
        if (!item.chapterId) return;
      }
      if (!cur) { cur = { title: '正文', index: index, items: [], marker: false }; groups.push(cur); }
      cur.items.push({ item: item, index: index });
    });
    return groups.filter(g => g.items.length);
  }
  function tocItemsHtml(items) {
    const b = state.book;
    const prog = progress[b._key];
    return items.map(x => {
      const item = x.item;
      const enabled = !!item.chapterId;
      const current = prog && prog.chapterId === item.chapterId;
      return '<button class="toc-item' + (enabled ? '' : ' disabled') + (current ? ' current' : '') + '" data-action="chapter" data-index="' + x.index + '">'
        + '<span class="idx">' + (x.index + 1) + '</span>'
        + '<span class="tt">' + esc(item.titleZh || item.titleJp || ('第 ' + (x.index + 1) + ' 章'))
        + (item.titleZh && item.titleJp ? '<small>' + esc(item.titleJp) + '</small>' : '') + '</span>'
        + '<span class="dot' + (enabled ? ' on' : '') + '"></span></button>';
    }).join('');
  }
  function tocListHtml() {
    const b = state.book;
    if (!b) return '';
    const all = filteredToc();
    if (!all.length) return '<div class="toc-empty">没有匹配的章节</div>';
    if (state.tocQuery.trim()) {
      const shown = all.slice(0, state.tocLimit);
      return tocItemsHtml(shown) + (all.length > shown.length ? '<button class="toc-more" data-action="toc-more">显示更多（' + (all.length - shown.length) + '）</button>' : '');
    }
    const groups = tocGroups();
    if (groups.length <= 1) {
      const shown = all.slice(0, state.tocLimit);
      return tocItemsHtml(shown) + (all.length > shown.length ? '<button class="toc-more" data-action="toc-more">显示更多（' + (all.length - shown.length) + '）</button>' : '');
    }
    const prog = progress[b._key];
    let html = '';
    groups.forEach((g, gi) => {
      const hasCurrent = prog && g.items.some(x => x.item.chapterId === prog.chapterId);
      const open = state.tocGroupsOpen[gi] != null ? state.tocGroupsOpen[gi] : (hasCurrent || gi === 0);
      const readable = g.items.filter(x => x.item.chapterId).length;
      html += '<div class="toc-group' + (open ? ' open' : '') + '">'
        + '<button class="toc-group-head" data-action="toc-group-toggle" data-group="' + gi + '">'
        + '<span class="tgroup-title">' + esc(g.title) + '</span>'
        + '<span class="tgroup-count">' + readable + ' 章</span>'
        + icon(open ? 'up' : 'down') + '</button>'
        + (open ? '<div class="toc-group-body">' + tocItemsHtml(g.items) + '</div>' : '')
        + '</div>';
    });
    return html;
  }
  function downloadSheet() {
    const b = state.book;
    if (!b) return;
    const key = b._key;
    const dl = state.downloads.find(x => x.key === key);
    const downloadable = (b.toc || []).filter(x => x && x.chapterId).length;
    const opts = [
      { limit: 50, title: '前 50 章', desc: '先下载一卷左右，适合试读' },
      { limit: 200, title: '前 200 章', desc: '缓存一大段，占用更少空间' },
      { limit: 0, title: '全部 ' + downloadable + ' 章', desc: '整本离线，章节多时耗时较久' }
    ];
    if (!state.dlChoiceSet) {
      state.dlChoice = dl && dl.limit ? dl.limit : 0;
      state.dlChoiceSet = true;
    }
    const current = state.dlChoice;
    const optHtml = opts.map(o => '<button class="opt ' + (current === o.limit ? 'active' : '') + '" data-action="dl-choice" data-limit="' + o.limit + '">'
      + '<span class="radio"></span><span><b>' + o.title + '</b><span>' + o.desc + '</span></span></button>').join('');
    const status = dl ? '<div class="notice">' + icon('download') + '<span>已有下载任务：' + esc(dl.titleZh || dl.titleJp || '') + ' · ' + (dl.done || 0) + ' / ' + (dl.target || dl.downloadable || downloadable) + ' 章。继续下载会自动补齐缺失章节。</span></div>' : '';
    const rangeStart = dl && dl.rangeStart > 1 ? dl.rangeStart : '';
    const rangeEnd = dl && dl.rangeEnd > 0 && dl.rangeEnd < downloadable ? dl.rangeEnd : '';
    const rangeHtml = '<div class="field-row" style="margin-top:10px"><div class="field"><label>自定义起始章（可选）</label><input id="dl-start" inputmode="numeric" placeholder="第几章" value="' + esc(rangeStart) + '"></div>'
      + '<div class="field"><label>结束章（可选）</label><input id="dl-end" inputmode="numeric" placeholder="留空到末章" value="' + esc(rangeEnd) + '"></div></div>'
      + '<div class="note">填写自定义范围会忽略上面的前 50/200/全部；留空则按上面选择。</div>';
    const wifiHtml = '<label class="check-row" style="margin-top:10px"><input type="checkbox" id="wifi-only" ' + (settings.wifiOnly !== false ? 'checked' : '') + '><span>仅 Wi-Fi 下载，避免用移动数据</span></label>';
    showSheet('<h2>下载到本地</h2><p class="sheet-sub">只下载站点已有译文的章节。下载在后台进行，可在「下载」页查看进度。</p>'
      + '<div class="opt-list">' + optHtml + '</div>' + rangeHtml + wifiHtml + status
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button class="btn btn-primary" data-action="download-start">' + icon('download') + '开始下载</button></div>');
  }
  function openReader(provider, novelId, chapterId, index, title, key) {
    key = key || (provider === 'local' ? novelId : nativeKey(provider, novelId));
    if (state.book && state.book._key === key) {
      try { sessionStorage.setItem('novel:' + key, JSON.stringify(state.book)); } catch (e) {}
    }
    const qs = new URLSearchParams({
      provider: provider, novel: novelId, chapter: chapterId || '',
      key: key, index: String(index == null ? 0 : index), title: title || ''
    });
    location.href = 'reader.html?' + qs.toString();
  }
  function openFromProgress(p) {
    if (!p || !p.provider || !p.novel || !p.chapterId) { toast('进度信息不完整'); return; }
    openReader(p.provider, p.novel, p.chapterId, p.index || 0, p.title || '', p.key);
  }
  const SHELF_STATUS = {
    reading: { label: '在读', cls: 'reading' },
    read: { label: '已读', cls: 'read' },
  };
  function normalizeShelf() {
    if (!Array.isArray(categories)) categories = [];
    if (!categories.length) categories = ['Web', '文库'];
    if (categories.indexOf('Web') < 0) categories.unshift('Web');
    if (categories.indexOf('文库') < 0) categories.push('文库');
    categories = categories.filter((c, i) => c && c !== '未分类' && categories.indexOf(c) === i);
    shelf = (shelf || []).filter(x => x && x.key).map(x => {
      if (!x.status || !SHELF_STATUS[x.status]) x.status = 'reading';
      if (x.provider === 'wenku') x.category = '文库';
      else if (x.provider === 'local') { if (!x.category) x.category = '本地导入'; }
      else if (!x.category || x.category === '未分类' || x.category === '文库' || x.category === '轻小说' || x.category === '轻文学' || x.category === '文学' || x.category === '非小说' || /^R18/i.test(x.category)) x.category = 'Web';
      if (!Array.isArray(x.tags)) x.tags = [];
      if (x.subscribe == null) x.subscribe = true;
      x.autoDownload = !!x.autoDownload;
      x.newChapters = Number(x.newChapters || 0);
      x.total = Number(x.total || 0);
      x.addedAt = Number(x.addedAt || Date.now());
      x.updateAt = Number(x.updateAt || 0);
      return x;
    });
  }
  function saveShelf() { saveJSON('nr.shelf', shelf); saveJSON('nr.categories', categories); }
  function shelfFiltered() {
    const f = state.shelfFilter || {};
    const q = String(f.q || '').trim().toLowerCase();
    let list = shelf.slice();
    if (q) list = list.filter(x => [x.title, x.titleJp, x.author, (x.tags || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0);
    if (f.status && f.status !== 'all') list = list.filter(x => x.status === f.status);
    if (f.cat && f.cat !== 'all') list = list.filter(x => x.category === f.cat);
    if (f.tag && f.tag !== 'all') list = list.filter(x => (x.tags || []).indexOf(f.tag) >= 0);
    const sort = f.sort || 'recent';
    list.sort((a, b) => {
      if (sort === 'author') return String(a.author || '').localeCompare(String(b.author || ''), 'zh');
      if (sort === 'updated') return (b.updateAt || 0) - (a.updateAt || 0);
      if (sort === 'added') return (b.addedAt || 0) - (a.addedAt || 0);
      if (sort === 'title') return String(a.title || '').localeCompare(String(b.title || ''), 'zh');
      return (b.lastReadAt || 0) - (a.lastReadAt || 0) || (b.addedAt || 0) - (a.addedAt || 0);
    });
    return list;
  }
  function shelfStatusChip(item) {
    const st = SHELF_STATUS[item.status] || SHELF_STATUS.reading;
    return '<span class="shelf-pill ' + st.cls + '">' + st.label + '</span>';
  }
  function shelfAllTags() {
    const set = {};
    shelf.forEach(x => (x.tags || []).forEach(t => { if (t) set[t] = 1; }));
    return Object.keys(set).sort();
  }
  function shelfCardHtml(item) {
    const p = shelfItemProgress(item);
    const pct = Math.max(0, Math.min(100, Math.round((p.percent || 0) * 100)));
    const last = p.title || '尚未开始阅读';
    const when = p.updatedAt ? relTime(Math.floor(p.updatedAt / 1000)) : relTime(Math.floor((item.addedAt || 0) / 1000));
    const selected = state.shelfSelected.has(item.key);
    const checkbox = state.shelfManage ? '<button class="shelf-check ' + (selected ? 'on' : '') + '" data-action="shelf-select" data-key="' + esc(item.key) + '" aria-label="选择">' + (selected ? icon('check') : '') + '</button>' : '';
    const update = item.newChapters > 0 ? '<span class="shelf-new">+' + item.newChapters + ' 章</span>' : '';
    const sub = item.subscribe ? '<span class="shelf-sub">订阅中</span>' : '<span class="shelf-sub off">已暂停</span>';
    return '<div class="shelf-card ' + (selected ? 'selected' : '') + '" data-action="shelf-card" data-key="' + esc(item.key) + '">'
      + checkbox
      + '<div class="shelf-cover">' + coverHtml(item.title, { cat: (PROVIDERS[item.provider] || {}).short || '', cover: item.cover || '' }) + '</div>'
      + '<div class="shelf-main"><div class="shelf-title-row"><h3>' + esc(item.title) + '</h3>' + update + '</div>'
      + '<div class="shelf-badges">' + shelfStatusChip(item) + '<span class="shelf-cat">' + esc(item.category || '未分类') + '</span>' + sub
      + (item.tags || []).slice(0, 2).map(t => '<span class="shelf-tag">#' + esc(t) + '</span>').join('') + '</div>'
      + '<div class="last">' + esc(last) + '</div>'
      + '<div class="progress"><i style="width:' + pct + '%"></i></div>'
      + '<div class="shelf-meta"><span>' + pct + '% · ' + esc(item.author || '') + '</span><span>' + when + '</span></div>'
      + '<div class="shelf-actions">'
      + '<button class="btn btn-sm btn-primary icon-round" data-action="shelf-read" data-key="' + esc(item.key) + '" aria-label="' + (p.chapterId ? '继续阅读' : '开始阅读') + '《' + esc(item.title) + '》" title="' + (p.chapterId ? '继续阅读' : '开始阅读') + '">' + icon('play') + '</button>'
      + '<button class="btn btn-sm btn-ghost icon-round" data-action="shelf-open" data-key="' + esc(item.key) + '" aria-label="《' + esc(item.title) + '》作品详情" title="作品详情">' + icon('info') + '</button>'
      + '<button class="btn btn-sm btn-ghost icon-round" data-action="shelf-edit" data-key="' + esc(item.key) + '" aria-label="管理《' + esc(item.title) + '》" title="管理收藏">' + icon('edit') + '</button>'
      + '</div></div></div>';
  }
  function shelfTileHtml(item) {
    const p = shelfItemProgress(item);
    const pct = Math.max(0, Math.min(100, Math.round((p.percent || 0) * 100)));
    const update = item.newChapters > 0 ? '<span class="shelf-tile-badge">+' + item.newChapters + '</span>' : '';
    return '<button class="shelf-tile" data-action="shelf-read" data-key="' + esc(item.key) + '">'
      + '<div class="shelf-tile-cover">' + coverHtml(item.title, { cat: (PROVIDERS[item.provider] || {}).short || '', cover: item.cover || '' }) + update + '</div>'
      + '<b>' + esc(item.title) + '</b>'
      + '<div class="shelf-tile-meta"><span>' + pct + '%</span><span>' + esc(item.author || '') + '</span></div>'
      + '<div class="shelf-tile-progress"><i style="width:' + pct + '%"></i></div>'
      + '</button>';
  }
  /* ---- 3D spine bookshelf (ported from Wenku8 open-source 3D geometry & snap physics) ---- */
  const SPINE3D = {
    DEPTH_X: 0.66, DEPTH_Y: -0.30, SPINE_SLOPE_Y: 0.10,
    ROW_STEP: 2.5, ROW_CURVE: 0.45, EXTRACTION_RADIUS: 1.48,
    LIFT_HEIGHT_FRACTION: 0.56, PULL_COVER_FRACTION: 0.84,
    DRAG_RATE: 4.4, MIN_RUNWAY_RATE: 12.0, MIN_FLING_VELOCITY: 120
  };
  const spine3d = { focus: 0, target: 0, raf: 0, animating: false, metrics: null, poses: [], els: [], lastInfoIdx: -1 };
  function spine3dPad(n) { return String(n).padStart(2, '0'); }
  function spine3dMetrics(stage) {
    const availableWidth = Math.max(240, stage.clientWidth || 360);
    const availableHeight = 420;
    const stageWidth = Math.max(240, Math.min(540, availableWidth));
    const heightScale = availableHeight < 480 ? Math.max(0.62, Math.min(1, (availableHeight - 56) / 420)) : 1;
    const spineWidth = Math.max(14, Math.min(19, stageWidth * 0.045));
    const gap = Math.max(9, Math.min(12, stageWidth * 0.028));
    const pitch = spineWidth + gap;
    const coverWidth = Math.max(72, Math.min(130, Math.max(88, stageWidth * 0.32)) * heightScale);
    const bodyHeight = Math.max(116, Math.min(212, Math.max(50, coverWidth - 20) * 166 / 118 + 54 * heightScale));
    const footprint = spineWidth + coverWidth * SPINE3D.DEPTH_X;
    const pullDistance = coverWidth * SPINE3D.PULL_COVER_FRACTION;
    const baseY = -coverWidth * SPINE3D.DEPTH_Y + bodyHeight * SPINE3D.LIFT_HEIGHT_FRACTION + 10 * heightScale;
    const stageHeight = baseY + bodyHeight + 32 * heightScale;
    const maxSideSlots = Math.ceil((stageWidth / 2 + footprint + pullDistance * SPINE3D.DEPTH_X) / pitch) + 2;
    return { stageWidth, stageHeight, spineWidth, pitch, coverWidth, bodyHeight, footprint, pullDistance, baseY, maxSideSlots };
  }
  function spine3dWeight(delta) {
    const d = Math.abs(delta);
    if (d >= SPINE3D.EXTRACTION_RADIUS) return 0;
    const c = Math.cos((d / SPINE3D.EXTRACTION_RADIUS) * (Math.PI / 2));
    return c * c;
  }
  function spine3dRailY(delta) {
    const c = Math.max(-7, Math.min(7, delta));
    return c * SPINE3D.ROW_STEP + c * c * SPINE3D.ROW_CURVE;
  }
  function spine3dPose(index, focus, m) {
    const delta = index - focus;
    const weight = spine3dWeight(delta);
    const pull = m.pullDistance * weight * (1.24 - 0.24 * weight);
    const lift = weight * weight * (3 - 2 * weight);
    const railY = spine3dRailY(delta);
    const anchorCenterX = m.stageWidth / 2 - m.footprint / 2 + m.pullDistance * SPINE3D.DEPTH_X;
    const slotBaseX = anchorCenterX + delta * m.pitch;
    const originX = slotBaseX - pull * SPINE3D.DEPTH_X;
    const originY = m.baseY - pull * SPINE3D.DEPTH_Y - m.bodyHeight * SPINE3D.LIFT_HEIGHT_FRACTION * lift + railY;
    const spineSlopeDy = m.spineWidth * SPINE3D.SPINE_SLOPE_Y;
    const depthDx = m.coverWidth * SPINE3D.DEPTH_X;
    const depthDy = m.coverWidth * SPINE3D.DEPTH_Y;
    const p0 = { x: originX, y: originY };
    const p1 = { x: originX + m.spineWidth, y: originY + spineSlopeDy };
    const p2 = { x: p1.x + depthDx, y: p1.y + depthDy };
    const p3 = { x: p0.x + depthDx, y: p0.y + depthDy };
    const b0 = { x: p0.x, y: p0.y + m.bodyHeight };
    const b1 = { x: p1.x, y: p1.y + m.bodyHeight };
    const b2 = { x: p2.x, y: p2.y + m.bodyHeight };
    return {
      index, delta, weight, origin: p0, slotBaseX,
      spineQuad: [p0, p1, b1, b0],
      coverQuad: [p1, p2, b2, b1],
      topCapQuad: [p0, p1, p2, p3],
      bounds: { left: p0.x, top: p3.y, right: p2.x, bottom: b1.y }
    };
  }
  function spine3dVisiblePoses(count, focus, m) {
    if (!count) return [];
    const center = Math.max(0, Math.min(count - 1, Math.round(focus)));
    const first = Math.max(0, center - m.maxSideSlots);
    const last = Math.min(count - 1, center + m.maxSideSlots);
    const out = [];
    for (let i = first; i <= last; i++) {
      const pose = spine3dPose(i, focus, m);
      if (pose.bounds.right >= -2 && pose.bounds.left <= m.stageWidth + 2) out.push(pose);
    }
    return out;
  }
  function spine3dInQuad(pt, quad) {
    if (!quad || quad.length !== 4) return false;
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = quad[i], b = quad[(i + 1) % 4];
      const cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x);
      if (Math.abs(cross) < 1e-4) continue;
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s; else if (s !== sign) return false;
    }
    return true;
  }
  function spine3dHitTest(pt, poses) {
    for (let i = poses.length - 1; i >= 0; i--) {
      const p = poses[i];
      if (pt.x < p.bounds.left || pt.x > p.bounds.right || pt.y < p.bounds.top || pt.y > p.bounds.bottom) continue;
      if (spine3dInQuad(pt, p.spineQuad) || spine3dInQuad(pt, p.coverQuad) || spine3dInQuad(pt, p.topCapQuad)) return p.index;
    }
    return null;
  }
  function spine3dFlingTarget(cur, velocityPxPerSec, pitch, count) {
    if (count <= 1) return 0;
    if (!pitch || pitch <= 0) return Math.max(0, Math.min(count - 1, Math.round(cur)));
    const indexVelocity = -velocityPxPerSec / pitch;
    const absSpeed = Math.abs(velocityPxPerSec);
    const directional = absSpeed >= SPINE3D.MIN_FLING_VELOCITY;
    let raw;
    if (!directional) {
      raw = Math.round(cur);
    } else {
      const projected = cur + indexVelocity / SPINE3D.DRAG_RATE;
      let candidate = Math.round(projected);
      const minRunway = Math.abs(indexVelocity) / SPINE3D.MIN_RUNWAY_RATE;
      const dir = indexVelocity > 0 ? 1 : -1;
      if ((candidate - cur) * dir < minRunway) {
        const runway = cur + indexVelocity / SPINE3D.MIN_RUNWAY_RATE;
        candidate = dir > 0 ? Math.ceil(runway) : Math.floor(runway);
      }
      const curRounded = Math.round(cur);
      if (candidate === curRounded) candidate = curRounded + dir;
      raw = candidate;
    }
    return Math.max(0, Math.min(count - 1, raw));
  }
  function spine3dProgress(item) {
    const p = shelfItemProgress(item);
    return Math.max(0, Math.min(100, Math.round((p.percent || 0) * 100)));
  }
  function spine3dInfoHtml(list, idx) {
    const cur = list[idx];
    if (!cur) return '';
    const p = progress[cur.key] || {};
    const pct = spine3dProgress(cur);
    return '<div class="spine-info-text"><b>' + esc(cur.title) + '</b><span>' + esc(cur.author || '未知作者') + ' · ' + pct + '%</span></div>'
      + '<div class="spine-actions">'
      + '<button class="btn btn-primary icon-round" data-action="shelf-read" data-key="' + esc(cur.key) + '" aria-label="' + (p.chapterId ? '继续阅读' : '开始阅读') + '" title="' + (p.chapterId ? '继续阅读' : '开始阅读') + '">' + icon('play') + '</button>'
      + '<button class="btn btn-ghost icon-round" data-action="shelf-open" data-key="' + esc(cur.key) + '" aria-label="作品详情" title="作品详情">' + icon('info') + '</button>'
      + '</div>';
  }
  function shelfSpineHtml(list) {
    if (!list.length) return '<div class="empty small">没有符合条件的书</div>';
    const n = list.length;
    const idx = ((Number(state.shelfSpine) || 0) % n + n) % n;
    state.shelfSpine = idx;
    spine3d.focus = idx;
    spine3d.target = idx;
    spine3d.lastInfoIdx = -1;
    const books = list.map((item, i) => {
      const pal = PALETTES[hashStr(item.title) % PALETTES.length];
      return '<div class="iso-book" data-index="' + i + '" style="--ca:' + pal[0] + ';--cb:' + pal[1] + '">'
        + '<div class="iso-floor"></div>'
        + '<div class="iso-cover">' + coverHtml(item.title, { cat: (PROVIDERS[item.provider] || {}).short || '', cover: item.cover || '' }) + '</div>'
        + '<div class="iso-top"></div>'
        + '<div class="iso-spine"><span class="iso-num">' + spine3dPad(i + 1) + '</span><span class="iso-title">' + esc(String(item.title || '').slice(0, 16)) + '</span><span class="iso-dot"></span></div>'
        + '</div>';
    }).join('');
    return '<div class="iso-stage" id="iso-stage">'
      + '<div class="iso-books" id="iso-books">' + books + '</div>'
      + '</div>'
      + '<div class="spine-info" id="spine-info">' + spine3dInfoHtml(list, idx) + '</div>'
      + '<div class="spine-controls">'
      + '<button class="spine-nav" data-action="shelf-spine-prev" aria-label="上一本">' + icon('back') + '</button>'
      + '<input id="spine-range" type="range" min="0" max="' + (n - 1) + '" step="0.01" value="' + idx + '" aria-label="选择书籍">'
      + '<button class="spine-nav" data-action="shelf-spine-next" aria-label="下一本">' + icon('right') + '</button>'
      + '<span class="spine-counter" id="spine-counter">' + spine3dPad(idx + 1) + ' / ' + spine3dPad(n) + '</span>'
      + '</div>';
  }
  function updateSpineInfo(idx) {
    const list = shelfFiltered();
    if (!list[idx]) return;
    state.shelfSpine = idx;
    const info = $('#spine-info');
    if (info) info.innerHTML = spine3dInfoHtml(list, idx);
    const counter = $('#spine-counter');
    if (counter) counter.textContent = spine3dPad(idx + 1) + ' / ' + spine3dPad(list.length);
  }
  function spine3dRender() {
    const stage = $('#iso-stage');
    const m = spine3d.metrics;
    if (!stage || !m || !spine3d.els.length) return;
    const focus = spine3d.focus;
    const poses = spine3dVisiblePoses(spine3d.els.length, focus, m);
    spine3d.poses = poses;
    const byIdx = {};
    for (let i = 0; i < poses.length; i++) byIdx[poses[i].index] = poses[i];
    const topDy = m.coverWidth * SPINE3D.DEPTH_Y;
    for (let i = 0; i < spine3d.els.length; i++) {
      const el = spine3d.els[i];
      const p = byIdx[i];
      if (!p) { if (el.style.display !== 'none') el.style.display = 'none'; continue; }
      if (el.style.display === 'none') el.style.display = '';
      if (el._spine) el._spine.style.transform = 'matrix(1,0.10,0,1,' + p.origin.x.toFixed(2) + ',' + p.origin.y.toFixed(2) + ')';
      if (el._cover) {
        const p1 = p.spineQuad[1];
        el._cover.style.transform = 'matrix(0.66,-0.30,0,1,' + p1.x.toFixed(2) + ',' + p1.y.toFixed(2) + ')';
      }
      if (el._top) el._top.style.transform = 'translate(' + p.origin.x.toFixed(2) + 'px,' + (p.origin.y + topDy).toFixed(2) + 'px)';
      if (el._floor) el._floor.style.transform = 'translate(' + (p.origin.x - 6).toFixed(2) + 'px,' + (m.baseY + m.bodyHeight + spine3dRailY(p.delta)).toFixed(2) + 'px)';
    }
    const idx = Math.max(0, Math.min(spine3d.els.length - 1, Math.round(focus)));
    if (idx !== spine3d.lastInfoIdx) {
      spine3d.lastInfoIdx = idx;
      updateSpineInfo(idx);
    }
    const range = $('#spine-range');
    if (range) range.value = String(focus);
  }
  function spine3dStopAnim() {
    if (spine3d.raf) { cancelAnimationFrame(spine3d.raf); spine3d.raf = 0; }
    spine3d.animating = false;
  }
  function spine3dSpringTo(target) {
    const list = shelfFiltered();
    if (!list.length) return;
    target = Math.max(0, Math.min(list.length - 1, Number(target) || 0));
    spine3dStopAnim();
    const stiffness = 150;
    const damping = 2 * Math.sqrt(stiffness);
    let f = spine3d.focus;
    let v = 0;
    let last = performance.now();
    spine3d.animating = true;
    function step(now) {
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      const a = -stiffness * (f - target) - damping * v;
      v += a * dt;
      f += v * dt;
      if (Math.abs(f - target) < 0.002 && Math.abs(v) < 0.02) {
        spine3d.focus = target;
        spine3d.raf = 0;
        spine3d.animating = false;
        spine3dRender();
        return;
      }
      spine3d.focus = f;
      spine3dRender();
      spine3d.raf = requestAnimationFrame(step);
    }
    spine3d.raf = requestAnimationFrame(step);
  }
  function spine3dStep(delta) {
    const list = shelfFiltered();
    if (!list.length) return;
    const cur = Math.round(spine3d.focus);
    spine3dSpringTo(Math.max(0, Math.min(list.length - 1, cur + delta)));
  }
  function attachSpinePointer(stage) {
    if (stage.__spinePointer) return;
    stage.__spinePointer = true;
    let pointerId = null, startX = 0, startY = 0, startFocus = 0, dragging = false, samples = [];
    const pitch = () => (spine3d.metrics ? spine3d.metrics.pitch : 28);
    stage.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) return;
      spine3dStopAnim();
      pointerId = e.pointerId;
      startX = e.clientX; startY = e.clientY;
      startFocus = spine3d.focus;
      dragging = false;
      samples = [{ t: performance.now(), x: e.clientX }];
      try { stage.setPointerCapture(pointerId); } catch (err) {}
    });
    stage.addEventListener('pointermove', function (e) {
      if (pointerId == null || e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragging && Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) dragging = true;
      if (!dragging) return;
      const list = shelfFiltered();
      if (!list.length) return;
      const next = Math.max(0, Math.min(list.length - 1, startFocus - dx / pitch()));
      spine3d.focus = next;
      spine3dRender();
      samples.push({ t: performance.now(), x: e.clientX });
      if (samples.length > 8) samples.shift();
    });
    function finish(e) {
      if (pointerId == null || (e.pointerId != null && e.pointerId !== pointerId)) return;
      try { stage.releasePointerCapture(pointerId); } catch (err) {}
      pointerId = null;
      const list = shelfFiltered();
      if (!list.length) return;
      if (!dragging) {
        const rect = stage.getBoundingClientRect();
        const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const hit = spine3dHitTest(pt, spine3d.poses);
        if (hit != null && list[hit]) {
          if (Math.abs(spine3d.focus - hit) < 0.08) shelfRead(list[hit].key);
          else spine3dSpringTo(hit);
        } else spine3dSpringTo(Math.round(spine3d.focus));
        return;
      }
      let velocity = 0;
      if (samples.length >= 2) {
        const a = samples[0], b = samples[samples.length - 1];
        const dt = (b.t - a.t) / 1000;
        if (dt > 0.001) velocity = (b.x - a.x) / dt;
      }
      const target = spine3dFlingTarget(spine3d.focus, velocity, pitch(), list.length);
      spine3dSpringTo(target);
    }
    stage.addEventListener('pointerup', finish);
    stage.addEventListener('pointercancel', finish);
  }
  function initSpineView() {
    spine3dStopAnim();
    const stage = $('#iso-stage');
    if (!stage) return;
    spine3d.metrics = spine3dMetrics(stage);
    const m = spine3d.metrics;
    stage.style.height = m.stageHeight + 'px';
    const books = Array.prototype.slice.call(stage.querySelectorAll('.iso-book'));
    const dDx = m.coverWidth * SPINE3D.DEPTH_X;
    const dDy = m.coverWidth * SPINE3D.DEPTH_Y;
    const slope = m.spineWidth * SPINE3D.SPINE_SLOPE_Y;
    const topW = m.spineWidth + dDx;
    const topH = slope - dDy;
    books.forEach(el => {
      el.style.setProperty('--spine-w', m.spineWidth + 'px');
      el.style.setProperty('--body-h', m.bodyHeight + 'px');
      el.style.setProperty('--cover-w', m.coverWidth + 'px');
      el._spine = el.querySelector('.iso-spine');
      el._cover = el.querySelector('.iso-cover');
      el._top = el.querySelector('.iso-top');
      el._floor = el.querySelector('.iso-floor');
      if (el._top) {
        el._top.style.width = topW + 'px';
        el._top.style.height = topH + 'px';
        const pts = [
          [0, -dDy],
          [m.spineWidth, slope - dDy],
          [m.spineWidth + dDx, slope],
          [dDx, 0]
        ].map(pt => (pt[0] / topW * 100).toFixed(2) + '% ' + (pt[1] / topH * 100).toFixed(2) + '%').join(', ');
        el._top.style.clipPath = 'polygon(' + pts + ')';
      }
      if (el._floor) {
        el._floor.style.width = Math.round(m.spineWidth + 44) + 'px';
        el._floor.style.height = '12px';
      }
    });
    spine3d.els = books;
    attachSpinePointer(stage);
    spine3dRender();
  }
  function updateSpineDom() {
    const wrap = $('#spine-wrap');
    if (!wrap) return;
    wrap.innerHTML = shelfSpineHtml(shelfFiltered());
    initSpineView();
  }
  function toggleShelfCurrent() {
    const b = state.book;
    if (!b) return;
    const key = b._key;
    const idx = shelf.findIndex(x => x.key === key);
    if (idx >= 0) {
      shelf.splice(idx, 1);
      toast('已从书架移除');
    } else {
      if (categories.indexOf('Web') < 0) categories.push('Web');
      shelf.unshift({
        key: key, provider: b._provider, novel: b._novel,
        title: b.titleZh || b.titleJp || '', titleJp: b.titleJp || '',
        author: (b.authors || []).map(a => a && a.name).filter(Boolean).join(' / '),
        total: (b.toc || []).length, addedAt: Date.now(),
        status: 'reading', category: 'Web', tags: [],
        subscribe: settings.autoSubscribe !== false,
        autoDownload: false, newChapters: 0, updateAt: b.updateAt || Date.now()
      });
      toast(settings.autoSubscribe !== false ? '已收藏并自动订阅' : '已加入书架');
    }
    saveJSON('nr.shelf', shelf);
    render();
  }
  function shareCurrent() {
    const b = state.book;
    if (!b) return;
    const url = 'https://books.fishhawk.top/novel/' + encodePath(b._provider) + '/' + encodePath(b._novel);
    const text = (b.titleZh || b.titleJp) + '\n' + url;
    if (native && native.share) { try { native.share(text); return; } catch (e) {} }
    if (navigator.share) { navigator.share({ title: b.titleZh || b.titleJp, url: url }).catch(() => {}); }
  }

  /* ------------------------------------------------------------------ *
   *  Shelf
   * ------------------------------------------------------------------ */
  function showShelfFilters() {
    const f = state.shelfFilter;
    const cats = ['all'].concat(categories);
    const tags = ['all'].concat(shelfAllTags());
    const sorts = [['recent', '最近阅读'], ['updated', '更新时间'], ['added', '收藏时间'], ['title', '书名'], ['author', '作者']];
    const chips = (kind, arr, cur, labelMap) => '<div class="filter-options">' + arr.map(v => {
      const label = labelMap ? (labelMap[v] || v) : (v === 'all' ? '全部' : '#' + v);
      return '<button class="chip ' + (String(cur) === String(v) ? 'active' : '') + '" data-action="shelf-filter" data-kind="' + kind + '" data-value="' + esc(v) + '">' + esc(label) + '</button>';
    }).join('') + '</div>';
    showSheet('<h2>筛选书架</h2><p class="sheet-sub">按来源分类、标签或排序方式筛选。</p>'
      + '<div class="filter-group"><b>分类</b>' + chips('cat', cats, f.cat, Object.assign({ all: '全部分类' })) + '</div>'
      + '<div class="filter-group"><b>标签</b>' + chips('tag', tags, f.tag, Object.assign({ all: '全部标签' })) + '</div>'
      + '<div class="filter-group"><b>排序</b>' + chips('sort', sorts.map(x => x[0]), f.sort, Object.fromEntries(sorts)) + '</div>'
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="shelf-add-category">' + icon('folder') + '新建分类</button>'
      + '<button class="btn btn-ghost" data-action="import-local">' + icon('folder') + '导入本地书</button></div>'
      + '<div class="sheet-actions"><button class="btn btn-primary btn-block" data-action="close-sheet">完成</button></div>');
  }
  function shelfView() {
    normalizeShelf();
    const f = state.shelfFilter;
    const updates = shelf.filter(x => x.newChapters > 0).sort((a,b) => b.updateAt - a.updateAt);
    const list = shelfFiltered();
    const cont = latestProgress();
    const contPct = cont ? Math.max(0, Math.min(100, Math.round((cont.percent || 0) * 100))) : 0;
    const contTitle = cont ? (cont.novelTitle || (shelfBook(cont.key) || {}).title || '上次阅读') : '';
    const continueCard = cont ? '<section class="shelf-continue">'
      + '<div class="sc-cover">' + coverHtml(contTitle, { cat: '' }) + '</div>'
      + '<div class="sc-main"><span class="sc-label">继续阅读</span><b>' + esc(contTitle) + '</b>'
      + '<small>' + esc(cont.title || '') + '</small>'
      + '<div class="sc-progress"><i style="width:' + contPct + '%"></i></div>'
      + '<div class="sc-foot"><span>' + contPct + '%</span>'
      + '<button class="btn btn-primary btn-sm" data-action="continue-reading">' + icon('play') + '继续阅读</button></div>'
      + '</div></section>' : '';
    const searchRow = '<div class="shelf-search-pill">' + icon('search')
      + '<input id="shelf-q" value="' + esc(f.q) + '" placeholder="在本地书架搜索书名、作者、标签…">'
      + '<button class="shelf-search-go" data-action="go-search">搜全站</button></div>';
    const headerRow = '<div class="shelf-header-row"><h2>我的书架 <span>(' + shelf.length + ')</span></h2>'
      + '<div class="shelf-header-actions">'
      + '<button class="icon-btn action-icon primary" data-action="shelf-check" aria-label="检查更新" title="检查更新">' + (state.subChecking ? '<span class="spin"></span>' : icon('refresh')) + '</button>'
      + '<button class="icon-btn action-icon" data-action="shelf-manage-toggle" aria-label="管理书架" title="管理书架">' + icon(state.shelfManage ? 'check' : 'edit') + '</button>'
      + '</div></div>';
    const viewMode = state.shelfManage ? 'list' : state.shelfView;
    const activeFilters = (f.cat && f.cat !== 'all' ? 1 : 0) + (f.tag && f.tag !== 'all' ? 1 : 0) + (f.sort && f.sort !== 'recent' ? 1 : 0);
    const viewToggle = '<div class="shelf-toolbar"><div class="segmented shelf-view-toggle">'
      + '<button class="' + (viewMode === 'grid' ? 'active' : '') + '" data-action="shelf-view" data-view="grid" aria-label="网格视图" title="网格视图">' + icon('grid') + '</button>'
      + '<button class="' + (viewMode === 'list' ? 'active' : '') + '" data-action="shelf-view" data-view="list" aria-label="列表视图" title="列表视图">' + icon('list') + '</button>'
      + '<button class="' + (viewMode === 'spine' ? 'active' : '') + '" data-action="shelf-view" data-view="spine" aria-label="3D 书脊视图" title="3D 书脊视图">' + icon('spine') + '</button>'
      + '</div>'
      + '<button class="icon-btn action-icon ' + (activeFilters ? 'primary' : '') + '" data-action="open-shelf-filters" aria-label="筛选书架" title="筛选书架">' + icon('filter')
      + (activeFilters ? '<span class="tool-badge">' + activeFilters + '</span>' : '') + '</button></div>';
    let body;
    if (!shelf.length) {
      body = emptyState('shelf', '书架还是空的', '在作品详情页点收藏，会自动订阅新章节。', '去发现', 'go-home');
    } else {
      body = (viewMode === 'spine' ? '' : continueCard)
        + '<div class="shelf-chips">'
        + [['all','全部'],['reading','在读'],['read','已读']].map(x => '<button class="chip ' + (f.status === x[0] ? 'active' : '') + '" data-action="shelf-filter" data-kind="status" data-value="' + x[0] + '">' + x[1] + '</button>').join('')
        + '</div>'
        + (state.shelfManage ? '<div class="bulk-bar"><span>已选 ' + state.shelfSelected.size + ' 本</span><button data-action="shelf-select-all">全选</button><button data-action="bulk-category">分类</button><button data-action="bulk-status">状态</button><button data-action="bulk-subscribe">订阅</button><button data-action="bulk-remove" class="danger">删除</button></div>' : '')
        + (!list.length ? '<div class="empty small">没有符合条件的书</div>'
          : viewMode === 'grid' ? '<div class="shelf-grid">' + list.map(shelfTileHtml).join('') + '</div>'
          : viewMode === 'spine' ? '<div class="spine-wrap" id="spine-wrap">' + shelfSpineHtml(list) + '</div>'
          : '<div class="shelf-list">' + list.map(shelfCardHtml).join('') + '</div>');
    }
    const content = searchRow + headerRow + viewToggle + body;
    return { html: shell(content, 'shelf', 'screen-flush'), tab: 'shelf' };
  }
  function updateFingerprint(toc) {
    let ids = [];
    if (Array.isArray(toc)) for (let i = 0; i < toc.length; i++) { const cid = toc[i] && toc[i].chapterId; if (cid) ids.push(String(cid)); }
    let h = 5381;
    const joined = ids.join('|');
    for (let i = 0; i < joined.length; i++) h = ((h << 5) + h + joined.charCodeAt(i)) >>> 0;
    return ids.length + ':' + h.toString(36) + ':' + (ids.length ? ids[ids.length - 1] : '');
  }
  function checkShelfUpdates(manual) {
    if (state.subChecking) return;
    const targets = shelf.filter(x => x.subscribe && x.provider !== 'wenku');
    if (!targets.length) { if (manual) toast('没有已订阅的书'); return; }
    state.subChecking = true;
    if (manual) toast('正在检查订阅更新…');
    if (state.route.name === 'shelf') render();
    (async () => {
      let found = 0, errors = 0;
      for (const item of targets) {
        try {
          const d = await apiJson('novel/' + encodePath(item.provider) + '/' + encodePath(item.novel));
          const toc = Array.isArray(d.toc) ? d.toc : [];
          const total = toc.length;
          const old = Number(item.total || 0);
          const fp = updateFingerprint(toc);
          const oldFp = item.tocFingerprint || '';
          let added = 0;
          if (total > old) added = total - old;
          else if (oldFp && fp !== oldFp) added = 1;
          item.tocFingerprint = fp;
          item.latestChapterId = (toc.length && toc[toc.length - 1] && toc[toc.length - 1].chapterId) || '';
          if (added > 0) {
            item.total = total;
            item.newChapters = (Number(item.newChapters) || 0) + added;
            item.updateAt = Date.now();
            found++;
            if (settings.autoDownloadNew && native && native.download && total > old) {
              try { native.download(item.provider, item.novel, 0, old + 1, 0); } catch (e) {}
            }
          }
        } catch (e) { errors++; }
      }
      saveShelf();
      try { localStorage.setItem('nr.subCheckAt', String(Date.now())); } catch (e) {}
      state.subChecking = false;
      if (state.route.name === 'shelf') render();
      if (found) toast('有 ' + found + ' 本更新，已放到书架顶部');
      else if (manual) toast(errors ? '检查完成，部分失败' : '暂时没有新章节');
    })();
  }
  function openShelfEdit(key) {
    const item = shelfBook(key);
    if (!item) return;
    showSheet('<h2>管理收藏</h2><p class="sheet-sub">' + esc(item.title) + '</p>'
      + '<div class="field"><label>阅读状态</label><select id="se-status">' + Object.keys(SHELF_STATUS).map(k => '<option value="' + k + '"' + (item.status === k ? ' selected' : '') + '>' + SHELF_STATUS[k].label + '</option>').join('') + '</select></div>'
      + '<div class="field" style="margin-top:8px"><label>分类</label><select id="se-cat">' + categories.map(c => '<option value="' + esc(c) + '"' + (item.category === c ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select></div>'
      + '<div class="field" style="margin-top:8px"><label>标签（逗号分隔）</label><input id="se-tags" value="' + esc((item.tags || []).join(', ')) + '" placeholder="例如 奇幻, 追更"></div>'
      + '<div class="setting-row" style="padding:12px 0"><div class="st"><b>自动订阅新章节</b><span>暂停后不再检查这本书的更新</span></div><button class="switch ' + (item.subscribe ? 'on' : '') + '" id="se-sub" data-action="toggle-se-sub"></button></div>'
      + '<div class="setting-row" style="padding:12px 0;border:0"><div class="st"><b>自动下载新增章节</b><span>只下载新增部分，不动已有缓存</span></div><button class="switch ' + (item.autoDownload ? 'on' : '') + '" id="se-auto" data-action="toggle-se-auto"></button></div>'
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="shelf-remove" data-key="' + esc(key) + '">移出书架</button><button class="btn btn-primary" data-action="save-shelf-edit" data-key="' + esc(key) + '">保存</button></div>');
  }
  function saveShelfEdit(key) {
    const item = shelfBook(key);
    if (!item) return;
    item.status = (($('#se-status') || {}).value) || item.status;
    item.category = (($('#se-cat') || {}).value) || item.category;
    item.tags = String((($('#se-tags') || {}).value) || '').split(/[,，\s]+/).map(x => x.trim()).filter(Boolean);
    item.subscribe = !!(($('#se-sub') || {}).classList && $('#se-sub').classList.contains('on'));
    item.autoDownload = !!(($('#se-auto') || {}).classList && $('#se-auto').classList.contains('on'));
    if (item.tags.length && categories.indexOf(item.category) < 0) categories.push(item.category);
    saveShelf(); closeSheet(); toast('已保存'); render();
  }
  function openBulkSheet(kind) {
    if (!state.shelfSelected.size) { toast('先选择书籍'); return; }
    if (kind === 'category') {
      showSheet('<h2>批量分类</h2><div class="opt-list">' + categories.map(c => '<button class="opt" data-action="apply-bulk-category" data-value="' + esc(c) + '"><div class="radio"></div><div><b>' + esc(c) + '</b></div></button>').join('') + '</div>');
    } else if (kind === 'status') {
      showSheet('<h2>批量状态</h2><div class="opt-list">' + Object.keys(SHELF_STATUS).map(k => '<button class="opt" data-action="apply-bulk-status" data-value="' + k + '"><div class="radio"></div><div><b>' + SHELF_STATUS[k].label + '</b></div></button>').join('') + '</div>');
    }
  }

  async function importLocalBooks() {
    try {
      const raw = await invokeLong('importLocalBook');
      const arr = JSON.parse(raw || '[]');
      let added = 0;
      for (const m of arr) {
        const k = m._key || m.novelId;
        if (!k || shelf.some(x => x.key === k)) continue;
        const title = m.titleZh || m.titleJp || '本地书籍';
        shelf.unshift({
          key: k, provider: 'local', novel: m.novelId || k,
          title: title, titleJp: m.titleJp || '', author: m.author || '',
          total: (m.toc || []).length, addedAt: Date.now(),
          status: 'reading', category: '本地导入', tags: [], subscribe: false,
          autoDownload: false, newChapters: 0, updateAt: Date.now()
        });
        if (categories.indexOf('本地导入') < 0) categories.push('本地导入');
        added++;
      }
      saveShelf();
      if (state.route.name === 'shelf') render();
      toast(added ? ('已导入 ' + added + ' 本本地书') : '没有新增书籍');
    } catch (e) {
      toast(e.message || '导入失败');
    }
  }
  function shelfBook(key) { return shelf.find(x => x.key === key); }
  function shelfRead(key) {
    const item = shelfBook(key);
    if (!item) return;
    item.status = 'reading';
    item.lastReadAt = Date.now();
    item.newChapters = 0;
    saveShelf();
    if (item.provider === 'local') {
      const p = progress[item.key];
      if (p && p.chapterId) openReader('local', item.novel, p.chapterId, p.index || 0, p.title || '', item.key);
      else openReader('local', item.novel, '0', 0, item.title || '', item.key);
      return;
    }
    if (item.provider === 'wenku') {
      const p = item.lastReaderKey ? progress[item.lastReaderKey] : null;
      if (p && p.chapterId) {
        item.status = 'reading';
        item.lastReadAt = Date.now();
        saveShelf();
        openFromProgress(Object.assign({ key: item.lastReaderKey, provider: 'wenku', novel: item.novel }, p));
        return;
      }
      if (item.wenkuVolume) {
        readWenkuVolume(item.novel, item.wenkuVolume, item.wenkuTranslator || 'sakura', item.title);
        return;
      }
      navigate('#/wenku/' + encodePath(item.novel));
      return;
    }
    const p = progress[key];
    if (p && p.chapterId) openFromProgress(Object.assign({ key: key, provider: item.provider, novel: item.novel }, p));
    else {
      // Detail will pick the first readable chapter, but open directly when session cache exists.
      const cached = sessionStorage.getItem('novel:' + key);
      if (cached) {
        try {
          const b = JSON.parse(cached);
          const idx = (b.toc || []).findIndex(x => x && x.chapterId);
          if (idx >= 0) { openReader(item.provider, item.novel, b.toc[idx].chapterId, idx, b.toc[idx].titleZh || b.toc[idx].titleJp, key); return; }
        } catch (e) {}
      }
      navigate('#/book/' + encodePath(item.provider) + '/' + encodePath(item.novel));
    }
  }

  /* ------------------------------------------------------------------ *
   *  Reading statistics
   * ------------------------------------------------------------------ */
  function loadStats() {
    const s = loadJSON('nr.stats', {}) || {};
    s.daily = s.daily && typeof s.daily === 'object' ? s.daily : {};
    s.books = s.books && typeof s.books === 'object' ? s.books : {};
    s.chapters = s.chapters && typeof s.chapters === 'object' ? s.chapters : {};
    return s;
  }
  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    if (h) return h + ' 小时 ' + m + ' 分';
    if (m) return m + ' 分钟';
    return sec + ' 秒';
  }
  function dayKey(d) {
    const x = d || new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }
  function statsTotals(st) {
    let seconds = 0, chapters = 0;
    Object.keys(st.daily).forEach(k => { const d = st.daily[k] || {}; seconds += Number(d.seconds || 0); chapters += Number(d.chapters || 0); });
    Object.keys(st.chapters).forEach(k => { chapters = Math.max(chapters, 0); });
    let chapterSet = {};
    Object.keys(st.chapters).forEach(k => (st.chapters[k] || []).forEach(id => { chapterSet[k + '|' + id] = 1; }));
    return { seconds: seconds, chapters: Object.keys(chapterSet).length, activeDays: Object.keys(st.daily).filter(k => (st.daily[k].seconds || 0) > 0).length };
  }
  function statsStreak(st) {
    let n = 0; const d = new Date();
    while (n < 3650) {
      const k = dayKey(d);
      if ((st.daily[k] && st.daily[k].seconds) || k === dayKey(new Date())) { n++; d.setDate(d.getDate() - 1); }
      else break;
    }
    return n;
  }
  function statsBarsHtml(st, days) {
    const vals = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = dayKey(d);
      vals.push({ key: k, label: (d.getMonth() + 1) + '/' + d.getDate(), sec: Number((st.daily[k] || {}).seconds || 0) });
    }
    const max = Math.max(60, ...vals.map(v => v.sec));
    return '<div class="stat-bars">' + vals.map((v, i) => '<div class="stat-bar-wrap" title="' + v.key + ' · ' + fmtDuration(v.sec) + '"><div class="stat-bar" style="height:' + Math.max(4, Math.round(v.sec / max * 100)) + '%"></div><span>' + (days <= 14 || i % 3 === 0 ? v.label : '') + '</span></div>').join('') + '</div>';
  }
  function statsView() {
    const st = loadStats();
    const t = statsTotals(st);
    const books = Object.keys(st.books).map(k => Object.assign({ key: k }, st.books[k])).sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
    const today = st.daily[dayKey()] || {};
    const statusCount = { reading: 0, read: 0 };
    shelf.forEach(x => { if (statusCount[x.status] != null) statusCount[x.status]++; });
    const progressList = shelf.slice().sort((a, b) => ((progress[b.key] || {}).updatedAt || 0) - ((progress[a.key] || {}).updatedAt || 0)).slice(0, 6);
    const body = '<div class="stats-hero"><div><b>' + fmtDuration(t.seconds) + '</b><span>累计阅读</span></div><div><b>' + t.chapters + '</b><span>累计章节</span></div><div><b>' + t.activeDays + '</b><span>阅读天数</span></div><div><b>' + statsStreak(st) + '</b><span>连续天数</span></div></div>'
      + '<div class="stat-card"><div class="card-title"><b>本月阅读趋势</b><span>今天 ' + fmtDuration(today.seconds) + '</span></div>' + statsBarsHtml(st, new Date().getDate()) + '</div>'
      + '<div class="stat-card"><div class="card-title"><b>阅读最多</b><span>按累计时长</span></div>'
      + (books.length ? books.slice(0, 5).map((x, i) => '<div class="rank-row"><span class="rank">' + (i + 1) + '</span><div class="rank-main"><b>' + esc(x.title || '未知作品') + '</b><span>' + (x.chapters || 0) + ' 章</span></div><span class="rank-time">' + fmtDuration(x.seconds || 0) + '</span></div>').join('') : '<div class="empty small">还没有阅读记录</div>') + '</div>'
      + '<div class="stat-card"><div class="card-title"><b>书架状态</b><span>' + shelf.length + ' 本</span></div><div class="status-grid">'
      + [['reading', '在读'], ['read', '已读']].map(x => '<div><b>' + statusCount[x[0]] + '</b><span>' + x[1] + '</span></div>').join('') + '</div></div>'
      + '<div class="stat-card"><div class="card-title"><b>阅读进度</b><span>最近阅读</span></div>'
      + (progressList.length ? progressList.map(x => { const p = progress[x.key] || {}; const pct = Math.round((p.percent || 0) * 100); return '<button class="stat-progress" data-action="shelf-read" data-key="' + esc(x.key) + '"><span>' + esc(x.title) + '</span><i><b style="width:' + pct + '%"></b></i><em>' + pct + '%</em></button>'; }).join('') : '<div class="empty small">还没有阅读进度</div>') + '</div>'
      + '<button class="btn btn-primary btn-block" data-action="annual-report">生成年度阅读报告</button>';
    return { html: shell(topbar({ back: true, title: '阅读统计', sub: '你的阅读轨迹' }) + body, null), tab: null };
  }
  function annualReport() {
    const st = loadStats(); const t = statsTotals(st); const year = new Date().getFullYear();
    const books = Object.keys(st.books).map(k => Object.assign({ key: k }, st.books[k])).sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
    const months = [];
    for (let m = 0; m < 12; m++) { let sec = 0; Object.keys(st.daily).forEach(k => { if (k.indexOf(year + '-' + String(m + 1).padStart(2, '0')) === 0) sec += Number(st.daily[k].seconds || 0); }); months.push(sec); }
    const max = Math.max(60, ...months);
    const text = `Novelia ${year} 阅读报告
累计阅读：${fmtDuration(t.seconds)}
累计章节：${t.chapters} 章
阅读天数：${t.activeDays} 天
阅读最多：${books[0] ? books[0].title : '暂无'}
—— 用 Novelia 把喜欢的故事留在手机里。`;
    showSheet('<h2>' + year + ' 阅读报告</h2><p class="sheet-sub">你的这一年，藏在故事里。</p>'
      + '<div class="annual-hero"><b>' + fmtDuration(t.seconds) + '</b><span>累计阅读时长</span><div><em>' + t.chapters + '</em> 章 · <em>' + t.activeDays + '</em> 天</div></div>'
      + '<div class="annual-bars">' + months.map((sec, i) => '<div><i style="height:' + Math.max(3, Math.round(sec / max * 100)) + '%"></i><span>' + (i + 1) + '月</span></div>').join('') + '</div>'
      + '<div class="annual-top"><span>阅读最多</span><b>' + esc(books[0] ? books[0].title : '还没有记录') + '</b><span>' + (books[0] ? fmtDuration(books[0].seconds) : '') + '</span></div>'
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">关闭</button><button class="btn btn-primary" data-action="share-report" data-text="' + esc(text) + '">分享报告</button></div>');
  }
  /* ------------------------------------------------------------------ *
   *  Downloads
   * ------------------------------------------------------------------ */
  let lastDownloadsSig = '';
  function refreshDownloads() {
    if (native && typeof native.downloads === 'function') {
      const raw = sync(() => native.downloads(), '');
      if (raw) {
        try { state.downloads = JSON.parse(raw || '[]'); } catch (e) { /* 保留旧列表，避免瞬时错误清空 */ }
      }
    }
    refreshStorage();
  }
  function refreshStorage() {
    if (native && typeof native.storage === 'function') {
      const raw = sync(() => native.storage(), '');
      try { state.storage = JSON.parse(raw || '{}'); } catch (e) {}
    }
  }
  function startDownloadPoll() {
    stopDownloadPoll();
    dlTimer = setInterval(() => {
      refreshDownloads();
      if (state.route.name === 'downloads') updateDownloadsDom();
      const badge = $('.tabbar .badge');
      if (badge) badge.style.display = state.downloads.some(d => d.status === 'downloading') ? '' : 'none';
    }, 1400);
  }
  function stopDownloadPoll() {
    if (dlTimer) { clearInterval(dlTimer); dlTimer = null; }
  }
  function showDownloadExportSheet() {
    const count = state.dlSelected.size;
    if (!count) { toast('先选择要导出的书'); return; }
    showSheet('<h2>导出 ' + count + ' 本</h2><p class="sheet-sub">选择格式后，再选择保存文件夹；只导出已下载章节。</p>'
      + '<div class="opt-list">'
      + '<button class="opt" data-action="export-selected-format" data-format="txt"><div class="radio"></div><div><b>TXT 纯文本</b><span>每本一个 .txt 文件</span></div></button>'
      + '<button class="opt" data-action="export-selected-format" data-format="epub"><div class="radio"></div><div><b>EPUB 电子书</b><span>每本一个 .epub 文件</span></div></button>'
      + '</div><div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">取消</button></div>');
  }
  async function exportSelected(format) {
    const engine = (settings.reader && settings.reader.engine) || 'auto';
    const items = state.downloads.filter(x => state.dlSelected.has(x.key)).map(x => ({ provider: x.providerId, novel: x.novelId, key: x.key, title: x.titleZh || x.titleJp, engine }));
    if (!items.length) { toast('先选择要导出的书'); return; }
    closeSheet();
    toast('正在生成 ' + items.length + ' 本…');
    try {
      const res = await invokeLong('exportBooks', JSON.stringify(items), format);
      const saved = String(res || '').match(/saved:(\d+)/);
      const failed = String(res || '').match(/failed:(\d+)/);
      const okN = saved ? Number(saved[1]) : 0;
      const failN = failed ? Number(failed[1]) : 0;
      toast(failN > 0 ? ('已导出 ' + okN + ' 本，' + failN + ' 本失败') : (saved ? ('已导出 ' + okN + ' 本') : '已导出'));
    } catch (e) {
      if (e.message !== '已取消') toast(e.message || '导出失败');
    }
  }
  function downloadsView() {
    const running = state.downloads.filter(d => d.status === 'downloading').length;
    const content = '<div class="shelf-header-row screen-header"><h2>下载 <span id="dl-sub">' + (running ? running + ' 个进行中' : '离线缓存') + '</span></h2>'
      + '<div class="shelf-header-actions">'
      + '<button class="icon-btn action-icon" data-action="dl-manage-toggle" aria-label="管理下载" title="管理下载">' + icon(state.dlManage ? 'check' : 'edit') + '</button>'
      + '<button class="icon-btn action-icon" data-action="refresh-downloads" aria-label="刷新下载" title="刷新下载">' + icon('refresh') + '</button></div></div>'
      + (state.dlManage && state.downloads.length ? '<div class="dl-bulk"><span>已选 ' + state.dlSelected.size + ' 本</span><button data-action="dl-select-all">全选</button><button data-action="export-selected" class="primary">导出所选</button></div>' : '')
      + '<div class="card" style="padding:14px 16px"><div class="storage-line">' + icon('folder')
      + '<span>已用 <b>' + fmtBytes(state.storage.bytes) + '</b> · 剩余 ' + fmtBytes(state.storage.free) + '</span></div>'
      + '<div style="font-size:10px;color:var(--faint);margin-top:5px">下载保存在应用私有目录，卸载应用会一并清除。</div></div>'
      + '<div id="dl-list">' + downloadsListHtml() + '</div>';
    return { html: shell(content, 'downloads', 'screen-flush'), tab: 'downloads' };
  }
  function downloadsListHtml() {
    if (!state.downloads.length) {
      return '<div class="empty"><div class="e-icon">' + icon('download') + '</div><h3>还没有下载</h3>'
        + '<p>在作品详情页点「下载」，下载完成后即使断网也能读。</p>'
        + '<button class="btn btn-primary" data-action="go-home">去发现</button></div>';
    }
    return state.downloads.map(item => {
      const selected = state.dlSelected.has(item.key);
      const target = item.target || (item.limit > 0
        ? Math.min(item.limit, item.downloadable || item.total || 0)
        : (item.downloadable || item.total || 0));
      const done = item.done || 0;
      const pct = target ? Math.min(100, Math.round(done * 100 / target)) : 0;
      const st = statusOf(item);
      const title = item.titleZh || item.titleJp || '未命名作品';
      const limitText = (item.rangeStart > 1 || (item.rangeEnd > 0 && item.rangeEnd < (item.total || 0)))
        ? ('第 ' + (item.rangeStart || 1) + '-' + (item.rangeEnd || '末') + ' 章')
        : (item.limit > 0 ? '计划前 ' + item.limit + ' 章' : '整本');
      return '<div class="dl-card ' + (selected ? 'selected' : '') + '" data-action="dl-card" data-key="' + esc(item.key) + '">'
        + (state.dlManage ? '<button class="dl-check ' + (selected ? 'on' : '') + '" data-action="dl-select" data-key="' + esc(item.key) + '">' + (selected ? icon('check') : '') + '</button>' : '')
        + '<div class="dl-top">' + coverHtml(title, { cat: (PROVIDERS[item.providerId] || {}).short || '' })
        + '<div class="dl-info"><h3>' + esc(title) + '</h3><p><span>' + esc(item.author || '') + '</span><span>' + limitText + '</span><span>' + fmtBytes(item.bytes || 0) + '</span></p></div>'
        + '<span class="status-pill ' + st.cls + '">' + st.label + '</span></div>'
        + (item.providerId === 'local'
          ? '<div class="dl-nums" style="margin-top:7px"><span>本地导入 · ' + fmtNum(item.total || 0) + ' 章 · 离线可读</span><span></span></div>'
          : '<div class="dl-progress"><div class="dl-bar"><i style="width:' + pct + '%"></i></div>'
            + '<div class="dl-nums"><span>' + done + ' / ' + target + ' 章</span><span>' + pct + '%</span></div></div>')
        + (item.error ? '<div style="font-size:10px;color:var(--danger);margin-top:6px">' + esc(item.error) + '</div>' : '')
        + (state.dlManage ? '' : '<div class="dl-actions">' + downloadActions(item, st) + '</div>') + '</div>';
    }).join('') + '<div style="text-align:center;font-size:10px;color:var(--faint);padding:14px 0">下载任务在后台继续，退出应用后进度会保留。</div>';
  }
  function statusOf(item) {
    if (item.providerId === 'local') return { cls: 'done', label: '本地导入' };
    if (item.status === 'downloading') return { cls: 'run', label: '下载中' };
    if (item.status === 'done') return { cls: 'done', label: '已完成' };
    if (item.status === 'error') return { cls: 'error', label: '失败' };
    if (item.status === 'paused') return { cls: '', label: '已暂停' };
    return { cls: '', label: item.status || '等待中' };
  }
  function downloadActions(item, st) {
    const title = item.titleZh || item.titleJp || '作品';
    let html = '';
    if (item.providerId === 'local') {
      html += '<button class="btn btn-primary icon-round" data-action="read-dl" data-key="' + esc(item.key) + '" aria-label="阅读《' + esc(title) + '》" title="阅读">' + icon('play') + '</button>';
      html += '<button class="btn btn-ghost icon-round" data-action="open-dl-book" data-key="' + esc(item.key) + '" aria-label="《' + esc(title) + '》详情" title="详情">' + icon('info') + '</button>';
      html += '<button class="btn btn-ghost icon-round" data-action="delete-dl" data-key="' + esc(item.key) + '" aria-label="删除本地书籍《' + esc(title) + '》" title="删除">' + icon('trash') + '</button>';
      return html;
    }
    if (item.status === 'downloading') {
      html += '<button class="btn btn-ghost icon-round" data-action="pause-dl" data-key="' + esc(item.key) + '" aria-label="暂停下载《' + esc(title) + '》" title="暂停">' + icon('pause') + '</button>';
    } else if (item.status === 'done') {
      html += '<button class="btn btn-primary icon-round" data-action="read-dl" data-key="' + esc(item.key) + '" aria-label="阅读《' + esc(title) + '》" title="阅读">' + icon('play') + '</button>';
    } else {
      const lbl = item.status === 'error' ? '重试' : '继续';
      html += '<button class="btn btn-primary icon-round" data-action="resume-dl" data-key="' + esc(item.key) + '" aria-label="' + lbl + '下载《' + esc(title) + '》" title="' + lbl + '下载">' + icon('download') + '</button>';
    }
    html += '<button class="btn btn-ghost icon-round" data-action="delete-dl" data-key="' + esc(item.key) + '" aria-label="删除《' + esc(title) + '》的下载" title="删除">' + icon('trash') + '</button>';
    if (item.status !== 'done') html += '<button class="btn btn-ghost icon-round" data-action="open-dl-book" data-key="' + esc(item.key) + '" aria-label="《' + esc(title) + '》详情" title="详情">' + icon('info') + '</button>';
    return html;
  }
  function updateDownloadsDom(force) {
    const running = state.downloads.filter(d => d.status === 'downloading' || d.status === 'queued').length;
    const sub = $('#dl-sub');
    if (sub) sub.textContent = running ? running + ' 个进行中' : '离线缓存';
    const storage = $('.storage-line');
    if (storage) storage.innerHTML = icon('folder') + '<span>已用 <b>' + fmtBytes(state.storage.bytes) + '</b> · 剩余 ' + fmtBytes(state.storage.free) + '</span>';
    const sig = JSON.stringify(state.downloads);
    if (!force && sig === lastDownloadsSig) return;
    lastDownloadsSig = sig;
    const list = $('#dl-list');
    if (list) { const top = list.parentElement ? list.parentElement.scrollTop : 0; list.innerHTML = downloadsListHtml(); if (list.parentElement) list.parentElement.scrollTop = top; }
  }
  function dlByKey(key) { return state.downloads.find(x => x.key === key); }
  function openDownloaded(key) {
    const item = dlByKey(key);
    if (!item) return;
    const raw = sync(() => native.meta(key), '');
    let meta = null;
    try { meta = JSON.parse(raw || 'null'); } catch (e) {}
    if (!meta) { toast('书籍数据缺失，请重新下载'); return; }
    const toc = Array.isArray(meta.toc) ? meta.toc : [];
    const p = progress[key];
    let idx = -1;
    if (p && p.chapterId) idx = toc.findIndex(x => x && x.chapterId === p.chapterId);
    if (idx < 0) idx = toc.findIndex(x => x && x.chapterId);
    if (idx < 0) { toast('暂无可读章节'); return; }
    try { sessionStorage.setItem('novel:' + key, JSON.stringify(meta)); } catch (e) {}
    const ch = toc[idx];
    openReader(item.providerId, item.novelId, ch.chapterId, idx, ch.titleZh || ch.titleJp, key);
  }
  function openDownloadedDetail(key) {
    const item = dlByKey(key);
    if (!item) return;
    navigate('#/book/' + encodePath(item.providerId) + '/' + encodePath(item.novelId));
  }

  /* ------------------------------------------------------------------ *
   *  Settings
   * ------------------------------------------------------------------ */
  function loadAuth() {
    if (native && typeof native.authInfo === 'function') {
      const raw = sync(() => native.authInfo(), '{}');
      try { state.auth = parseAuthResponse(raw); } catch (e) { state.auth = { loggedIn: false, user: '', canR18: false, ageDays: 0 }; }
    }
    if (!state.auth || state.auth.loggedIn !== true) {
      state.auth = { loggedIn: false, user: '', canR18: false, ageDays: 0 };
      if (R18_ENABLED && state.r18) { state.r18 = false; saveJSON('nr.r18', false); }
    }
    return state.auth;
  }
  function saveR18(value) {
    state.r18 = !!value;
    saveJSON('nr.r18', state.r18);
  }
  function r18Chip() {
    return R18_ENABLED ? ('<button class="chip r18-chip ' + (state.r18 ? 'active' : '') + '" data-action="toggle-r18">R18</button>') : '';
  }
  function reloadR18() {
    state.home.items = []; state.home.pageCount = 1;
    if (state.route.name === 'home') loadHome(0);
    else if (state.route.name === 'search' && (state.search.q || state.search.tags.length)) runSearch(true);
    else render();
  }
  function showR18Gate() {
    showSheet('<h2>R18 原生内容</h2>'
      + '<p class="sheet-sub">开启后会用你的原站账号请求 R18 书目，原生阅读器同样支持下载和离线。账号需满足原站 R18 权限（通常注册满 30 天）。</p>'
      + '<div class="notice">' + icon('alert') + '<span>仅限年满 18 周岁的用户。请确认你已成年，并遵守所在地法律法规。</span></div>'
      + '<label class="check-row"><input type="checkbox" id="r18-ok"><span>我已年满 18 周岁，自愿开启 R18 内容</span></label>'
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button class="btn btn-primary" data-action="confirm-r18">确认开启</button></div>');
  }
  function showAuthRegisterSheet() {
    showSheet('<h2>注册原站账号</h2>'
      + '<p class="sheet-sub">' + (R18_ENABLED ? '注册成功后会自动登录。需要邮箱验证码和人机验证；R18 权限仍由原站服务端决定。' : '注册成功后会自动登录。需要邮箱验证码和人机验证；内容权限由原站服务端决定。') + '</p>'
      + '<div class="feedback-form"><label>用户名（2–16 个字符）<input id="auth-reg-user" autocomplete="username" maxlength="16"></label>'
      + '<label>邮箱<input id="auth-reg-email" type="email" autocomplete="email" maxlength="120"></label>'
      + '<label>密码（至少 8 个字符）<input id="auth-reg-pass" type="password" autocomplete="new-password" maxlength="100"></label>'
      + '<label>邮箱验证码（6 位数字）<input id="auth-reg-otp" inputmode="numeric" maxlength="6" placeholder="6 位数字"></label></div>'
      + '<div class="sheet-actions stack"><button class="btn btn-primary btn-block" data-action="auth-do-register">注册并登录</button>'
      + '<button class="btn btn-ghost btn-block" data-action="auth-send-otp">发送邮箱验证码</button>'
      + '<button class="btn btn-ghost btn-block" data-action="open-login">已有账号，去登录</button>'
      + '<button class="btn btn-ghost btn-block" data-action="close-sheet">取消</button></div>');
  }
  async function authSendOtp() {
    const el = $('#auth-reg-email');
    const email = el ? el.value.trim() : '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('请填写有效邮箱'); return; }
    toast('请先完成人机验证…');
    try {
      const token = (await invokeLong('requestTurnstile', 'n')).trim();
      if (!token) throw new Error('人机验证未完成');
      await invokeLong('authOtp', email, token);
      toast('验证码已发送，请查收邮箱');
    } catch (e) { toast(e.message || '验证码发送失败'); }
  }
  async function authRegister() {
    const uEl = $('#auth-reg-user'), eEl = $('#auth-reg-email'), pEl = $('#auth-reg-pass'), oEl = $('#auth-reg-otp');
    const username = uEl ? uEl.value.trim() : '', email = eEl ? eEl.value.trim() : '';
    const password = pEl ? pEl.value : '', otp = oEl ? oEl.value.trim() : '';
    if (username.length < 2) { toast('用户名至少 2 个字符'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('请填写有效邮箱'); return; }
    if (password.length < 8) { toast('密码至少 8 个字符'); return; }
    if (!/^\d{6}$/.test(otp)) { toast('验证码应为 6 位数字'); return; }
    try {
      const raw = await invokeLong('authRegister', username, password, email, otp);
      state.auth = parseAuthResponse(raw);
      recordAccountInfo();
      const pending = state.pendingR18;
      state.pendingR18 = false;
      closeSheet();
      if (pending && state.auth.loggedIn) { saveR18(true); toast('注册成功，已登录并开启 R18'); reloadR18(); }
      else { toast(state.auth.loggedIn ? '注册成功，已自动登录' : '注册成功，请登录'); render(); }
    } catch (e) { toast(e.message || '注册失败'); }
  }
  function showLoginSheet() {
    loadAuth();
    const a = state.auth;
    if (a.loggedIn) {
      showSheet('<h2>原站账号</h2><p class="sheet-sub">已登录：' + esc(a.user || '') + ' · 注册约 ' + (a.ageDays || 0) + ' 天</p>'
        + (R18_ENABLED ? '<div class="notice">' + icon('info') + '<span>R18 是否可见由原站服务端权限决定；本应用只携带你的登录令牌，不绕过审核。</span></div>' : '')
        + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">关闭</button>'
        + '<button class="btn btn-danger" data-action="logout-account">退出登录</button></div>');
      return;
    }
    showSheet('<h2>登录原站账号</h2>'
      + '<p class="sheet-sub">' + (R18_ENABLED ? '登录后可在原生界面访问 R18 书目。账号需满足原站权限，通常要求注册满 30 天。' : '登录后可同步阅读进度、参与论坛讨论并使用账号相关功能。') + '</p>'
      + '<div class="field"><label>用户名或邮箱</label><input id="login-user" autocomplete="username" placeholder="用户名 / 邮箱"></div>'
      + '<div class="field" style="margin-top:8px"><label>密码</label><input id="login-pass" type="password" autocomplete="current-password" placeholder="密码"></div>'
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button class="btn btn-primary" id="login-btn" data-action="login-submit">登录</button></div>'
      + '<div class="note" style="text-align:center">没有账号？<button data-action="open-auth-register" style="color:var(--primary)">注册原站账号</button></div>');
  }
  function loadProxy() {
    if (native && typeof native.proxyGet === 'function') {
      const raw = sync(() => native.proxyGet(), '{}');
      try { state.proxy = JSON.parse(raw || '{}'); } catch (e) {}
    }
    if (native && typeof native.relayGet === 'function') {
      state.relay = sync(() => native.relayGet(), 'auto') || 'auto';
    }
  }
  function feedbackFormHtml() {
    return '<h2>问题反馈</h2>'
      + '<p class="sheet-sub">反馈会直接发送到 Novelia 服务器；不会自动上传书架或阅读内容。</p>'
      + '<div class="feedback-form">'
      + '<label>类型<select id="feedback-type">'
      + '<option value="bug">Bug / 闪退</option>'
      + '<option value="feature">功能建议</option>'
      + '<option value="content">内容 / 章节问题</option>'
      + '<option value="other">其他</option>'
      + '</select></label>'
      + '<label>描述<textarea id="feedback-text" rows="5" maxlength="4000" placeholder="发生了什么？怎么复现？期望是什么？"></textarea></label>'
      + '<label>联系方式（可选）<input id="feedback-contact" placeholder="邮箱 / QQ / 其他联系方式" maxlength="120"></label>'
      + '<label class="feedback-check"><input id="feedback-diagnostics" type="checkbox" checked> 附带版本、页面和 Android/WebView 信息</label>'
      + '</div>'
      + '<div class="sheet-actions">'
      + '<button class="btn btn-primary btn-block" data-action="send-feedback-server">发送反馈</button>'
      + '<button class="btn btn-ghost btn-block" data-action="copy-feedback">复制反馈内容</button>'
      + '<button class="btn btn-ghost btn-block" data-action="close-sheet">取消</button>'
      + '</div>';
  }
  function feedbackPayload() {
    const typeEl = $('#feedback-type');
    const textEl = $('#feedback-text');
    const contactEl = $('#feedback-contact');
    const diagEl = $('#feedback-diagnostics');
    const type = typeEl ? typeEl.value : 'other';
    const desc = textEl ? String(textEl.value || '').trim() : '';
    const contact = contactEl ? String(contactEl.value || '').trim() : '';
    const labels = { bug: 'Bug / 闪退', feature: '功能建议', content: '内容 / 章节问题', other: '其他' };
    if (desc.length < 5) return { error: '请至少写 5 个字描述问题' };
    let body = '## 类型\n' + (labels[type] || '其他') + '\n\n## 描述\n' + desc + '\n';
    if (contact) body += '\n## 联系方式\n' + contact + '\n';
    if (!diagEl || diagEl.checked) {
      const version = sync(() => native && native.version ? native.version() : '', '未知');
      const route = state.route ? state.route.name : '未知';
      const ua = navigator.userAgent || '';
      body += '\n## 环境\n- App: ' + version + '\n- 页面: ' + route + '\n- Android/WebView: ' + ua + '\n';
    }
    body += '\n---\n由 Novelia 内反馈模块生成';
    const summary = desc.split('\n')[0].slice(0, 48);
    const title = '[反馈] ' + (labels[type] || '其他') + (summary ? '：' + summary : '');
    return { title: title, body: body, text: title + '\n\n' + body };
  }
  function openForum() { navigate('#/forum'); }
  function openFeedback() { showSheet(feedbackFormHtml()); }
  async function sendFeedbackServer() {
    const p = feedbackPayload();
    if (p.error) { toast(p.error); return; }
    const typeEl = $('#feedback-type'); const contactEl = $('#feedback-contact');
    try {
      const r = await fetch(ONLINE_API + '/v1/feedback', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: typeEl ? typeEl.value : 'other', text: p.body, contact: contactEl ? contactEl.value : '', version: sync(() => native && native.version ? native.version() : '', ''), page: state.route ? state.route.name : '' })
      });
      if (!r.ok) throw new Error('服务器返回 ' + r.status);
      closeSheet(); toast('反馈已发送，谢谢');
    } catch (e) { toast(e.message || '发送失败，请稍后再试'); }
  }
  function copyFeedback() {
    const p = feedbackPayload();
    if (p.error) { toast(p.error); return; }
    try {
      if (native && native.copyText) native.copyText(p.text);
      else if (navigator.clipboard) navigator.clipboard.writeText(p.text);
      toast('反馈内容已复制');
    } catch (e) { toast('复制失败'); }
  }
  function maybeShowNotice(notice) {
    if (!notice || !notice.id) return false;
    let seen = '';
    try { seen = localStorage.getItem('nr.noticeSeen') || ''; } catch (e) {}
    if (seen === notice.id) return false;
    showSheet('<h2>' + esc(notice.title || '网络提示') + '</h2>'
      + '<div class="notice-box">' + esc(notice.message || '').replace(/\n/g, '<br>') + '</div>'
      + '<div class="sheet-actions"><button class="btn btn-primary btn-block" data-action="dismiss-notice" data-id="' + esc(notice.id) + '">' + esc(notice.button || '我知道了') + '</button></div>');
    return true;
  }
  const ONLINE_API = 'https://noveliarelay.dpdns.org';
  function onlineInstallId() {
    let id = '';
    try { id = localStorage.getItem('nr.installId') || ''; } catch (e) {}
    if (!id) {
      try { id = (crypto && crypto.randomUUID) ? crypto.randomUUID() : ('n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12)); } catch (e) { id = 'n' + Date.now().toString(36); }
      try { localStorage.setItem('nr.installId', id); } catch (e) {}
    }
    return id;
  }
  function sendHeartbeat() {
    try {
      fetch(ONLINE_API + '/v1/heartbeat', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: onlineInstallId(), v: sync(() => native && native.version ? native.version() : '', ''), p: 'android' }), cache: 'no-store'
      }).catch(function () {});
    } catch (e) {}
  }
  async function loadOnline() {
    if (state.online.loading) return;
    state.online.loading = true;
    const el = $('#online-count'); if (el) el.textContent = '正在获取…';
    try {
      const r = await fetch(ONLINE_API + '/v1/stats?t=' + Date.now(), { cache: 'no-store' });
      const j = await r.json();
      state.online.count = Number(j.online) || 0; state.online.error = '';
    } catch (e) { state.online.error = e.message || '暂时无法获取'; }
    state.online.loading = false;
    const el2 = $('#online-count');
    if (el2) el2.textContent = state.online.error ? '暂时无法获取' : ('最近 5 分钟约 ' + (state.online.count || 0) + ' 人在线');
  }
  async function checkAppUpdate(manual) {
    if (state.appUpdate.checking) return;
    state.appUpdate.checking = true;
    if (manual) toast('正在检查更新…');
    try {
      const raw = await invoke('updateInfo');
      const info = JSON.parse(raw);
      if (!info.hasUpdate) {
        maybeShowNotice(info.notice);
        if (manual) toast('已是最新版本 ' + (info.currentName || ''));
        return;
      }
      state.pendingUpdate = info;
      showSheet(appUpdateSheet(info));
    } catch (e) {
      if (manual) toast(e.message || '检查更新失败');
    } finally {
      state.appUpdate.checking = false;
    }
  }
  function appUpdateSheet(info) {
    const notes = esc(info.notes || '修复问题并改进体验。').replace(/\n/g, '<br>');
    const size = info.size ? fmtBytes(info.size) : '约 117 KB';
    const forced = !!info.force || (!!info.minVersionCode && Number(info.currentCode || 0) < Number(info.minVersionCode));
    return '<h2>' + (forced ? '必须更新' : '发现新版本 ') + esc(info.versionName || '') + '</h2>'
      + '<p class="sheet-sub">当前 ' + esc(info.currentName || '') + ' · 新版本 ' + size + '</p>'
      + (forced ? '<div class="update-notes">当前版本过低，必须更新后才能继续使用。</div>' : '')
      + '<div class="update-notes">' + notes + '</div>'
      + '<div class="sheet-actions"><button class="btn btn-primary btn-block" id="app-update-btn" data-action="do-app-update">下载并安装</button>'
      + (forced ? '' : '<button class="btn btn-ghost btn-block" data-action="close-sheet">稍后</button>') + '</div>';
  }
  function maybeAutoCheckUpdate() {
    if (state.locked || state.autoUpdateChecked) return;
    state.autoUpdateChecked = true;
    checkAppUpdate(false);
  }
  function applySettingsModule() {
    const map = { '外观': 'general', '阅读': 'general', '书架与订阅': 'general', '账号': 'general', '隐私': 'general', '社区': 'general', '网页版': 'network', '网络线路': 'network', '代理': 'network', '存储': 'storage', '备份与恢复': 'storage', '关于': 'about' };
    let found = false;
    document.querySelectorAll('.setting-group').forEach(g => {
      const h = g.querySelector('h3');
      const module = g.getAttribute('data-module') || map[(h && h.textContent || '').trim()] || 'general';
      const show = module === state.settingsModule;
      if (show) found = true;
      g.style.display = show ? '' : 'none';
    });
    if (!found) {
      state.settingsModule = 'general';
      document.querySelectorAll('.setting-group').forEach(g => {
        const h = g.querySelector('h3');
        const module = g.getAttribute('data-module') || map[(h && h.textContent || '').trim()] || 'general';
        g.style.display = module === 'general' ? '' : 'none';
      });
    }
    document.querySelectorAll('.module-tabs button').forEach(b => b.classList.toggle('active', b.getAttribute('data-module') === state.settingsModule));
  }
  function settingsView() {
    const p = state.proxy || {};
    const extEntries = (window.Novelia && window.Novelia.ext && window.Novelia.ext.profileEntries) || [];
    const extGroup = extEntries.length ? '<div class="setting-group"><h3>扩展功能</h3><div class="setting-card">' + extEntries.map(function (en) { return en.html || settingRow(en.icon || 'list', en.label || '', en.sub || '', en.action || '', en.trailing || 'chevron'); }).join('') + '</div></div>' : '';
    const test = state.proxyResult;
    const logged = !!state.auth.loggedIn;
    const ver = esc(sync(() => native && native.version ? native.version() : '2.0.15', ''));
    const profile = '<section class="profile-card">'
      + '<div class="profile-head"><div class="profile-avatar">' + icon('user') + '</div>'
      + '<div class="profile-info"><b>' + (logged ? esc(state.auth.user || '已登录') : '原站账号') + '</b>'
      + '<span>' + (logged ? '已登录 · 注册约 ' + (state.auth.ageDays || 0) + ' 天' : (R18_ENABLED ? '登录后可开启 R18 原生阅读、同步进度与参与讨论' : '登录后可同步阅读进度、参与讨论并使用账号相关功能')) + '</span></div></div>'
      + '<div class="profile-actions"><button class="btn btn-sm btn-primary" data-action="open-login">' + (logged ? '账号管理' : '登录账号') + '</button>'
      + '<button class="btn btn-sm btn-ghost" data-action="go-stats">阅读统计</button></div>'
      + '<div class="profile-stats"><div><b>' + shelf.length + '</b><span>收藏</span></div>'
      + '<div><b>' + Object.keys(progress).length + '</b><span>有进度</span></div>'
      + '<div><b>' + ver + '</b><span>版本</span></div></div></section>';
    const content = profile
      + '<div class="module-tabs">'
      + [['general', '常用', 'settings'], ['network', '网络', 'wifi'], ['storage', '存储', 'folder'], ['about', '关于', 'info']]
        .map(m => '<button class="' + (state.settingsModule === m[0] ? 'active' : '') + '" data-action="settings-module" data-module="' + m[0] + '">' + icon(m[2]) + '<span>' + m[1] + '</span></button>').join('')
      + '</div>'
      + '<div class="setting-group"><h3>外观</h3><div class="setting-card">'
      + '<div class="setting-row"><div class="si">' + icon(settings.theme === 'dark' ? 'moon' : 'sun') + '</div><div class="st"><b>应用主题</b><span>跟随系统，或固定浅色 / 深色</span></div></div>'
      + '<div style="padding:0 15px 14px"><div class="segmented" data-seg="theme">'
      + ['auto', 'light', 'dark'].map(v => '<button data-action="set-theme" data-value="' + v + '" class="' + (settings.theme === v ? 'active' : '') + '">' + ({ auto: '跟随系统', light: '浅色', dark: '深色' }[v]) + '</button>').join('')
      + '</div></div>'
      + '<div class="setting-row"><div class="si">' + icon('list') + '</div><div class="st"><b>简洁模式</b><span>隐藏首页大图，扁平列表，减少装饰和动画</span></div><button class="switch ' + (settings.simpleMode ? 'on' : '') + '" data-action="toggle-simple-mode"></button></div>'
      + '</div></div>'

      + '<div class="setting-group"><h3>阅读</h3><div class="setting-card">'
      + settingRow('type', '默认阅读设置', readerSummary(), 'open-reader-settings', 'chevron')
      + settingRow('book', '书架与进度', shelf.length + ' 本收藏 · ' + Object.keys(progress).length + ' 本有进度', 'go-shelf', 'chevron')
      + settingRow('download', '下载管理', state.downloads.length + ' 本缓存 · 存储与导出', 'go-downloads', 'chevron')
      + '</div></div>'

      + '<div class="setting-group"><h3>书架与订阅</h3><div class="setting-card">'
      + '<div class="setting-row"><div class="si">' + icon('bookmark') + '</div><div class="st"><b>收藏自动订阅</b><span>收藏新书时默认检查新章节</span></div><button class="switch ' + (settings.autoSubscribe !== false ? 'on' : '') + '" data-action="toggle-auto-subscribe"></button></div>'
      + '<div class="setting-row"><div class="si">' + icon('refresh') + '</div><div class="st"><b>自动检查订阅</b><span>启动时检查已订阅书籍的新章节</span></div><button class="switch ' + (settings.autoCheckShelf !== false ? 'on' : '') + '" data-action="toggle-auto-check"></button></div>'
      + '<div class="setting-row"><div class="si">' + icon('download') + '</div><div class="st"><b>自动下载新增章节</b><span>只下载新增部分，不动已有缓存</span></div><button class="switch ' + (settings.autoDownloadNew ? 'on' : '') + '" data-action="toggle-auto-download"></button></div>'
      + settingRow('star', '阅读统计', '阅读时长、章节、趋势和年度报告', 'go-stats', 'chevron')
      + '</div></div>'
      + extGroup
      + '<div class="setting-group"><h3>隐私</h3><div class="setting-card">'
      + settingRow('user', state.privacy.hasPin ? '隐私锁已开启' : '隐私锁未开启', state.privacy.hasPin ? '冷启动需要 PIN；可隐藏最近任务和截图' : '设置 PIN，避免别人打开你的书架', 'open-privacy', 'chevron')
      + '</div></div>'

      + '<div class="setting-group"><h3>社区</h3><div class="setting-card">'
      + settingRow('forum', '小说讨论区', '官方论坛，登录后可发主题、回复和讨论', 'open-forum', 'chevron')
      + '</div></div>'

      + '<div class="setting-group"><h3>备份与恢复</h3><div class="setting-card">'
      + settingRow('download', '导出备份', (R18_ENABLED ? '书架、阅读进度、搜索记录、阅读设置和 R18 开关' : '书架、阅读进度、搜索记录和阅读设置'), 'export-backup', 'chevron')
      + settingRow('folder', '恢复备份', '从 Novelia JSON 备份恢复；不包含已下载章节和登录令牌', 'import-backup', 'chevron')
      + '</div></div>'

      + '<div class="setting-group"><h3>网页版</h3><div class="setting-card">'
      + settingRow('external', R18_ENABLED ? '网页版（含 R18）' : '网页版', R18_ENABLED ? '登录原站账号查看完整内容；进入前需确认已满 18 周岁' : '登录原站账号查看完整内容', 'open-web-gate', 'chevron')
      + '</div></div>'

      + '<div class="setting-group"><h3>网络线路</h3><div class="setting-card">'
      + '<div class="setting-row"><div class="si">' + icon('cloud') + '</div><div class="st"><b>中转加速</b><span>直连失败时，自动通过自建 Worker 中转读取目录、正文和账号接口。</span><span style="color:var(--faint)">' + (R18_ENABLED ? '中转仅转发必要请求，不保存内容与登录凭据。' : '中转仅转发必要请求，不保存内容与登录凭据。') + '</span></div></div>'
      + '<div style="padding:0 15px 14px"><div class="segmented" data-seg="relay">'
      + [['auto', '自动'], ['on', '强制开启'], ['off', '关闭']].map(x => '<button data-action="set-relay" data-value="' + x[0] + '" class="' + (state.relay === x[0] ? 'active' : '') + '">' + x[1] + '</button>').join('')
      + '</div><div class="note">自动模式会先直连，失败后切换到中转；开启后优先走中转；关闭则只直连。</div></div></div></div>'

      + '<div class="setting-group"><h3>代理</h3><div class="setting-card">'
      + '<div class="setting-row"><div class="si">' + icon('wifi') + '</div><div class="st"><b>代理设置</b><span>如你有自己的 HTTP / SOCKS5 代理，可在这里填写；系统全局 VPN 通常无需填写。</span></div></div>'
      + '<div class="proxy-form">'
      + '<div class="field"><label>代理类型</label><select id="proxy-mode">'
      + '<option value="none"' + (p.mode === 'none' || !p.mode ? ' selected' : '') + '>不使用代理</option>'
      + '<option value="http"' + (p.mode === 'http' ? ' selected' : '') + '>HTTP / HTTPS</option>'
      + '<option value="socks"' + (p.mode === 'socks' ? ' selected' : '') + '>SOCKS5</option>'
      + '</select></div>'
      + '<div class="field-row"><div class="field"><label>主机</label><input id="proxy-host" placeholder="127.0.0.1" value="' + esc(p.host || '') + '"></div>'
      + '<div class="field" style="max-width:100px"><label>端口</label><input id="proxy-port" inputmode="numeric" placeholder="7890" value="' + esc(p.port || '') + '"></div></div>'
      + '<div class="proxy-actions"><button class="btn btn-ghost" data-action="save-proxy">保存</button>'
      + '<button class="btn btn-primary" data-action="test-proxy" ' + (state.proxyTesting ? 'disabled' : '') + '>' + (state.proxyTesting ? '<span class="spin"></span> 测试中' : '测试连接') + '</button></div>'
      + '<div id="proxy-result" class="test-result ' + (test ? 'show ' + (test.ok ? 'ok' : 'bad') : '') + '">' + (test ? esc(test.message || '') : '') + '</div>'
      + '<div class="note">说明：本应用不提供 VPN。中转加速由自建 Worker 转发原站公开内容与账号接口；如仍无法访问，可自备合规网络工具。</div>'
      + '</div></div></div>'

      + '<div class="setting-group"><h3>存储</h3><div class="setting-card">'
      + '<div class="setting-row"><div class="si">' + icon('folder') + '</div><div class="st"><b>下载占用</b><span>' + fmtBytes(state.storage.bytes) + ' · 剩余 ' + fmtBytes(state.storage.free) + '</span></div>'
      + '<button class="btn btn-sm btn-danger" data-action="clear-downloads">清空</button></div>'
      + '</div></div>'

      + '<div class="setting-group"><h3>关于</h3><div class="setting-card"><div class="about-card">'
      + '<div class="logo">N</div><b>Novelia 阅读</b>'
      + '<p>非官方第三方客户端 · 版本 ' + esc(sync(() => native && native.version ? native.version() : '2.0.15', '1.0.1')) + '</p>'
      + '<p>内容来自 <span style="color:var(--primary)">轻小说机翻机器人</span>。本应用只提供阅读与缓存工具，不存储、不传播作品内容，版权归原作者与站点所有。</p>'
      + '<div class="divider"></div>'
      + '<button class="setting-row" style="width:100%;text-align:left" data-action="refresh-usage">'
      + '<div class="si">' + icon('user') + '</div><div class="st"><b>使用人数</b><span id="usage-count">正在获取…</span></div>'
      + '<div class="sv">' + icon('refresh') + '</div></button>'
      + '<div class="note" style="text-align:left;margin:8px 0 0">按首次安装匿名计数，不收集账号或阅读内容；公开计数器可能被刷，仅作参考。</div>'
      + '<button class="setting-row" style="width:100%;text-align:left" data-action="refresh-online">'
      + '<div class="si">' + icon('wifi') + '</div><div class="st"><b>在线人数</b><span id="online-count">点击刷新</span></div>'
      + '<div class="sv">' + icon('refresh') + '</div></button>'
      + '<button class="setting-row" style="width:100%;text-align:left" data-action="check-app-update">'
      + '<div class="si">' + icon('download') + '</div><div class="st"><b>检查更新</b><span>当前 ' + esc(sync(() => native && native.version ? native.version() : '2.0.15', '1.5.0')) + '</span></div>'
      + '<div class="sv">' + icon('right') + '</div></button>'
      + '<button class="setting-row" style="width:100%;text-align:left" data-action="open-feedback">'
      + '<div class="si">' + icon('edit') + '</div><div class="st"><b>问题反馈</b><span>Bug、建议、内容问题，直接发送到服务器</span></div>'
      + '<div class="sv">' + icon('right') + '</div></button>'
      + '<button class="setting-row" style="width:100%;text-align:left" data-action="open-licenses">'
      + '<div class="si">' + icon('info') + '</div><div class="st"><b>开源许可</b><span>Material Symbols · Noto Sans SC · Motion · animate.css</span></div>'
      + '<div class="sv">' + icon('right') + '</div></button>'
      + '<div class="divider"></div>'
      + '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">'
      + '<button class="btn btn-sm btn-ghost" data-action="share-app">分享应用</button>'
      + '<button class="btn btn-sm btn-ghost" data-action="exit-app">退出</button>'
      + '</div></div></div></div>'
      + '<div style="height:10px"></div>';
    setTimeout(loadUsage, 80);
    setTimeout(applySettingsModule, 0);
    return { html: shell(content, 'settings', 'screen-flush'), tab: 'settings' };
  }
  async function loadUsage(force) {
    const u = state.usage;
    if (u.loading) return;
    u.loading = true;
    const el = $('#usage-count');
    if (el) el.textContent = '正在获取…';
    try {
      const raw = await invoke('usageCount');
      const j = JSON.parse(raw);
      u.count = Number(j.count) || 0;
      u.error = '';
    } catch (e) {
      u.error = e.message || '暂时无法获取';
    }
    u.loading = false;
    const el2 = $('#usage-count');
    if (el2) el2.textContent = u.error ? '暂时无法获取' : ('约 ' + (u.count || 0).toLocaleString('zh-CN') + ' 次安装');
  }
  function settingRow(ic, title, sub, action, trailing) {
    return '<button class="setting-row" style="width:100%;text-align:left" data-action="' + action + '">'
      + '<div class="si">' + icon(ic) + '</div><div class="st"><b>' + esc(title) + '</b><span>' + esc(sub) + '</span></div>'
      + '<div class="sv">' + (trailing === 'chevron' ? icon('right') : '') + '</div></button>';
  }
  function readerSummary() {
    const r = settings.reader;
    const mode = { zh: '中文', jp: '日文', both: '双语' }[r.mode] || '中文';
    const theme = { paper: '纸白', sepia: '米黄', green: '护眼', dark: '夜间' }[r.theme] || '纸白';
    return mode + ' · ' + theme + ' · ' + r.fontSize + 'px';
  }
  function makeBackup() {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes());
    return {
      filename: 'Novelia-Backup-' + stamp + '.json',
      json: JSON.stringify({
        app: 'novelia-reader',
        version: 1,
        exportedAt: now.toISOString(),
        data: {
          shelf: shelf,
          progress: progress,
          recent: recent,
          settings: settings,
          bookmarks: loadJSON('nr.bookmarks', {}) || {},
          r18: R18_ENABLED && !!state.r18
        }
      })
    };
  }
  async function exportBackup() {
    try {
      saveSettings();
      const b = makeBackup();
      await invokeLong('exportBackup', b.json, b.filename);
      toast('备份已导出');
    } catch (e) {
      if (e.message !== '已取消') toast('导出失败：' + (e.message || '未知错误'));
    }
  }
  async function importBackup() {
    let text;
    try {
      text = await invokeLong('importBackup');
    } catch (e) {
      if (e.message !== '已取消') toast('读取失败：' + (e.message || '未知错误'));
      return;
    }
    let obj;
    try { obj = JSON.parse(text); } catch (e) { toast('不是有效的 JSON 备份'); return; }
    if (!obj || obj.app !== 'novelia-reader' || !obj.data || typeof obj.data !== 'object') {
      toast('这不是 Novelia 阅读的备份文件');
      return;
    }
    const d = obj.data;
    const shelfCount = Array.isArray(d.shelf) ? d.shelf.length : 0;
    const progCount = d.progress && typeof d.progress === 'object' ? Object.keys(d.progress).length : 0;
    const ok = await confirmDialog('恢复备份', '将恢复 ' + shelfCount + ' 本收藏、' + progCount + ' 本阅读进度，并覆盖当前阅读设置。已下载章节不会删除。', '恢复', true);
    if (!ok) return;
    shelf = Array.isArray(d.shelf) ? d.shelf.filter(x => x && x.key && x.provider && x.novel) : [];
    progress = d.progress && typeof d.progress === 'object' ? d.progress : {};
    recent = Array.isArray(d.recent) ? d.recent.filter(x => typeof x === 'string').slice(0, 20) : [];
    if (d.settings && typeof d.settings === 'object') {
      const raw = d.settings;
      const theme = ['auto', 'light', 'dark'].indexOf(raw.theme) >= 0 ? raw.theme : 'auto';
      settings = {
        theme: theme,
        wifiOnly: raw.wifiOnly !== false,
        reader: Object.assign({}, DEFAULT_SETTINGS.reader, raw.reader && typeof raw.reader === 'object' ? raw.reader : {})
      };
      saveSettings();
    }
    saveJSON('nr.shelf', shelf);
    saveJSON('nr.progress', progress);
    saveJSON('nr.recent', recent);
    saveJSON('nr.bookmarks', d.bookmarks && typeof d.bookmarks === 'object' ? d.bookmarks : {});
    loadAuth();
    state.r18 = R18_ENABLED && !!d.r18 && state.auth.loggedIn;
    saveJSON('nr.r18', state.r18);
    applyTheme();
    toast('恢复成功，正在刷新');
    setTimeout(() => location.reload(), 550);
  }

  function showReaderSettings() {
    const r = settings.reader;
    const modes = [['zh', '译文'], ['jp', '原文'], ['both', '双语']];
    const themes = [['paper', '纸白'], ['sepia', '米黄'], ['green', '护眼'], ['dark', '夜间']];
    const engines = [['auto', '自动选择'], ['sakura', 'Sakura'], ['gpt', 'GPT'], ['youdao', '有道'], ['baidu', '百度']];
    const html = '<h2>阅读设置</h2><p class="sheet-sub">会应用到之后打开的所有章节。</p>'
      + '<div class="setting-group"><h3>显示</h3><div class="segmented" style="margin-bottom:10px">'
      + modes.map(m => '<button data-action="rs-mode" data-value="' + m[0] + '" class="' + (r.mode === m[0] ? 'active' : '') + '">' + m[1] + '</button>').join('') + '</div>'
      + '<div class="field"><label>译文引擎</label><select id="rs-engine">' + engines.map(e => '<option value="' + e[0] + '"' + (r.engine === e[0] ? ' selected' : '') + '>' + e[1] + '</option>').join('') + '</select></div></div>'
      + '<div class="setting-group"><h3>排版</h3>'
      + '<div class="setting-row" style="padding:0 0 10px;border:0"><div class="st"><b>字号</b><span><span id="fs-label">' + r.fontSize + '</span> px</span></div></div>'
      + '<input id="rs-font-size" type="range" min="15" max="28" step="1" value="' + r.fontSize + '" style="width:100%">'
      + '<div class="setting-row" style="padding:12px 0 10px;border:0"><div class="st"><b>行距</b><span><span id="lh-label">' + r.lineHeight + '</span> 倍</span></div></div>'
      + '<input id="rs-line-height" type="range" min="1.5" max="2.4" step="0.05" value="' + r.lineHeight + '" style="width:100%">'
      + '<div class="setting-row" style="padding:12px 0 10px;border:0"><div class="st"><b>衬线字体</b><span>更接近纸书排版</span></div><button class="switch ' + (r.serif ? 'on' : '') + '" data-action="rs-serif" aria-label="切换衬线字体"></button></div>'
      + '</div>'
      + '<div class="setting-group"><h3>翻页与显示</h3>'
      + '<div class="field"><label>翻页动画</label><select id="rs-animation">'
      + [['slide', '滑动翻页'], ['fade', '淡入翻页'], ['none', '无动画']].map(a => '<option value="' + a[0] + '"' + ((r.animation || 'slide') === a[0] ? ' selected' : '') + '>' + a[1] + '</option>').join('')
      + '</select></div>'
      + '<div class="setting-row" style="padding:10px 0 4px;border:0"><div class="st"><b>亮度</b><span id="rs-bright-label">' + (r.brightness > 0 ? Math.round(r.brightness * 100) + '%' : '跟随系统') + '</span></div></div>'
      + '<input id="rs-brightness" type="range" min="0" max="100" step="5" value="' + (r.brightness > 0 ? Math.round(r.brightness * 100) : 0) + '" style="width:100%">'
      + '<div class="setting-row" style="padding:6px 0 10px;border:0"><div class="st"><b>屏幕常亮</b><span>阅读时不清屏</span></div><button class="switch ' + (r.keepAwake !== false ? 'on' : '') + '" data-action="rs-awake" aria-label="切换屏幕常亮"></button></div>'
      + '</div>'
      + '<div class="setting-group"><h3>纸张</h3><div class="theme-swatches">'
      + themes.map(t => '<button class="swatch sw-' + t[0] + (r.theme === t[0] ? ' active' : '') + '" data-action="rs-theme" data-value="' + t[0] + '"><span></span>' + t[1] + '</button>').join('') + '</div></div>'
      + '<div class="sample-box" id="rs-sample" style="font-size:' + r.fontSize + 'px;line-height:' + r.lineHeight + ';font-family:' + (r.serif ? 'var(--serif)' : 'var(--font)') + '">　窗外的光线落在桌面上，空气里有一点纸张和咖啡的味道。</div>'
      + '<div class="sheet-actions"><button class="btn btn-primary btn-block" data-action="close-sheet">完成</button></div>';
    showSheet(html);
  }
  function setReaderSetting(k, v) {
    settings.reader[k] = v;
    saveSettings();
    const sample = $('#rs-sample');
    if (sample) {
      sample.style.fontSize = settings.reader.fontSize + 'px';
      sample.style.lineHeight = settings.reader.lineHeight;
      sample.style.fontFamily = settings.reader.serif ? 'var(--serif)' : 'var(--font)';
    }
  }
  async function saveProxyFromForm(silent) {
    const mode = ($('#proxy-mode') || {}).value || 'none';
    const host = ($('#proxy-host') || {}).value || '';
    const port = ($('#proxy-port') || {}).value || '';
    if (mode !== 'none' && (!host.trim() || !/^\d+$/.test(port.trim()))) {
      if (!silent) toast('请填写代理主机和端口');
      return false;
    }
    if (native && native.proxySet) {
      try { native.proxySet(mode, host.trim(), port.trim()); } catch (e) { toast('保存失败'); return false; }
    }
    state.proxy = { mode: mode, host: host.trim(), port: port.trim() };
    state.proxyResult = null;
    if (!silent) toast('代理设置已保存');
    return true;
  }
  async function testProxy() {
    if (state.proxyTesting) return;
    if (!(await saveProxyFromForm(true))) { toast('请先填写有效的代理地址'); return; }
    state.proxyTesting = true;
    state.proxyResult = null;
    render();
    try {
      const body = await invoke('testProxy');
      let r;
      try { r = JSON.parse(body); } catch (e) { r = { ok: true, message: String(body) }; }
      state.proxyResult = r;
    } catch (e) {
      state.proxyResult = { ok: false, message: e.message || '连接失败' };
    }
    state.proxyTesting = false;
    if (state.route.name === 'settings') render();
  }

  function showAgeGate(url) {
    state.webUrl = url || 'https://books.fishhawk.top/';
    showSheet('<h2>' + (R18_ENABLED ? '成人内容确认' : '打开网页版确认') + '</h2>'
      + '<p class="sheet-sub">网页版会打开轻小说机翻机器人原站，可直接登录账号。' + (R18_ENABLED ? 'R18 内容是否可见由原站账号权限决定，本应用不会绕过站点审核。' : '内容权限由原站决定。') + '</p>'
      + '<div class="notice">' + icon('alert') + '<span>' + (R18_ENABLED ? 'R18 内容仅限年满 18 周岁的用户。请确认你已成年，并遵守所在地法律法规；未满 18 岁请勿继续。' : '网页版内容由原站提供，请遵守所在地法律法规与原站条款。') + '</span></div>'
      + '<label class="check-row"><input type="checkbox" id="age-ok"><span>' + (R18_ENABLED ? '我已年满 18 周岁，自愿访问成人内容' : '我已了解网页版由原站提供，并遵守相关条款') + '</span></label>'
      + '<div class="sheet-actions"><button class="btn btn-ghost" data-action="close-sheet">取消</button>'
      + '<button class="btn btn-primary" data-action="confirm-web">进入网页版</button></div>');
  }

  /* ------------------------------------------------------------------ *
   *  Sheets / toast / confirm
   * ------------------------------------------------------------------ */
  function showSheet(html) {
    closeSheet();
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.innerHTML = '<div class="grab"></div><button class="sheet-x" data-action="close-sheet" aria-label="关闭">×</button>' + html;
    document.body.appendChild(scrim);
    document.body.appendChild(sheet);
    scrim.addEventListener('click', closeSheet);
    requestAnimationFrame(() => { scrim.classList.add('show'); sheet.classList.add('show'); });
    state.sheet = { scrim: scrim, sheet: sheet };
  }
  function closeSheet() {
    if (!state.sheet) return;
    const s = state.sheet;
    state.sheet = null;
    s.scrim.classList.remove('show');
    s.sheet.classList.remove('show');
    setTimeout(() => { try { s.scrim.remove(); s.sheet.remove(); } catch (e) {} }, 280);
  }
  function confirmDialog(title, message, okText, danger) {
    return new Promise(resolve => {
      closeConfirm();
      const wrap = document.createElement('div');
      wrap.className = 'confirm-wrap';
      wrap.innerHTML = '<div class="confirm-card animate__animated animate__zoomIn animate__faster"><h3>' + esc(title) + '</h3><p>' + esc(message) + '</p>'
        + '<div style="display:flex;gap:9px"><button class="btn btn-ghost" data-cancel style="flex:1">取消</button>'
        + '<button class="btn ' + (danger ? 'btn-danger' : 'btn-primary') + '" data-ok style="flex:1">' + esc(okText || '确定') + '</button></div></div>';
      document.body.appendChild(wrap);
      state.confirmEl = wrap;
      wrap.querySelector('[data-cancel]').addEventListener('click', () => { closeConfirm(); resolve(false); });
      wrap.querySelector('[data-ok]').addEventListener('click', () => { closeConfirm(); resolve(true); });
      wrap.addEventListener('click', e => { if (e.target === wrap) { closeConfirm(); resolve(false); } });
    });
  }
  function closeConfirm() {
    if (!state.confirmEl) return;
    const el = state.confirmEl;
    state.confirmEl = null;
    try { el.remove(); } catch (e) {}
  }
  let toastTimer = null;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  /* ------------------------------------------------------------------ *
   *  Back button
   * ------------------------------------------------------------------ */
  window.App = {
    handleBack() {
      if (state.locked) return true;
      if (state.sheet) { closeSheet(); return true; }
      if (state.confirmEl) { closeConfirm(); return true; }
      if (state.route.name === 'home') return false;
      if (history.length > 1) { history.back(); return true; }
      location.href = 'home.html';
      return true;
    },
    onResume() {
      refreshDownloads();
      refreshStorage();
      if (state.route.name === 'downloads') { updateDownloadsDom(); }
    }
  };

  /* ------------------------------------------------------------------ *
   *  Events
   * ------------------------------------------------------------------ */
  document.addEventListener('click', async e => {
    const tab = e.target.closest('a.tab');
    if (tab) {
      const href = tab.getAttribute('href') || '';
      if (href.indexOf('home.html') === 0) return; // separate document, reliable home fallback
      e.preventDefault();
      navigate(href || '#/home');
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.getAttribute('data-action');
    const key = el.getAttribute('data-key');
    if (el.hasAttribute('data-href')) {
      navigate(el.getAttribute('data-href'));
      return;
    }
    switch (action) {
      case 'go':
        navigate(el.getAttribute('data-href') || '#/home');
        break;
      case 'back':
        if (state.sheet) { closeSheet(); break; }
        if (state.route.name === 'home') { if (native && native.exit) native.exit(); }
        else if (history.length > 1) history.back();
        else location.href = 'home.html';
        break;
      case 'go-home':
        location.href = 'home.html';
        break;
      case 'go-search':
        navigate('#/search');
        break;
      case 'go-shelf':
        navigate('#/shelf');
        break;
      case 'scroll-home': {
        const list = $('#home-list');
        if (list) list.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'provider': {
        const p = el.getAttribute('data-provider');
        if (state.sheet) closeSheet();
        if (state.home.provider !== p) { state.home.provider = p; state.home.items = []; state.home.pageCount = 1; loadHome(0); }
        break;
      }
      case 'open-source-sheet':
        showSourceSheet();
        break;
      case 'home-feed': {
        const f = el.getAttribute('data-feed') || 'update';
        if (state.home.feed !== f) {
          state.home.feed = f;
          saveJSON('nr.homeFeed', f);
          state.home.items = []; state.home.pageCount = 1;
          loadHome(0);
        }
        break;
      }
      case 'go-downloads':
        navigate('#/downloads');
        break;
      case 'refresh-home':
        loadHome(0);
        break;
      case 'home-page': {
        const page = parseInt(el.getAttribute('data-page') || '0', 10) || 0;
        loadHome(Math.max(0, Math.min(state.home.pageCount - 1, page)));
        break;
      }
      case 'home-go': {
        const input = $('#home-page-input');
        const n = parseInt(input ? input.value : '1', 10) || 1;
        loadHome(Math.max(0, Math.min(state.home.pageCount - 1, n - 1)));
        break;
      }
      case 'retry-home':
        loadHome(0);
        break;
      case 'submit-search': {
        const q = (($('#search-input') || {}).value || '').trim();
        state.search.q = q;
        state.search.provider = state.search.provider || 'all';
        state.search.items = []; state.search.page = 0; state.search.done = false; state.search.ran = false;
        syncSearchUrl();
        if (q || state.search.tags.length) runSearch(true);
        else render();
        break;
      }
      case 'search-provider': {
        state.search.provider = el.getAttribute('data-provider');
        state.search.items = []; state.search.page = 0; state.search.done = false; state.search.ran = false;
        syncSearchUrl();
        if (state.search.q || state.search.tags.length) runSearch(true); else render();
        break;
      }
      case 'search-sort': {
        if (state.sheet) closeSheet();
        state.search.sort = parseInt(el.getAttribute('data-sort') || '0', 10) || 0;
        state.search.items = []; state.search.page = 0; state.search.done = false; state.search.ran = false;
        syncSearchUrl();
        if (state.search.q || state.search.tags.length) runSearch(true); else render();
        break;
      }
      case 'search-type':
        if (state.sheet) closeSheet();
        state.search.type = parseInt(el.getAttribute('data-value') || '0', 10) || 0;
        state.search.items = []; state.search.page = 0; state.search.done = false; state.search.ran = false;
        syncSearchUrl();
        if (state.search.q || state.search.tags.length) runSearch(true); else render();
        break;
      case 'search-translate':
        if (state.sheet) closeSheet();
        state.search.translate = parseInt(el.getAttribute('data-value') || '0', 10) || 0;
        state.search.items = []; state.search.page = 0; state.search.done = false; state.search.ran = false;
        syncSearchUrl();
        if (state.search.q || state.search.tags.length) runSearch(true); else render();
        break;
      case 'recent-search': {
        const q = el.getAttribute('data-q');
        state.search.q = q;
        state.search.tags = [];
        state.search.ran = false;
        syncSearchUrl();
        runSearch(true);
        break;
      }
      case 'toggle-tag':
        toggleTag(el.getAttribute('data-tag'), false);
        break;
      case 'open-tag-sheet':
        openTagSheet();
        break;
      case 'open-search-filters':
        showSearchFilters();
        break;
      case 'clear-tags':
        state.search.tags = [];
        state.search.ran = false;
        state.search.items = []; state.search.page = 0; state.search.done = false;
        syncSearchUrl();
        if (state.search.q) runSearch(true); else render();
        break;
      case 'tag-jump': {
        const tag = el.getAttribute('data-tag');
        if (!tag) break;
        state.search.q = '';
        state.search.provider = 'all';
        state.search.tags = [tag];
        state.search.ran = false;
        state.search.items = []; state.search.page = 0; state.search.done = false;
        navigate('#/search?p=all&t=' + encodeURIComponent(tag));
        break;
      }
      case 'settings-module':
        state.settingsModule = el.getAttribute('data-module') || 'general';
        applySettingsModule();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      case 'open-forum':
        openForum();
        break;
      case 'forum-retry':
        loadForum(0);
        break;
      case 'forum-more':
        loadForum((state.forum.page || 0) + 1);
        break;
      case 'forum-sort':
        state.forum.sort = el.getAttribute('data-sort') || 'active';
        loadForum(0);
        break;
      case 'forum-search':
        forumSearch();
        break;
      case 'forum-login':
        forumLoginSheet();
        break;
      case 'forum-register':
        forumRegisterSheet();
        break;
      case 'forum-send-otp':
        forumSendOtp();
        break;
      case 'forum-do-register':
        forumDoRegister();
        break;
      case 'forum-do-login':
        forumDoLogin();
        break;
      case 'forum-logout':
        forumLogout();
        break;
      case 'forum-new-post':
        forumNewPostSheet();
        break;
      case 'forum-create-post':
        forumCreatePost();
        break;
      case 'forum-reply':
        forumReply();
        break;
      case 'forum-reload-post':
        if (state.forum.post) loadForumPost(state.forum.post.id);
        break;
      case 'forum-back':
        navigate('#/forum');
        break;
      case 'open-forum-post':
        navigate('#/forum/' + el.getAttribute('data-id'));
        break;
      case 'open-web-gate':
        showAgeGate('https://books.fishhawk.top/');
        break;
      case 'confirm-web': {
        const cb = $('#age-ok');
        if (!cb || !cb.checked) { toast(R18_ENABLED ? '请先确认你已年满 18 周岁' : '请先确认已了解相关条款'); break; }
        closeSheet();
        if (native && native.openWeb) {
          try { native.openWeb(state.webUrl || 'https://books.fishhawk.top/'); } catch (e) { toast('无法打开网页版'); }
        } else toast('请在 App 内打开网页版');
        break;
      }
      case 'search-page': {
        const page = parseInt(el.getAttribute('data-page') || '0', 10) || 0;
        runSearch(false, Math.max(0, Math.min(state.search.pageCount - 1, page)));
        break;
      }
      case 'search-go': {
        const input = $('#search-page-input');
        const n = parseInt(input ? input.value : '1', 10) || 1;
        runSearch(false, Math.max(0, Math.min(state.search.pageCount - 1, n - 1)));
        break;
      }
      case 'load-more-search':
        if (state.search.q || state.search.tags.length) runSearch(false);
        break;
      case 'retry-search':
        if (state.search.q || state.search.tags.length) runSearch(true, state.search.page || 0);
        break;
      case 'read': {
        const idx = parseInt(el.getAttribute('data-index') || '-1', 10);
        if (idx < 0 || !state.book || !state.book.toc[idx]) { toast('暂无已译章节'); break; }
        const ch = state.book.toc[idx];
        openReader(state.book._provider, state.book._novel, ch.chapterId, idx, ch.titleZh || ch.titleJp, state.book._key);
        break;
      }
      case 'chapter': {
        const idx = parseInt(el.getAttribute('data-index') || '-1', 10);
        if (idx < 0 || !state.book || !state.book.toc[idx]) break;
        const ch = state.book.toc[idx];
        if (!ch.chapterId) { toast('这一章还没有译文'); break; }
        openReader(state.book._provider, state.book._novel, ch.chapterId, idx, ch.titleZh || ch.titleJp, state.book._key);
        break;
      }
      case 'toc-more':
        state.tocLimit += 150;
        { const list = $('#toc-list'); if (list) list.innerHTML = tocListHtml(); }
        break;
      case 'toc-toggle':
        state.tocCollapsed = !state.tocCollapsed;
        render();
        break;
      case 'toc-group-toggle': {
        const gi = parseInt(el.getAttribute('data-group') || '0', 10) || 0;
        const groups = tocGroups();
        const g = groups[gi];
        const prog = state.book ? progress[state.book._key] : null;
        const hasCurrent = g && prog && g.items.some(x => x.item.chapterId === prog.chapterId);
        const cur = state.tocGroupsOpen[gi] != null ? state.tocGroupsOpen[gi] : (hasCurrent || gi === 0);
        state.tocGroupsOpen[gi] = !cur;
        { const list = $('#toc-list'); if (list) list.innerHTML = tocListHtml(); }
        break;
      }
      case 'intro-toggle': {
        const t = $('#intro-text');
        if (t) {
          t.classList.toggle('open');
          const opened = t.classList.contains('open');
          el.innerHTML = icon(opened ? 'up' : 'down');
          el.setAttribute('aria-label', opened ? '收起简介' : '展开全部简介');
          el.setAttribute('title', opened ? '收起' : '展开全部');
        }
        break;
      }
      case 'download-sheet':
        downloadSheet();
        break;
      case 'dl-choice':
        state.dlChoice = parseInt(el.getAttribute('data-limit') || '0', 10);
        state.dlChoiceSet = true;
        $$('.opt').forEach(x => x.classList.toggle('active', x === el));
        break;
      case 'download-start': {
        if (!state.book) break;
        const p = state.book._provider, n = state.book._novel;
        let limit = state.dlChoice || 0;
        let start = 0, end = 0;
        const startRaw = parseInt((($('#dl-start') || {}).value || '0'), 10) || 0;
        const endRaw = parseInt((($('#dl-end') || {}).value || '0'), 10) || 0;
        if (startRaw > 0 || endRaw > 0) {
          start = startRaw > 0 ? startRaw : 1;
          end = endRaw > 0 ? endRaw : 0;
          limit = 0;
          const total = (state.book.toc || []).length;
          if (start < 1 || start > total) { toast('起始章超出范围'); break; }
          if (end > 0 && (end < start || end > total)) { toast('结束章范围不正确'); break; }
        }
        const wifiOnly = !!($('#wifi-only') || {}).checked;
        settings.wifiOnly = wifiOnly;
        saveSettings();
        if (wifiOnly && native && native.isWifi && !native.isWifi()) {
          const ok = await confirmDialog('当前不是 Wi-Fi', '你开启了仅 Wi-Fi 下载。继续会使用移动数据，是否继续？', '继续下载', false);
          if (!ok) break;
        }
        if (native && native.requestNotifications) { try { native.requestNotifications(); } catch (e) {} }
        let dlKey = '';
        if (native && native.download) { try { dlKey = native.download(p, n, limit, start, end) || ''; } catch (e) { dlKey = ''; } }
        if (!dlKey) { toast('启动下载失败，请检查网络或存储空间'); break; }
        closeSheet();
        toast('已加入下载队列');
        refreshDownloads();
        setTimeout(() => { if (state.route.name === 'book') render(); }, 400);
        break;
      }
      case 'continue-reading': {
        const p = latestProgress();
        if (p) openFromProgress(p);
        break;
      }
      case 'toggle-simple-mode':
        settings.simpleMode = !settings.simpleMode;
        saveSettings(); render(); toast(settings.simpleMode ? '已开启简洁模式' : '已关闭简洁模式');
        break;
      case 'toggle-auto-subscribe':
        settings.autoSubscribe = settings.autoSubscribe === false;
        saveSettings(); render(); toast(settings.autoSubscribe ? '收藏将自动订阅' : '收藏不再自动订阅');
        break;
      case 'toggle-auto-check':
        settings.autoCheckShelf = settings.autoCheckShelf === false;
        saveSettings(); render(); toast(settings.autoCheckShelf ? '启动时会检查更新' : '已关闭自动检查');
        break;
      case 'toggle-auto-download':
        settings.autoDownloadNew = !settings.autoDownloadNew;
        saveSettings(); render(); toast(settings.autoDownloadNew ? '新增章节会自动下载' : '已关闭自动下载');
        break;
      case 'toggle-shelf':
        toggleShelfCurrent();
        break;
      case 'share-book':
        shareCurrent();
        break;
      case 'retry-book':
        if (state.bookRef) { state.book = null; loadBook(state.bookRef.provider, state.bookRef.novelId); }
        break;
      case 'shelf-read':
        shelfRead(key);
        break;
      case 'go-stats':
        navigate('#/stats');
        break;
      case 'annual-report':
        annualReport();
        break;
      case 'share-report':
        if (native && native.share) native.share(el.getAttribute('data-text') || '');
        else if (navigator.share) navigator.share({ text: el.getAttribute('data-text') || '' }).catch(() => {});
        break;
      case 'shelf-check':
        checkShelfUpdates(true);
        break;
      case 'import-local':
        importLocalBooks();
        break;
      case 'shelf-manage-toggle':
        state.shelfManage = !state.shelfManage;
        state.shelfSelected = new Set();
        render();
        break;
      case 'shelf-view': {
        const dv = el.getAttribute('data-view');
        const v = (dv === 'list' || dv === 'spine') ? dv : 'grid';
        state.shelfView = v;
        saveJSON('nr.shelfView', v);
        render();
        break;
      }
      case 'shelf-spine-prev':
        spine3dStep(-1);
        break;
      case 'shelf-spine-next':
        spine3dStep(1);
        break;
      case 'shelf-spine-pick':
        spine3dSpringTo(parseInt(el.getAttribute('data-index') || '0', 10) || 0);
        break;
      case 'shelf-filter': {
        const kind = el.getAttribute('data-kind') || 'status';
        const val = el.getAttribute('data-value') || 'all';
        if (kind === 'cat') state.shelfFilter.cat = val;
        else if (kind === 'tag') state.shelfFilter.tag = val;
        else if (kind === 'sort') state.shelfFilter.sort = val;
        else state.shelfFilter.status = val;
        if (state.sheet) closeSheet();
        render();
        break;
      }
      case 'open-shelf-filters':
        showShelfFilters();
        break;
      case 'shelf-add-category': {
        const name = String(prompt('新分类名称') || '').trim();
        if (name && categories.indexOf(name) < 0) { categories.push(name); saveShelf(); render(); }
        break;
      }
      case 'shelf-select': {
        const k = el.getAttribute('data-key');
        if (state.shelfSelected.has(k)) state.shelfSelected.delete(k); else state.shelfSelected.add(k);
        render();
        break;
      }
      case 'shelf-card':
        if (state.shelfManage) {
          const k = el.getAttribute('data-key');
          if (state.shelfSelected.has(k)) state.shelfSelected.delete(k); else state.shelfSelected.add(k);
          render();
        }
        break;
      case 'shelf-select-all':
        if (state.shelfSelected.size === shelfFiltered().length) state.shelfSelected = new Set();
        else state.shelfSelected = new Set(shelfFiltered().map(x => x.key));
        render();
        break;
      case 'shelf-edit':
        openShelfEdit(key);
        break;
      case 'save-shelf-edit':
        saveShelfEdit(key);
        break;
      case 'toggle-se-sub': {
        const b = $('#se-sub'); if (b) b.classList.toggle('on');
        break;
      }
      case 'toggle-se-auto': {
        const b = $('#se-auto'); if (b) b.classList.toggle('on');
        break;
      }
      case 'bulk-category':
        openBulkSheet('category');
        break;
      case 'bulk-status':
        openBulkSheet('status');
        break;
      case 'apply-bulk-category': {
        const c = el.getAttribute('data-value') || '未分类';
        shelf.forEach(x => { if (state.shelfSelected.has(x.key)) x.category = c; });
        saveShelf(); closeSheet(); render(); toast('已修改分类');
        break;
      }
      case 'apply-bulk-status': {
        const v = el.getAttribute('data-value') || 'reading';
        shelf.forEach(x => { if (state.shelfSelected.has(x.key)) x.status = v; });
        saveShelf(); closeSheet(); render(); toast('已修改状态');
        break;
      }
      case 'bulk-subscribe':
        if (!state.shelfSelected.size) { toast('先选择书籍'); break; }
        shelf.forEach(x => { if (state.shelfSelected.has(x.key)) { x.subscribe = true; x.newChapters = x.newChapters || 0; } });
        saveShelf(); render(); toast('已恢复订阅');
        break;
      case 'bulk-remove': {
        if (!state.shelfSelected.size) { toast('先选择书籍'); break; }
        const ok = await confirmDialog('批量移出', '将移出 ' + state.shelfSelected.size + ' 本书，阅读进度和下载保留。', '移出', true);
        if (ok) {
          shelf = shelf.filter(x => !state.shelfSelected.has(x.key));
          state.shelfSelected = new Set();
          saveShelf(); render(); toast('已移出');
        }
        break;
      }
      case 'shelf-open': {
        const item = shelfBook(key);
        if (item) navigate('#/book/' + encodePath(item.provider) + '/' + encodePath(item.novel));
        break;
      }
      case 'shelf-remove': {
        const item = shelfBook(key);
        if (!item) break;
        const ok = await confirmDialog('移出书架', '只会移除收藏，阅读进度和已下载文件都会保留。', '移出', true);
        if (ok) { shelf = shelf.filter(x => x.key !== key); state.shelfSelected.delete(key); saveShelf(); toast('已移出书架'); render(); }
        break;
      }
      case 'refresh-downloads':
        refreshDownloads(); updateDownloadsDom(true); toast('已刷新');
        break;
      case 'dl-manage-toggle':
        state.dlManage = !state.dlManage;
        state.dlSelected = new Set();
        render();
        break;
      case 'dl-select': {
        const k = el.getAttribute('data-key');
        if (state.dlSelected.has(k)) state.dlSelected.delete(k); else state.dlSelected.add(k);
        render();
        break;
      }
      case 'dl-card':
        if (state.dlManage) {
          const k = el.getAttribute('data-key');
          if (state.dlSelected.has(k)) state.dlSelected.delete(k); else state.dlSelected.add(k);
          render();
        }
        break;
      case 'dl-select-all':
        if (state.dlSelected.size === state.downloads.length) state.dlSelected = new Set();
        else state.dlSelected = new Set(state.downloads.map(x => x.key));
        render();
        break;
      case 'export-selected':
        showDownloadExportSheet();
        break;
      case 'export-selected-format':
        exportSelected(el.getAttribute('data-format') || 'txt');
        break;
      case 'pause-dl':
        if (native && native.pause) { try { native.pause(key); } catch (e) {} }
        toast('正在暂停…');
        setTimeout(() => { refreshDownloads(); updateDownloadsDom(); }, 500);
        break;
      case 'resume-dl': {
        const item = dlByKey(key);
        if (!item) break;
        let resumed = '';
        if (native && native.resume) { try { resumed = native.resume(item.providerId, item.novelId, item.limit || 0, item.rangeStart || 1, item.rangeEnd || 0) || ''; } catch (e) { resumed = ''; } }
        if (!resumed) { toast('继续下载失败，请检查网络或存储空间'); break; }
        toast('已继续下载');
        setTimeout(() => { refreshDownloads(); updateDownloadsDom(); }, 500);
        break;
      }
      case 'check-update': {
        const item = dlByKey(key);
        if (!item) break;
        try {
          const metaRaw = sync(() => native.meta(key), '');
          const meta = metaRaw ? JSON.parse(metaRaw) : {};
          const oldCount = (meta.toc || []).length;
          const detail = await apiJson('novel/' + encodePath(item.providerId) + '/' + encodePath(item.novelId));
          const newCount = (detail.toc || []).length;
          if (newCount > oldCount) {
            const ok = await confirmDialog('发现更新', '新增 ' + (newCount - oldCount) + ' 章。现在下载新章节吗？', '下载更新', false);
            if (ok) {
              let started = '';
              if (native && native.download) { try { started = native.download(item.providerId, item.novelId, 0, oldCount + 1, 0) || ''; } catch (e) { started = ''; } }
              if (!started) { toast('启动补更下载失败'); break; }
              toast('已加入补更队列');
              setTimeout(() => { refreshDownloads(); updateDownloadsDom(); }, 500);
            }
          } else {
            toast('暂无新章节');
          }
        } catch (e) { toast(e.message || '检查更新失败'); }
        break;
      }
      case 'read-dl':
        openDownloaded(key);
        break;
      case 'open-dl-book':
        openDownloadedDetail(key);
        break;
      case 'delete-dl': {
        const item = dlByKey(key);
        if (!item) break;
        const isLocalItem = item.providerId === 'local';
        const ok = await confirmDialog(isLocalItem ? '删除本地书籍' : '删除下载',
          isLocalItem ? ('将删除本地导入的《' + (item.titleZh || item.titleJp) + '》，书架中的对应条目也会移除，阅读进度保留。')
            : ('将删除《' + (item.titleZh || item.titleJp) + '》的全部本地章节，阅读进度保留。'), '删除', true);
        if (ok) {
          if (native && native.remove) { try { native.remove(key); } catch (e) {} }
          if (isLocalItem) {
            shelf = shelf.filter(x => !(x.provider === 'local' && (x.key === key || x.novel === key)));
            saveShelf();
          }
          refreshDownloads();
          if (state.route.name === 'downloads') updateDownloadsDom(); else render();
          toast(isLocalItem ? '已删除本地书籍' : '已删除');
        }
        break;
      }
      case 'refresh-online':
        loadOnline();
        break;
      case 'refresh-usage':
        loadUsage(true);
        break;
      case 'clear-downloads': {
        const ok = await confirmDialog('清空所有下载', '这会删除应用内缓存的全部章节，释放空间。书架和进度不变。', '清空', true);
        if (ok) {
          if (native && native.clearAll) { try { native.clearAll(); } catch (e) {} }
          const before = shelf.length;
          shelf = shelf.filter(x => x.provider !== 'local');
          if (shelf.length !== before) saveShelf();
          refreshDownloads(); render(); toast('已清空下载');
        }
        break;
      }
      case 'toggle-r18':
        if (!R18_ENABLED) { toast('该版本不提供 R18 内容'); break; }
        if (state.r18) {
          saveR18(false);
          toast('R18 已关闭');
          reloadR18();
        } else {
          showR18Gate();
        }
        break;
      case 'confirm-r18': {
        if (!R18_ENABLED) { toast('该版本不提供 R18 内容'); break; }
        const cb = $('#r18-ok');
        if (!cb || !cb.checked) { toast('请先确认你已年满 18 周岁'); break; }
        loadAuth();
        if (state.auth.loggedIn) {
          saveR18(true);
          closeSheet();
          toast('R18 已开启');
          reloadR18();
        } else {
          state.pendingR18 = true;
          showLoginSheet();
        }
        break;
      }
      case 'open-login':
        showLoginSheet();
        break;
      case 'open-privacy':
        showPrivacySheet();
        break;
      case 'privacy-enable': {
        const pin = (($('#privacy-new') || {}).value || '').trim();
        const confirm = (($('#privacy-confirm') || {}).value || '').trim();
        if (!/^[0-9]{4,8}$/.test(pin)) { toast('PIN 需要 4-8 位数字'); break; }
        if (pin !== confirm) { toast('两次输入不一致'); break; }
        const r = native && native.privacySetPin ? native.privacySetPin(pin) : '请在 App 内设置';
        if (r !== 'ok') { toast(r || '设置失败'); break; }
        loadPrivacy();
        toast('隐私锁已开启');
        closeSheet();
        render();
        break;
      }
      case 'privacy-disable': {
        const pin = (($('#privacy-old') || {}).value || '').trim();
        const r = native && native.privacyClear ? native.privacyClear(pin) : '请在 App 内操作';
        if (r !== 'ok') { toast(r || 'PIN 不正确'); break; }
        loadPrivacy();
        state.locked = false;
        toast('隐私锁已关闭');
        closeSheet();
        render();
        break;
      }
      case 'privacy-recents':
        if (native && native.privacyHideRecents) {
          const next = !(state.privacy.hideRecents !== false);
          try { native.privacyHideRecents(next); } catch (e) {}
          state.privacy.hideRecents = next;
          el.classList.toggle('on', next);
          toast(next ? '已隐藏最近任务预览' : '已允许最近任务预览');
        }
        break;
      case 'unlock-pin': {
        const input = $('#lock-pin');
        const pin = input ? String(input.value || '').trim() : '';
        const ok = native && native.privacyVerify ? native.privacyVerify(pin) : false;
        if (ok) {
          state.locked = false;
          state.hiddenAt = 0;
          state.autoUpdateChecked = false;
          render();
          setTimeout(maybeAutoCheckUpdate, 300);
    setInterval(() => {
      if (!state.locked && !state.pendingUpdate && !state.appUpdate.checking) checkAppUpdate(false);
    }, 15 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !state.locked && !state.pendingUpdate) checkAppUpdate(false);
    });
    setTimeout(() => {
      if (!settings.autoCheckShelf || state.locked || !shelf.some(x => x.subscribe)) return;
      let last = 0; try { last = Number(localStorage.getItem('nr.subCheckAt') || 0) || 0; } catch (e) {}
      if (Date.now() - last > 30 * 60 * 1000) checkShelfUpdates(false);
    }, 5000);
        } else {
          const err = $('#lock-error');
          if (err) err.textContent = 'PIN 不正确';
          if (input) { input.value = ''; try { input.focus(); } catch (e) {} }
        }
        break;
      }
      case 'export-backup':
        exportBackup();
        break;
      case 'import-backup':
        importBackup();
        break;
      case 'open-auth-register':
        showAuthRegisterSheet();
        break;
      case 'auth-send-otp':
        authSendOtp();
        break;
      case 'auth-do-register':
        authRegister();
        break;
      case 'login-submit': {
        const user = (($('#login-user') || {}).value || '').trim();
        const pass = (($('#login-pass') || {}).value || '');
        if (!user || !pass) { toast('请填写用户名和密码'); break; }
        const btn = $('#login-btn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> 登录中'; }
        try {
          const raw = await invoke('authLogin', user, pass);
          state.auth = parseAuthResponse(raw);
          recordAccountInfo();
          const pending = state.pendingR18;
          state.pendingR18 = false;
          if (pending && state.auth.loggedIn) {
            saveR18(true);
            closeSheet();
            toast('登录成功，R18 已开启');
            reloadR18();
          } else {
            closeSheet();
            toast(state.auth.loggedIn ? '登录成功' : '登录失败');
            render();
          }
        } catch (e) {
          toast(e.message || '登录失败');
          if (btn) { btn.disabled = false; btn.textContent = '登录'; }
        }
        break;
      }
      case 'logout-account':
        if (native && native.authLogout) { try { native.authLogout(); } catch (e) {} }
        state.auth = { loggedIn: false, user: '', canR18: false, ageDays: 0 };
        state.r18 = false;
        saveJSON('nr.r18', false);
        closeSheet();
        toast('已退出登录');
        render();
        break;
      case 'login-web':
        closeSheet();
        if (native && native.openWeb) { try { native.openWeb('https://books.fishhawk.top/'); } catch (e) {} }
        break;
      case 'wenku-search': {
        const input = $('#wenku-search');
        state.wenku.query = input ? String(input.value || '').trim() : '';
        loadWenku(0);
        break;
      }
      case 'wenku-level':
        state.wenku.level = parseInt(el.getAttribute('data-level') || '0', 10) || 0;
        loadWenku(0);
        break;
      case 'wenku-page': {
        const page = parseInt(el.getAttribute('data-page') || '0', 10) || 0;
        loadWenku(Math.max(0, Math.min(state.wenku.pageCount - 1, page)));
        break;
      }
      case 'wenku-go': {
        const input = $('#wenku-page-input');
        const n = parseInt(input ? input.value : '1', 10) || 1;
        loadWenku(Math.max(0, Math.min(state.wenku.pageCount - 1, n - 1)));
        break;
      }
      case 'retry-wenku':
        loadWenku(state.wenku.page || 0);
        break;
      case 'retry-wenku-book':
        if (state.wenkuBookId) { state.wenkuBook = null; loadWenkuBook(state.wenkuBookId); }
        break;
      case 'wenku-read':
        readWenkuVolume(el.getAttribute('data-id'), el.getAttribute('data-vid'), el.getAttribute('data-translator'), el.getAttribute('data-title'));
        break;
      case 'wenku-toggle-shelf':
        wenkuToggleShelf(el.getAttribute('data-id') || state.wenkuBookId);
        break;
      case 'wenku-web':
        if (native && native.openWeb) { try { native.openWeb('https://books.fishhawk.top/wenku/' + encodePath(el.getAttribute('data-id') || '')); } catch (e) {} }
        break;
      case 'open-comments':
        openComments();
        break;
      case 'check-app-update':
        checkAppUpdate(true);
        break;
      case 'open-feedback':
        openFeedback();
        break;
      case 'open-licenses':
        showSheet('<h2>开源许可与版权声明</h2><p class="sheet-sub">本应用使用了以下开源项目与字体，许可证文本随应用内置。</p>'
          + '<div class="license-box">'
          + '<b>Material Symbols Rounded</b><span>Google · Apache License 2.0</span>'
          + '<b>Noto Sans SC</b><span>Google Fonts · SIL Open Font License 1.1</span>'
          + '<b>Motion</b><span>Framer / Motion.dev · MIT License</span>'
          + '<b>animate.css</b><span>Animate.css · MIT License</span>'
          + '<b>轻小说文库 Android 设计参考</b><span>MewX / light-novel-library_Wenku8_Android · UI 设计规范参考，未使用其品牌图标与素材</span>'
          + '</div>'
          + '<div class="sheet-actions"><button class="btn btn-primary btn-block" data-action="close-sheet">关闭</button></div>');
        break;
      case 'send-feedback-server':
        sendFeedbackServer();
        break;
      case 'copy-feedback':
        copyFeedback();
        break;
      case 'do-app-update': {
        const info = state.pendingUpdate;
        if (!info) break;
        const btn = $('#app-update-btn');
        if (btn) { btn.disabled = true; btn.textContent = '下载中…'; }
        try {
          await invoke('installUpdate', info.apkUrl, info.sha256 || '');
          toast('已打开安装器，请确认安装');
          closeSheet();
        } catch (e) {
          if (btn) { btn.disabled = false; btn.textContent = '下载并安装'; }
          toast(e.message || '更新失败');
        }
        break;
      }
      case 'load-more-comments':
        loadComments(false, state.comments.page + 1);
        break;
      case 'comment-prev':
        loadComments(false, state.comments.page - 1);
        break;
      case 'comment-next':
        loadComments(false, state.comments.page + 1);
        break;
      case 'comment-go': {
        const input = $('#comment-page-input');
        const n = parseInt(input ? input.value : '1', 10) || 1;
        loadComments(false, n);
        break;
      }
      case 'retry-comment-list':
        loadComments(true);
        break;
      case 'retry-comment-preview':
        loadCommentPreview(true);
        break;
      case 'comment-reply': {
        state.commentRoot = parseInt(el.getAttribute('data-id') || '0', 10) || 0;
        state.commentReplyName = el.getAttribute('data-user') || '';
        updateComposer();
        const input = $('#comment-input');
        if (input) { try { input.focus(); } catch (e) {} }
        break;
      }
      case 'cancel-reply':
        state.commentRoot = 0;
        state.commentReplyName = '';
        updateComposer();
        break;
      case 'send-comment': {
        if (!state.auth.loggedIn) { showLoginSheet(); break; }
        const input = $('#comment-input');
        const text = input ? String(input.value || '').trim() : '';
        if (!text) { toast('先写点内容'); break; }
        if (!state.book) break;
        const key = commentKey(state.book._provider, state.book._novel);
        const btn = $('#comment-send');
        if (btn) { btn.disabled = true; btn.textContent = '发送中…'; }
        try {
          await invoke('commentSend', key, text, state.commentRoot || 0);
          state.commentRoot = 0;
          state.commentReplyName = '';
          updateComposer();
          toast('评论已发送');
          loadComments(true);
        } catch (e) {
          toast(e.message || '发送失败');
          if (btn) { btn.disabled = false; btn.textContent = '发送'; }
        }
        break;
      }
      case 'comment-web': {
        const url = el.getAttribute('data-url') || 'https://books.fishhawk.top/';
        if (native && native.openWeb) { try { native.openWeb(url); } catch (e) { toast('无法打开网页版'); } }
        else toast('请在 App 内打开网页版');
        break;
      }
      case 'set-relay': {
        state.relay = el.getAttribute('data-value') || 'auto';
        if (native && native.relaySet) { try { native.relaySet(state.relay); } catch (e) {} }
        $$('[data-action="set-relay"]').forEach(x => x.classList.toggle('active', x === el));
        toast(state.relay === 'off' ? '已关闭中转加速' : (state.relay === 'on' ? '已强制使用中转加速' : '直连失败时自动使用中转加速'));
        break;
      }
      case 'set-theme':
        settings.theme = el.getAttribute('data-value');
        saveSettings(); applyTheme(); render();
        break;
      case 'open-reader-settings':
        showReaderSettings();
        break;
      case 'rs-mode':
        setReaderSetting('mode', el.getAttribute('data-value'));
        $$('[data-action="rs-mode"]').forEach(x => x.classList.toggle('active', x === el));
        break;
      case 'rs-theme':
        setReaderSetting('theme', el.getAttribute('data-value'));
        $$('[data-action="rs-theme"]').forEach(x => x.classList.toggle('active', x === el));
        break;
      case 'rs-serif':
        setReaderSetting('serif', !settings.reader.serif);
        el.classList.toggle('on', settings.reader.serif);
        break;
      case 'rs-awake':
        setReaderSetting('keepAwake', settings.reader.keepAwake === false);
        el.classList.toggle('on', settings.reader.keepAwake !== false);
        break;
      case 'save-proxy':
        if (await saveProxyFromForm(false)) render();
        break;
      case 'test-proxy':
        testProxy();
        break;
      case 'open-site':
        if (native && native.openExternal) { try { native.openExternal('https://books.fishhawk.top/'); } catch (e) {} }
        break;
      case 'share-app':
        if (native && native.share) { try { const v = sync(() => native && native.version ? native.version() : '2.0.15', ''); native.share('Novelia 阅读 ' + v + ' · 轻小说机翻阅读器\n多书源 / 文库 EPUB / 插图阅读 / 离线缓存 / 原生论坛 / 本地导入\nAndroid 下载：https://chlu7476-cpu.github.io/novelia-reader/\n需要自备可用的网络工具/VPN；非官方客户端，内容版权归原作者与站点。'); } catch (e) {} }
        break;
      case 'exit-app':
        if (native && native.exit) { try { native.exit(); } catch (e) {} }
        break;
      case 'dismiss-notice':
        try { localStorage.setItem('nr.noticeSeen', el.getAttribute('data-id') || ''); } catch (e) {}
        closeSheet();
        break;
      case 'close-sheet':
        closeSheet();
        break;
      default:
        if (window.Novelia && window.Novelia.ext && window.Novelia.ext.actions && typeof window.Novelia.ext.actions[action] === 'function') {
          try { await window.Novelia.ext.actions[action](el, e); } catch (err) {}
        }
        break;
    }
  });

  document.addEventListener('submit', e => {
    if (e.target && e.target.id === 'search-form') {
      e.preventDefault();
      const btn = $('[data-action="submit-search"]');
      if (btn) btn.click();
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target && e.target.id === 'search-input') {
      e.preventDefault();
      const btn = $('[data-action="submit-search"]');
      if (btn) btn.click();
    } else if (e.key === 'Enter' && e.target && e.target.id === 'wenku-search') {
      e.preventDefault();
      const btn = $('[data-action="wenku-search"]');
      if (btn) btn.click();
    }
  });
  document.addEventListener('input', e => {
    if (e.target && e.target.id === 'spine-range') {
      spine3dStopAnim();
      spine3d.focus = parseFloat(e.target.value) || 0;
      spine3dRender();
      return;
    }
    if (e.target && e.target.id === 'shelf-q') {
      state.shelfFilter.q = e.target.value;
      const cards = $('.shelf-filtered-list');
      render();
      const input = $('#shelf-q');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    } else if (e.target && e.target.id === 'toc-search') {
      state.tocQuery = e.target.value;
      state.tocLimit = 120;
      const list = $('#toc-list');
      if (list) list.innerHTML = tocListHtml();
    } else if (e.target && e.target.id === 'rs-font-size') {
      setReaderSetting('fontSize', parseInt(e.target.value, 10) || 18);
      const l = $('#fs-label'); if (l) l.textContent = settings.reader.fontSize;
    } else if (e.target && e.target.id === 'rs-line-height') {
      setReaderSetting('lineHeight', parseFloat(e.target.value) || 1.95);
      const l = $('#lh-label'); if (l) l.textContent = settings.reader.lineHeight;
    } else if (e.target && e.target.id === 'rs-brightness') {
      const v = parseInt(e.target.value, 10) || 0;
      setReaderSetting('brightness', v <= 0 ? -1 : v / 100);
      const l = $('#rs-bright-label'); if (l) l.textContent = v <= 0 ? '跟随系统' : v + '%';
    }
  });
  document.addEventListener('change', e => {
    if (e.target && e.target.id === 'shelf-cat') {
      state.shelfFilter.cat = e.target.value; render(); return;
    }
    if (e.target && e.target.id === 'shelf-tag') {
      state.shelfFilter.tag = e.target.value; render(); return;
    }
    if (e.target && e.target.id === 'shelf-sort') {
      state.shelfFilter.sort = e.target.value; render(); return;
    }
    if (e.target && e.target.id === 'spine-range') {
      spine3dSpringTo(Math.round(parseFloat(e.target.value) || 0)); return;
    }
    if (e.target && e.target.id === 'rs-engine') {
      setReaderSetting('engine', e.target.value);
    } else if (e.target && e.target.id === 'rs-animation') {
      setReaderSetting('animation', e.target.value);
    }
  });

  window.addEventListener('hashchange', onRoute);
  document.addEventListener('pointerdown', function (e) {
    const host = e.target && e.target.closest ? e.target.closest('button:not(.tab), .book-row, .home-module, .forum-item, .wenku-card, .chip, .shelf-card, .dl-card') : null;
    if (!host || host.disabled) return;
    try {
      const r = host.getBoundingClientRect();
      const size = Math.max(r.width, r.height) * 1.7;
      const ink = document.createElement('span');
      ink.className = 'ripple-ink';
      ink.style.width = ink.style.height = size + 'px';
      const cx = (typeof e.clientX === 'number' && e.clientX) ? e.clientX : r.left + r.width / 2;
      const cy = (typeof e.clientY === 'number' && e.clientY) ? e.clientY : r.top + r.height / 2;
      ink.style.left = (cx - r.left - size / 2) + 'px';
      ink.style.top = (cy - r.top - size / 2) + 'px';
      host.appendChild(ink);
      setTimeout(function () { try { ink.remove(); } catch (err) {} }, 640);
    } catch (err) {}
  }, { passive: true });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { state.hiddenAt = Date.now(); return; }
    sendHeartbeat();
    if (state.privacy.hasPin && !state.locked && state.hiddenAt && Date.now() - state.hiddenAt > 60000) {
      state.locked = true;
      render();
    }
    state.hiddenAt = 0;
  });
  document.addEventListener('keydown', function (e) {
    if (state.locked && e.key === 'Enter' && e.target && e.target.id === 'lock-pin') {
      e.preventDefault();
      const btn = document.querySelector('[data-action="unlock-pin"]');
      if (btn) btn.click();
    }
  });
  let scrollRaf = 0;
  window.addEventListener('scroll', function () {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(function () {
      scrollRaf = 0;
      document.body.classList.toggle('scrolled', window.scrollY > 8);
    });
  }, { passive: true });
  window.addEventListener('pageshow', function () {
    // Returning from the reader via bfcache: refresh local progress and theme.
    settings = loadSettings();
    shelf = loadJSON('nr.shelf', []) || [];
    progress = loadJSON('nr.progress', {}) || {};
    recent = loadJSON('nr.recent', []) || [];
    normalizeShelf();
    shelf.forEach(x => {
      const p = progress[x.key];
      if (p && p.chapterId) {
        x.lastReadAt = Math.max(x.lastReadAt || 0, p.updatedAt || 0);
        if (p.percent >= 0.995) x.status = 'read';
        else if (x.status !== 'read') x.status = 'reading';
      }
    });
    saveShelf();
    applyTheme();
    refreshDownloads();
    if (state.route.name === 'home' || state.route.name === 'shelf' || state.route.name === 'downloads' || state.route.name === 'settings') render();
    else if (state.route.name === 'book' && state.book) render();
  });

  /* ------------------------------------------------------------------ *
   *  Extension API + remote hot update
   * ------------------------------------------------------------------ */
  const NT_EXT = window.Novelia = window.Novelia || {};
  NT_EXT.ext = NT_EXT.ext || { routes: {}, profileEntries: [], actions: {} };
  NT_EXT.version = '2.0.15';
  NT_EXT.registerRoute = function (name, fn) {
    if (name && typeof fn === 'function') NT_EXT.ext.routes[String(name)] = fn;
  };
  NT_EXT.registerProfileEntry = function (entry) {
    if (!entry) return;
    const list = NT_EXT.ext.profileEntries;
    if (entry.id) {
      const i = list.findIndex(function (x) { return x && x.id === entry.id; });
      if (i >= 0) { list[i] = entry; return; }
    }
    list.push(entry);
  };
  NT_EXT.registerAction = function (name, fn) {
    if (name && typeof fn === 'function') NT_EXT.ext.actions[String(name)] = fn;
  };
  NT_EXT.registerStyle = function (css) {
    if (!css) return;
    const st = document.createElement('style');
    st.setAttribute('data-novelia-ext', '1');
    st.textContent = String(css);
    document.head.appendChild(st);
  };
  NT_EXT.navigate = navigate;
  NT_EXT.rerender = render;
  NT_EXT.esc = esc;
  NT_EXT.icon = icon;
  NT_EXT.topbar = topbar;
  NT_EXT.shell = shell;
  NT_EXT.coverHtml = coverHtml;
  NT_EXT.showSheet = showSheet;
  NT_EXT.closeSheet = closeSheet;
  NT_EXT.toast = toast;
  NT_EXT.getState = function () { return state; };
  NT_EXT.getProgress = function () { return progress; };
  NT_EXT.getShelf = function () { return shelf; };
  NT_EXT.getSettings = function () { return settings; };
  NT_EXT.getStats = function () { return loadStats(); };
  NT_EXT.getRoute = function () { return state.route; };
  NT_EXT.openFromProgress = openFromProgress;
  NT_EXT.openReader = openReader;
  NT_EXT.fmtDate = fmtDate;
  NT_EXT.relTime = relTime;
  NT_EXT.fmtDuration = fmtDuration;
  NT_EXT.fmtNum = fmtNum;
  NT_EXT.loadJSON = loadJSON;
  NT_EXT.saveJSON = saveJSON;
  NT_EXT.isR18Enabled = R18_ENABLED;

  const HOT_BASES = ['https://noveliarelay.dpdns.org', 'https://novelia-api.gainful-mantis.workers.dev'];
  const HOT_MAX_FILES = 8;
  const HOT_MAX_BYTES = 1536 * 1024;
  let hotAppliedVersion = 0;
  function hotFetchText(url, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs || 6000) : null;
    return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).finally(function () { if (timer) clearTimeout(timer); });
  }
  function hotResolveUrl(base, p) {
    let url = /^https:\/\//i.test(p) ? p : base + (p.charAt(0) === '/' ? p : '/' + p);
    if (!HOT_BASES.some(function (b) { return url.indexOf(b + '/') === 0; })) throw new Error('不允许的热更新地址');
    return url;
  }
  // 纯 JS SHA-256，避免 file:// 下 crypto.subtle 不可用
  function hotSha256(str) {
    const bytes = [];
    const s = unescape(encodeURIComponent(String(str == null ? '' : str)));
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0xff);
    const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const l = bytes.length;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    const bits = l * 8;
    const hi = Math.floor(bits / 0x100000000), lo = bits >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    const W = new Array(64);
    for (let off = 0; off < bytes.length; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) >>> 0;
      for (let i = 16; i < 64; i++) {
        const x = W[i - 15], y = W[i - 2];
        const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map(function (x) { return ('00000000' + x.toString(16)).slice(-8); }).join('');
  }
  function hotVerifyItem(item, expected) {
    if (!item || typeof item.code !== 'string' || !expected || typeof expected !== 'string') return false;
    return hotSha256(item.code) === String(expected).toLowerCase();
  }
  function hotValidateBundle(bundle) {
    if (!bundle || !bundle.version || !Array.isArray(bundle.scripts) || !Array.isArray(bundle.css)) return false;
    if (bundle.scripts.length > HOT_MAX_FILES || bundle.css.length > HOT_MAX_FILES) return false;
    let total = 0;
    for (let i = 0; i < bundle.scripts.length; i++) {
      const it = bundle.scripts[i];
      if (!it || typeof it.code !== 'string' || !it.sha256) return false;
      if (hotSha256(it.code) !== String(it.sha256).toLowerCase()) return false;
      total += it.code.length;
    }
    for (let i = 0; i < bundle.css.length; i++) {
      const it = bundle.css[i];
      if (!it || typeof it.code !== 'string' || !it.sha256) return false;
      if (hotSha256(it.code) !== String(it.sha256).toLowerCase()) return false;
      total += it.code.length;
    }
    if (total > HOT_MAX_BYTES) return false;
    return true;
  }
  function hotApplyBundle(bundle) {
    if (!hotValidateBundle(bundle)) return false;
    // 先编译所有脚本，语法错误直接拒绝，不触碰当前页面
    const fns = [];
    for (let i = 0; i < bundle.scripts.length; i++) {
      try { fns.push(new Function(bundle.scripts[i].code + '\n//# sourceURL=novelia-hot-' + i + '.js')); }
      catch (e) { return false; }
    }
    const ext = window.Novelia.ext;
    const snap = { routes: Object.assign({}, ext.routes), profileEntries: ext.profileEntries.slice(), actions: Object.assign({}, ext.actions) };
    const oldNodes = Array.prototype.slice.call(document.querySelectorAll('style[data-novelia-hot], style[data-novelia-ext]'));
    const oldClones = oldNodes.map(function (st) { return st.cloneNode(true); });
    try {
      oldNodes.forEach(function (st) { st.remove(); });
      bundle.css.forEach(function (it) {
        const st = document.createElement('style'); st.setAttribute('data-novelia-hot', '1'); st.textContent = it.code;
        document.head.appendChild(st);
      });
      fns.forEach(function (fn) { fn(); });
      hotAppliedVersion = Number(bundle.version) || 0;
      return true;
    } catch (e) {
      // 应用失败：恢复旧样式与扩展注册表，保留旧缓存和旧版本号
      Array.prototype.slice.call(document.querySelectorAll('style[data-novelia-hot], style[data-novelia-ext]')).forEach(function (st) { st.remove(); });
      oldClones.forEach(function (st) { document.head.appendChild(st); });
      ext.routes = snap.routes; ext.profileEntries = snap.profileEntries; ext.actions = snap.actions;
      return false;
    }
  }
  function hotLoadCache() {
    const b = loadJSON('nr.hot.bundle', null);
    if (!b || !b.version || !Array.isArray(b.scripts)) return;
    if (!hotValidateBundle(b)) { try { localStorage.removeItem('nr.hot.bundle'); } catch (e) {} return; }
    if (!hotApplyBundle(b)) { try { localStorage.removeItem('nr.hot.bundle'); } catch (e) {} }
  }
  async function hotRefresh() {
    for (let i = 0; i < HOT_BASES.length; i++) {
      const base = HOT_BASES[i];
      const oldCache = loadJSON('nr.hot.bundle', null);
      try {
        const raw = await hotFetchText(base + '/v1/hot/manifest.json?t=' + Date.now());
        const manifest = JSON.parse(raw);
        if (!manifest || !manifest.version) return;
        const ver = Number(manifest.version) || 0;
        // 版本必须严格递增，禁止用旧版本覆盖新缓存
        if (ver <= hotAppliedVersion) return;
        if (manifest.minAppVersion && manifest.minAppVersion.length && NT_EXT.version && NT_EXT.version < manifest.minAppVersion && manifest.minAppVersion.indexOf(NT_EXT.version.split('.')[0]) === 0) return;
        const hashes = manifest.hashes || {};
        const scripts = [];
        const jsList = Array.isArray(manifest.js) ? manifest.js : [];
        if (jsList.length > HOT_MAX_FILES) throw new Error('热更新脚本数量超限');
        for (let j = 0; j < jsList.length; j++) {
          const p = jsList[j];
          const url = hotResolveUrl(base, p);
          const code = await hotFetchText(url);
          const h = hashes[p] || hashes[url];
          if (!h || hotSha256(code) !== String(h).toLowerCase()) throw new Error('热更新脚本校验失败');
          scripts.push({ url: url, code: code, sha256: String(h).toLowerCase() });
        }
        const css = [];
        const cssList = Array.isArray(manifest.css) ? manifest.css : [];
        if (cssList.length > HOT_MAX_FILES) throw new Error('热更新样式数量超限');
        for (let j = 0; j < cssList.length; j++) {
          const p = cssList[j];
          const url = hotResolveUrl(base, p);
          const code = await hotFetchText(url);
          const h = hashes[p] || hashes[url];
          if (!h || hotSha256(code) !== String(h).toLowerCase()) throw new Error('热更新样式校验失败');
          css.push({ url: url, code: code, sha256: String(h).toLowerCase() });
        }
        const bundle = { version: ver, scripts: scripts, css: css };
        if (!hotValidateBundle(bundle)) throw new Error('热更新包校验失败');
        if (!hotApplyBundle(bundle)) throw new Error('热更新应用失败');
        try { saveJSON('nr.hot.bundle', bundle); } catch (e) {}
        if (state.route && (window.Novelia.ext.routes[state.route.name] || state.route.name === 'settings')) render();
        return;
      } catch (e) {
        // 校验/下载/应用失败：保留旧缓存与原状态，等下次启动重试
        if (oldCache && oldCache.version && !hotAppliedVersion) {
          try { hotLoadCache(); } catch (err) {}
        }
      }
    }
  }
  function initHotUpdate() {
    hotLoadCache();
    setTimeout(hotRefresh, 500);
  }

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  try {
    applyTheme();
    normalizeShelf();
    loadAuth();
    loadPrivacy();
    if (state.privacy.hasPin) state.locked = true;
    refreshDownloads();
    initHotUpdate();
    state.route = parseRoute();
    onRoute();
    setTimeout(maybeAutoCheckUpdate, 300);
    restoreForumSession();
    setTimeout(() => { loadAuth(); recordAccountInfo(); }, 1400);
    setTimeout(sendHeartbeat, 1200);
    setInterval(sendHeartbeat, 60000);
    setTimeout(() => {
      if (!settings.autoCheckShelf || state.locked || !shelf.some(x => x.subscribe)) return;
      let last = 0; try { last = Number(localStorage.getItem('nr.subCheckAt') || 0) || 0; } catch (e) {}
      if (Date.now() - last > 30 * 60 * 1000) checkShelfUpdates(false);
    }, 5000);
  } catch (e) {
    try {
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:1000;padding:12px;border-radius:10px;background:#7a2e2e;color:#fff;font:12px/1.5 monospace;white-space:pre-wrap;word-break:break-all';
      box.textContent = '启动失败：' + ((e && (e.stack || e.message)) || String(e));
      document.body.appendChild(box);
    } catch (ignored) {}
  }
})();
