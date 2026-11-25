(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var TYPES = { ready: 1, open: 1, close: 1, resize: 1 };
  var cfg = null;
  var strings = {};
  var token = null;
  var expiresAt = 0;
  var conversationId = null;
  var count = 0;
  var last = null;
  var busy = false;

  function store(key, value) { try { if (value === null) sessionStorage.removeItem(key); else if (value !== undefined) sessionStorage.setItem(key, value); return sessionStorage.getItem(key); } catch (e) { return null; } }
  function t(key) { return strings[key] || key; }
  function el(tag, text, cls) { var e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; }

  function hostAllowed(url) {
    try {
      var u = new URL(url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      return (cfg.linkHosts || []).some(function (h) { return u.hostname === h || u.hostname.endsWith('.' + h); });
    } catch (e) { return false; }
  }

  function inline(parent, text) {
    var re = /(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s<>"')\]]+)/g;
    var at = 0;
    var m;
    while ((m = re.exec(text))) {
      if (m.index > at) parent.appendChild(document.createTextNode(text.slice(at, m.index)));
      var piece = m[0];
      if (piece.startsWith('**')) parent.appendChild(el('strong', piece.slice(2, -2)));
      else if (piece[0] === '`') parent.appendChild(el('code', piece.slice(1, -1)));
      else if (hostAllowed(piece)) { var a = el('a', piece); a.href = piece; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.appendChild(a); }
      else parent.appendChild(document.createTextNode(piece));
      at = m.index + piece.length;
    }
    if (at < text.length) parent.appendChild(document.createTextNode(text.slice(at)));
  }

  function render(parent, text) {
    text.split(/\n{2,}/).forEach(function (block) {
      var lines = block.split('\n');
      var bullets = lines.every(function (l) { return /^\s*[-*]\s+/.test(l); });
      var numbers = lines.every(function (l) { return /^\s*\d+[.)]\s+/.test(l); });
      if (bullets || numbers) {
        var list = el(numbers ? 'ol' : 'ul');
        lines.forEach(function (l) { var li = el('li'); inline(li, l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '')); list.appendChild(li); });
        parent.appendChild(list);
      } else { var p = el('p'); lines.forEach(function (l, i) { if (i) p.appendChild(document.createElement('br')); inline(p, l); }); parent.appendChild(p); }
    });
  }

  function message(role, text, citations, index) {
    var box = el('div', '', 'message ' + role);
    box.setAttribute('dir', 'auto');
    render(box, text);
    if (role === 'assistant' && citations && citations.length) {
      var list = el('ul', '', 'sources');
      var heading = el('li', t('sources'));
      list.appendChild(heading);
      citations.forEach(function (c, i) { list.appendChild(el('li', '[' + (i + 1) + '] ' + c.title)); });
      box.appendChild(list);
    }
    if (role === 'assistant' && conversationId && index !== null) {
      var rates = el('div', '', 'rates');
      [['up', 'thumbsUp', '\u{1F44D}'], ['down', 'thumbsDown', '\u{1F44E}']].forEach(function (r) {
        var b = el('button', r[2], 'rate');
        b.type = 'button';
        b.setAttribute('aria-label', t(r[1]));
        b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', function () { rate(index, r[0], rates, b); });
        rates.appendChild(b);
      });
      box.appendChild(rates);
    }
    $('log').appendChild(box);
    $('log').scrollTop = $('log').scrollHeight;
  }

  function show(id, on, text) { var e = $(id); e.hidden = !on; if (text !== undefined) e.textContent = text; }

  function call(path, init) {
    return fetch(path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) { if (!r.ok) { var e = new Error(body.error || 'failed'); e.status = r.status; throw e; } return body; });
    });
  }

  function session() {
    if (token && expiresAt > Date.now() + 5000) return Promise.resolve(token);
    return call('/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(function (s) { token = s.token; expiresAt = s.expiresAt; store('erza.token', token); store('erza.exp', String(expiresAt)); return token; });
  }

  function authed(path, body) {
    return session().then(function (tk) { return call(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tk }, body: JSON.stringify(body) }); });
  }

  function rate(index, rating, rates, pressed) {
    authed('/feedback', { conversationId: conversationId, messageIndex: index, rating: rating }).then(function () {
      Array.prototype.forEach.call(rates.children, function (b) { b.setAttribute('aria-pressed', String(b === pressed)); });
    }).catch(function () { /* a rating that did not save is not worth an alert */ });
  }

  function failed(text) { show('typing', false); show('error', true); $('error-text').textContent = text; last = text; }

  function send(text) {
    if (busy) return;
    busy = true;
    show('error', false); show('ended', false);
    message('user', text, null, null); count += 1;
    show('typing', true, t('typing'));
    authed('/chat', { message: text, ...(conversationId ? { conversationId: conversationId } : {}) }).then(function (r) {
      conversationId = r.conversationId; store('erza.cid', conversationId);
      show('typing', false);
      (r.replies && r.replies.length ? r.replies : r.reply ? [r.reply] : []).forEach(function (reply, i, all) { message('assistant', reply, i === all.length - 1 ? r.citations : [], count); count += 1; });
      if (!r.awaiting) { show('ended', true, t('ended')); conversationId = null; store('erza.cid', null); }
    }).catch(function (e) {
      show('typing', false);
      if (e.status === 409) { conversationId = null; store('erza.cid', null); show('ended', true, t('ended')); $('input').value = text; return; }
      if (e.status === 401) { token = null; }
      failed(e.status === 429 || e.status === 503 ? e.message : t('error'));
      $('retry').dataset.text = text;
    }).then(function () { busy = false; });
  }

  function restore() {
    var cid = store('erza.cid');
    token = store('erza.token');
    expiresAt = Number(store('erza.exp') || 0);
    if (!cid || !token) return;
    fetch('/conversation/' + encodeURIComponent(cid), { headers: { authorization: 'Bearer ' + token } }).then(function (r) { if (!r.ok) throw new Error('gone'); return r.json(); }).then(function (c) {
      conversationId = cid;
      c.messages.forEach(function (m, i) { message(m.role, m.text, m.citations, m.role === 'assistant' ? i : null); count = i + 1; });
    }).catch(function () { store('erza.cid', null); });
  }

  function parentOrigin() {
    var candidates = [];
    try { if (location.ancestorOrigins && location.ancestorOrigins[0]) candidates.push(location.ancestorOrigins[0]); } catch (e) { /* not supported */ }
    try { if (document.referrer) candidates.push(new URL(document.referrer).origin); } catch (e) { /* no referrer */ }
    return candidates.find(function (o) { return (cfg.allowedOrigins || []).indexOf(o) >= 0; }) || null;
  }

  function init(config, base, own) {
    cfg = config;
    var locale = cfg.locale === 'auto' || !cfg.locale ? ((navigator.language || 'en').slice(0, 2) === 'ar' ? 'ar' : 'en') : cfg.locale;
    strings = Object.assign({}, base, own);
    var dir = cfg.direction === 'ltr' || cfg.direction === 'rtl' ? cfg.direction : (locale === 'ar' ? 'rtl' : 'ltr');
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    var th = cfg.theme || {};
    var set = function (name, value) { if (value) document.documentElement.style.setProperty(name, value); };
    set('--bg', th.bg); set('--fg', th.fg); set('--accent', th.accent); set('--accent-text', th.accentText); set('--border', th.border); set('--muted', th.muted); set('--radius', th.radius); set('--font', th.font);
    document.title = cfg.title || t('panelTitle');
    $('title').textContent = cfg.title || t('panelTitle');
    $('close').textContent = '×';
    $('close').setAttribute('aria-label', t('closeLabel'));
    $('log').setAttribute('aria-label', t('messages'));
    $('input-label').textContent = t('inputLabel');
    $('input').placeholder = cfg.placeholder || t('placeholder');
    $('send').textContent = t('send');
    $('retry').textContent = t('retry');
    if (cfg.disclosure && cfg.disclosure.enabled) show('disclosure', true, cfg.disclosure.text || t('disclosure'));
    if (cfg.privacyLink && hostAllowed(cfg.privacyLink)) { $('privacy-link').textContent = t('privacy'); $('privacy-link').href = cfg.privacyLink; show('privacy', true); }
    if (cfg.greeting) { var g = el('div', '', 'message assistant'); g.setAttribute('dir', 'auto'); render(g, cfg.greeting); $('log').appendChild(g); }
    restore();
    $('form').addEventListener('submit', function (e) { e.preventDefault(); var v = $('input').value.trim(); if (!v) return; $('input').value = ''; send(v); });
    $('input').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); } });
    $('retry').addEventListener('click', function () { var v = $('retry').dataset.text; show('error', false); if (v) send(v); });
    var parent = parentOrigin();
    var post = function (type) { if (parent && window.parent !== window) window.parent.postMessage({ type: type }, parent); };
    $('close').addEventListener('click', function () { post('close'); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') post('close'); });
    window.addEventListener('message', function (event) {
      if (!parent || event.origin !== parent || event.source !== window.parent) return;
      var data = event.data;
      if (!data || typeof data !== 'object' || !TYPES[data.type]) return;
      if (data.type === 'open') $('input').focus();
    });
    post('ready');
  }

  function pick(config) { var l = config.locale === 'auto' || !config.locale ? ((navigator.language || 'en').slice(0, 2) === 'ar' ? 'ar' : 'en') : config.locale; return l; }
  function json(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(url); return r.json(); }); }
  json('/widget/config.json').then(function (config) { var l = pick(config); return Promise.all([json('/widget/strings.en.json'), l === 'en' ? {} : json('/widget/strings.' + l + '.json').catch(function () { return {}; })]).then(function (s) { init(config, s[0], s[1]); }); }).catch(function () { document.body.textContent = 'The chat is not available.'; });
})();
