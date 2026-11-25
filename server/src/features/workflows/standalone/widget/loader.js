(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || !script.src) return;
  var base = new URL(script.src).origin;
  var TYPES = { ready: 1, open: 1, close: 1, resize: 1 };

  function element(tag, props) { var el = document.createElement(tag); for (var k in props) el[k] = props[k]; return el; }

  function json(url) { return fetch(url, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('no file'); return r.json(); }); }
  json(base + '/widget/config.json')
    .then(function (cfg) {
      var l = cfg.locale === 'auto' || !cfg.locale ? ((navigator.language || 'en').slice(0, 2) === 'ar' ? 'ar' : 'en') : cfg.locale;
      return Promise.all([json(base + '/widget/strings.en.json'), l === 'en' ? {} : json(base + '/widget/strings.' + l + '.json').catch(function () { return {}; })]).then(function (s) { cfg.locale = l; cfg.strings = Object.assign({}, s[0], s[1]); mount(cfg); });
    })
    .catch(function () { /* no widget without a config the runner agrees to give this page */ });

  function mount(cfg) {
    var locale = cfg.locale || 'en';
    var strings = cfg.strings || {};
    var dir = cfg.direction === 'auto' || !cfg.direction ? (document.documentElement.dir || 'ltr') : cfg.direction;
    var theme = cfg.theme || {};
    var host = element('div', { dir: dir });
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000;';

    var open = false;
    var ready = false;
    var frame = element('iframe', { id: 'erza-chat-frame', title: cfg.title || strings.panelTitle || 'Chat', src: base + '/widget/frame.html' });
    frame.setAttribute('allow', '');
    frame.setAttribute('referrerpolicy', 'strict-origin');
    frame.style.cssText = 'display:none;position:fixed;border:0;pointer-events:auto;background:' + (theme.bg || '#fff') + ';border-radius:' + (theme.radius || '12px') + ';box-shadow:0 8px 32px rgba(0,0,0,.25);inset-block-end:88px;inset-inline-end:16px;width:min(380px,calc(100vw - 32px));height:min(600px,calc(100vh - 112px));';
    var small = window.matchMedia('(max-width: 480px)');
    function fit() { if (small.matches) frame.style.cssText += 'inset:0;width:100vw;height:100vh;border-radius:0;'; }

    var side = cfg.launcherSide === 'start' ? 'inset-inline-start' : 'inset-inline-end';
    var launcher = element('button', { type: 'button' });
    launcher.setAttribute('aria-expanded', 'false');
    launcher.setAttribute('aria-controls', 'erza-chat-frame');
    launcher.setAttribute('aria-label', strings.launcherLabel || 'Open chat');
    launcher.style.cssText = 'position:fixed;pointer-events:auto;cursor:pointer;inset-block-end:16px;' + side + ':16px;min-width:48px;min-height:48px;width:56px;height:56px;border-radius:50%;border:2px solid ' + (theme.accentText || '#fff') + ';background:' + (theme.accent || '#0b57d0') + ';color:' + (theme.accentText || '#fff') + ';font:600 22px/1 ' + (theme.font || 'system-ui,sans-serif') + ';';
    launcher.textContent = '\u{1F4AC}';
    launcher.setAttribute('aria-haspopup', 'dialog');

    function toggle(next) {
      open = next;
      frame.style.display = open ? 'block' : 'none';
      launcher.style.display = open && small.matches ? 'none' : 'block';
      launcher.setAttribute('aria-expanded', String(open));
      launcher.setAttribute('aria-label', open ? (strings.closeLabel || 'Close chat') : (strings.launcherLabel || 'Open chat'));
      if (open) { fit(); frame.focus(); if (ready) frame.contentWindow.postMessage({ type: 'open' }, base); }
      else launcher.focus();
    }
    launcher.addEventListener('click', function () { toggle(!open); });
    small.addEventListener('change', function () { if (open) fit(); });

    window.addEventListener('message', function (event) {
      if (event.origin !== base || event.source !== frame.contentWindow) return;
      var data = event.data;
      if (!data || typeof data !== 'object' || !TYPES[data.type]) return;
      if (data.type === 'ready') { ready = true; if (open) frame.contentWindow.postMessage({ type: 'open' }, base); }
      else if (data.type === 'close') toggle(false);
    });

    host.appendChild(frame);
    host.appendChild(launcher);
    document.body.appendChild(host);
  }
})();
