/* JARVIS mission route switch.
   Adds a per-mission model route selector to the chat rail: uncensored, standard
   or free. The choice is stored on the conversation, so it is remembered for that
   mission and shown again when the mission is reopened. Falls back to the default
   route for new missions. Loaded after app.js and touches nothing inside it. */
(function () {
  'use strict';
  var state = { conversationId: null, profiles: [], defaultProfile: 'uncensored', active: null };

  function api(path, options) {
    var opts = Object.assign({ credentials: 'same-origin', headers: { 'content-type': 'application/json' } }, options || {});
    return fetch(path, opts).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (body) {
        if (!response.ok) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
        return body;
      });
    });
  }

  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var promise = nativeFetch(input, init);
      if (url.indexOf('/v1/chat') !== -1) {
        try {
          if (init && typeof init.body === 'string') {
            var sent = JSON.parse(init.body);
            if (sent && sent.conversation_id) state.conversationId = sent.conversation_id;
          }
        } catch (error) {}
        promise.then(function (response) {
          if (!response || typeof response.clone !== 'function') return;
          response.clone().json().then(function (body) {
            if (body && body.conversationId) {
              state.conversationId = body.conversationId;
              refreshActive();
            }
          }).catch(function () {});
        }).catch(function () {});
      }
      return promise;
    };
  }

  function paintNote(message, warn) {
    var note = document.getElementById('routeNote');
    var select = document.getElementById('routeProfileSelect');
    if (!note || !select) return;
    if (message) { note.textContent = message; note.className = 'route-bar-note' + (warn ? ' warn' : ''); return; }
    var row = state.profiles.filter(function (item) { return item.profile === state.active; })[0];
    if (state.active && select.value !== state.active) select.value = state.active;
    var scope = state.conversationId ? 'this mission' : 'new missions';
    var text = scope + ' \u00b7 ' + (row ? row.label : state.active || 'default');
    if (row && row.profile === 'uncensored') text += ' \u00b7 local model, free fallback if it fails';
    if (row && row.profile === 'standard') text += ' \u00b7 uses the model picked in Settings';
    if (row && row.profile === 'free') text += ' \u00b7 zero cost';
    note.className = 'route-bar-note';
    note.textContent = text;
  }

  function refreshActive() {
    if (!state.conversationId) {
      if (!state.active) state.active = state.defaultProfile;
      paintNote();
      return Promise.resolve();
    }
    return api('/v1/conversations/' + state.conversationId).then(function (data) {
      var conversation = (data && data.conversation) || {};
      state.active = conversation.route_profile || state.defaultProfile;
      paintNote();
    }).catch(function () {});
  }

  function apply(profile) {
    if (!profile) return;
    paintNote('saving\u2026', false);
    var request = state.conversationId
      ? api('/v1/conversations/' + state.conversationId + '/route', { method: 'POST', body: JSON.stringify({ profile: profile }) })
      : api('/v1/model-profiles/default', { method: 'POST', body: JSON.stringify({ profile: profile }) });
    request.then(function () {
      state.active = profile;
      if (!state.conversationId) state.defaultProfile = profile;
      paintNote();
    }).catch(function (error) {
      paintNote('not saved: ' + (error && error.message ? error.message : 'error'), true);
      refreshActive();
    });
  }

  function buildBar() {
    if (document.getElementById('routeBar')) return true;
    var body = document.querySelector('#chatConsole .intelligence-body');
    if (!body) return false;
    var bar = document.createElement('div');
    bar.id = 'routeBar';
    bar.className = 'route-bar';
    bar.innerHTML = '<span class="route-bar-label">MODEL ROUTE</span>'
      + '<select id="routeProfileSelect" aria-label="Model route for this mission"></select>'
      + '<span class="route-bar-note" id="routeNote">loading\u2026</span>';
    var head = body.querySelector('.mini-chat-head');
    if (head && head.parentNode === body) body.insertBefore(bar, head.nextSibling);
    else body.insertBefore(bar, body.firstChild);
    var style = document.createElement('style');
    style.id = 'routeBarStyle';
    style.textContent = '.route-bar{display:flex;align-items:center;gap:8px;padding:7px 14px;border-bottom:1px solid rgba(255,255,255,.08);font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:#b9b3c9;flex-wrap:wrap}'
      + '.route-bar-label{opacity:.6}'
      + '.route-bar select{background:#140f1d;color:#eae6f4;border:1px solid rgba(255,255,255,.18);border-radius:6px;padding:3px 6px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}'
      + '.route-bar-note{opacity:.6;text-transform:none;letter-spacing:0;font-size:11px}'
      + '.route-bar-note.warn{color:#ffb86b;opacity:1}';
    if (!document.getElementById('routeBarStyle')) document.head.appendChild(style);
    var select = bar.querySelector('#routeProfileSelect');
    select.addEventListener('change', function () { apply(select.value); });
    return true;
  }

  function init(attempt) {
    attempt = attempt || 0;
    if (!buildBar()) {
      if (attempt < 40) setTimeout(function () { init(attempt + 1); }, 400);
      return;
    }
    api('/v1/model-profiles').then(function (data) {
      state.profiles = data.profiles || [];
      state.defaultProfile = data.default_profile || 'uncensored';
      var select = document.getElementById('routeProfileSelect');
      select.innerHTML = state.profiles.map(function (item) {
        return '<option value="' + item.profile + '">' + item.label + '</option>';
      }).join('');
      state.active = state.defaultProfile;
      select.value = state.active;
      paintNote();
      return api('/v1/chat/latest').then(function (latest) {
        if (latest && latest.conversation && latest.conversation.id) {
          state.conversationId = latest.conversation.id;
          return refreshActive();
        }
      }).catch(function () {});
    }).catch(function () {
      var bar = document.getElementById('routeBar');
      if (bar) bar.remove();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(0); });
  else init(0);
})();
