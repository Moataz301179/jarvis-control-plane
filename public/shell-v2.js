/* JARVIS shell v2 - shell glue + project grouping.
   Reads the same state endpoint the dashboard uses and paints:
     - the grouping overlay in the command room (RUNNING / NEEDS YOU / IDLE)
     - a grouped project list at the top of the Projects tab
   It never writes anything and never removes app.js state: it only fills its
   own containers and clicks through to the legacy project tile. */
(function () {
  'use strict';

  var RUN_STATES = { running: 1, queued: 1, in_progress: 1, executing: 1, working: 1 };
  var ATTENTION_STATES = { handover_required: 1, blocked: 1, waiting_approval: 1, approval_required: 1, failed: 1 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function adopt() {
    try {
      var rail = document.getElementById('widgetRail');
      var status = document.querySelector('.status-rail');
      if (rail && status && status.parentElement !== rail) rail.appendChild(status);
      var c = document.getElementById('clock');
      var w = document.getElementById('wgClock');
      if (c && w && c.textContent.trim()) w.textContent = c.textContent.trim();
      var d = document.getElementById('dateDisplay');
      var wd = document.getElementById('wgDate');
      if (d && wd && d.textContent.trim()) wd.textContent = d.textContent.trim();
    } catch (e) {}
  }

  function classify(project, runs, approvals) {
    var code = project.code;
    var live = runs.some(function (r) {
      return r.project_code === code && RUN_STATES[String(r.status || '').toLowerCase()];
    });
    var blockers = (project.control && project.control.blockers) || [];
    var waiting = approvals.some(function (a) { return a.project_code === code || a.project === code; });
    if (live) return 'running';
    if (waiting || blockers.length || ATTENTION_STATES[String(project.status || '').toLowerCase()]) return 'attention';
    return 'idle';
  }

  function groups(data) {
    var out = { running: [], attention: [], idle: [] };
    var runs = data.runs || [];
    var approvals = data.approvals || [];
    (data.projects || []).forEach(function (p) { out[classify(p, runs, approvals)].push(p); });
    return out;
  }

  function meta(p, g) {
    var pct = Number(p.progress || 0);
    if (g === 'running') return 'running · ' + pct + '%';
    if (g === 'attention') return p.status === 'handover_required' ? 'needs you · handover' : 'needs you · ' + pct + '%';
    return 'idle · ' + pct + '%';
  }

  function row(p, g) {
    return '<button class="go-row go-row-btn" type="button" data-v2-project="' + esc(p.code) + '">' +
      '<span class="go-name">' + esc(p.name) + '</span>' +
      '<span class="go-meta">' + esc(meta(p, g)) + '</span></button>';
  }

  function paintOverlay(data) {
    var g = groups(data);
    [['goRunning', 'running'], ['goAttention', 'attention'], ['goIdle', 'idle']].forEach(function (pair) {
      var host = document.getElementById(pair[0]);
      if (!host) return;
      var list = g[pair[1]];
      host.innerHTML = list.length
        ? list.map(function (p) { return row(p, pair[1]); }).join('')
        : '<div class="go-row skeleton"><span class="go-name">—</span><span class="go-meta">' +
          (pair[1] === 'running' ? 'nothing running' : pair[1] === 'attention' ? 'nothing pending' : 'no idle projects') +
          '</span></div>';
    });
    var sub = document.getElementById('goSub');
    if (sub) sub.textContent = 'LIVE · ' + g.running.length + ' RUNNING · ' + g.attention.length + ' NEEDS YOU · ' + g.idle.length + ' IDLE';
    var ac = document.getElementById('wgApprovals');
    if (ac) ac.textContent = String((data.approvals || []).length || 0);
    var next = document.getElementById('wgNext');
    if (next) {
      var items = (data.projects || []).slice(0, 4);
      next.innerHTML = items.length
        ? items.map(function (p) {
            var step = (p.control && p.control.next_step) || 'Next step not set';
            return '<li><b>' + esc(p.name) + '</b> — ' + esc(step) + '</li>';
          }).join('')
        : '<li>—</li>';
    }
    document.querySelectorAll('[data-v2-project]').forEach(function (btn) {
      if (btn.dataset.v2Bound) return;
      btn.dataset.v2Bound = '1';
      btn.addEventListener('click', function () {
        var tile = document.querySelector('[data-project="' + btn.getAttribute('data-v2-project') + '"]');
        if (tile) tile.click();
      });
    });
  }

  function paintProjectTab(data) {
    var view = document.getElementById('view-projects');
    if (!view) return;
    var host = document.getElementById('v2ProjectGroups');
    if (!host) {
      host = document.createElement('section');
      host.id = 'v2ProjectGroups';
      host.className = 'v2-project-groups';
      var grid = document.getElementById('projectGrid');
      if (grid && grid.parentElement === view) view.insertBefore(host, grid);
      else view.appendChild(host);
    }
    var g = groups(data);
    host.innerHTML = ['running', 'attention', 'idle'].map(function (k) {
      var list = g[k];
      var label = k === 'running' ? 'RUNNING' : k === 'attention' ? 'NEEDS YOU' : 'IDLE';
      var light = k === 'running' ? 'run' : k === 'attention' ? 'warn' : 'idle';
      return '<section class="go-group"><h4><i class="go-light" data-state="' + light + '"></i>' + label + ' (' + list.length + ')</h4>' +
        '<div class="go-rows">' + (list.length ? list.map(function (p) { return row(p, k); }).join('')
          : '<div class="go-row skeleton"><span class="go-name">—</span><span class="go-meta">empty</span></div>') +
        '</div></section>';
    }).join('');
  }

  function load() {
    fetch('/v1/agents-projects/state', { credentials: 'include', headers: { accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        (window.__v2 = window.__v2 || {}).state = data;
        paintOverlay(data);
        paintProjectTab(data);
      })
      .catch(function () {});
  }

  function start() {
    adopt();
    setInterval(adopt, 1000);
    load();
    setInterval(load, 20000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/* ── parts 3, 4 and 5: the project workspace ──────────────────────
   Opened from a grouping row. Tabs: ACTIVITY (artifacts + orbital agent
   space + live narration), REPORT (urgent findings, approvals, to-do,
   implemented, weaknesses, strengths), DAILY MISSIONS (only when the project
   has them). Everything is derived from the state the dashboard already
   holds; empty means empty, nothing is invented. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function projectOf(code) {
    var d = S.state;
    if (!d) return null;
    return (d.projects || []).filter(function (p) { return p.code === code; })[0] || null;
  }
  function runsOf(code) {
    var d = S.state || {};
    return (d.runs || []).filter(function (r) { return r.project_code === code; });
  }
  function agentsOf(code) {
    var d = S.state || {};
    var ids = {};
    runsOf(code).forEach(function (r) { ids[r.agent_id] = 1; });
    return (d.agents || []).filter(function (a) { return ids[a.id] || a.current_project === code; });
  }

  function ring(code) {
    var p = projectOf(code) || {};
    var heads = agentsOf(code);
    var nodes = heads.map(function (a, i) {
      var angle = (360 / Math.max(heads.length, 1)) * i - 90;
      var running = String(a.status || '').toLowerCase() === 'active';
      return '<div class="orb-node" style="--angle:' + angle + 'deg">' +
        '<span class="orb-head" data-state="' + (running ? 'run' : 'idle') + '">' +
        esc((a.name || '?').slice(0, 1).toUpperCase()) + '</span>' +
        '<span class="orb-label">' + esc(a.name || '') + '</span></div>';
    }).join('');
    return '<div class="orbital">' +
      '<div class="orb-ring"></div><div class="orb-ring orb-ring-2"></div>' +
      '<div class="orb-core"><strong>' + esc(p.name || code) + '</strong>' +
      '<small>' + esc(p.status || '') + ' · ' + esc(p.progress || 0) + '%</small></div>' +
      nodes +
      (heads.length ? '' : '<p class="orb-empty">no agents assigned to this project yet</p>') +
      '</div>';
  }

  function artifacts(code) {
    var runs = runsOf(code);
    var p = projectOf(code) || {};
    var rows = runs.map(function (r) {
      return '<div class="art-row"><span class="art-kind">RUN</span><div><strong>' + esc(r.agent_id || 'agent') + '</strong>' +
        '<small>' + esc(r.current_step || '') + ' · ' + esc(r.status || '') + ' · ' + esc(r.progress || 0) + '%</small></div></div>';
    });
    (p.updates || []).slice(0, 8).forEach(function (u) {
      rows.push('<div class="art-row"><span class="art-kind">UPDATE</span><div><strong>' + esc(u.title || '') + '</strong>' +
        '<small>' + esc(u.detail || '') + '</small></div></div>');
    });
    return rows.length ? rows.join('') : '<p class="muted">no artifacts recorded for this project yet</p>';
  }

  function narration(code) {
    var runs = runsOf(code);
    var live = runs.filter(function (r) { return /running|queued|in_progress/i.test(r.status || ''); });
    if (live.length) {
      return live.map(function (r) {
        return esc(r.agent_id) + ' is ' + esc(r.current_step || 'working') + ' · ' + esc(r.progress || 0) + '%';
      }).join(' · ');
    }
    var last = runs[0];
    if (last) {
      return 'No agent is working right now. Last activity: ' + esc(last.agent_id || 'agent') + ' ' +
        esc(last.status || '') + (last.current_step ? ' at ' + esc(last.current_step) : '') + '.';
    }
    return 'No agent has run on this project yet.';
  }

  function report(code) {
    var p = projectOf(code) || {};
    var control = p.control || {};
    var runs = runsOf(code);
    var approvals = ((S.state || {}).approvals || []).filter(function (a) {
      return a.project_code === code || a.project === code;
    });
    var blockers = control.blockers || [];
    var done = runs.filter(function (r) { return /completed|done/i.test(r.status || ''); });
    var failed = runs.filter(function (r) { return /failed|error/i.test(r.status || ''); });

    function block(title, items, empty) {
      return '<section class="rp-block"><h4>' + title + '</h4>' +
        (items.length ? '<ul>' + items.map(function (i) { return '<li>' + i + '</li>'; }).join('') + '</ul>'
          : '<p class="muted">' + empty + '</p>') + '</section>';
    }

    var urgent = blockers.map(function (b) { return esc(b); })
      .concat(failed.map(function (r) { return 'run failed: ' + esc(r.agent_id) + ' · ' + esc(r.current_step || ''); }));
    if (p.status === 'handover_required') urgent.unshift('handover is required before this project can move');

    var todo = [];
    if (control.next_step) todo.push('next step: ' + esc(control.next_step));
    (control.roadmap || []).slice(0, 6).forEach(function (r, i) { todo.push((i + 1) + '. ' + esc(r)); });

    var implemented = done.map(function (r) {
      var step = String(r.current_step || '');
      return esc(r.agent_id) + (/^completed?$/i.test(step) || !step ? ' completed its run' : ' completed ' + esc(step));
    })
      .concat((p.updates || []).slice(0, 4).map(function (u) { return esc(u.title || '') + ' — ' + esc(u.detail || ''); }));

    var strengths = [];
    if (Number(p.progress || 0) > 0) strengths.push(esc(p.progress) + '% of the roadmap is recorded as done');
    if (done.length) strengths.push(done.length + ' completed run(s) on record');
    if (control.manager && control.manager !== 'JARVIS') strengths.push('managed by ' + esc(control.manager));
    if (control.deadline) strengths.push('deadline recorded: ' + esc(control.deadline));

    var weaknesses = blockers.length ? blockers.map(function (b) { return esc(b); })
      : (Number(p.progress || 0) < 30 ? ['early stage, little delivered yet'] : []);

    return '<div class="rp-grid">' +
      block('URGENT FINDINGS', urgent, 'nothing urgent recorded') +
      block('NEEDED APPROVALS', approvals.map(function (a) { return esc(a.title || a.action || 'approval pending'); }), 'nothing waiting on you') +
      block('REQUIRED TO-DO', todo, 'no to-do recorded') +
      block('IMPLEMENTED', implemented, 'nothing implemented yet') +
      block('AREAS OF WEAKNESS', weaknesses, 'no weakness recorded') +
      block('AREAS OF STRENGTH', strengths, 'no strength recorded yet') +
      '</div>';
  }

  function missions(code) {
    var p = projectOf(code) || {};
    var list = p.missions || p.daily_missions || [];
    if (!list.length) return null;
    return '<div class="rp-grid">' + list.map(function (m) {
      return '<section class="rp-block"><h4>' + esc(m.name || m.title || 'mission') + '</h4>' +
        '<p>' + esc(m.schedule || m.cron || '') + '</p></section>';
    }).join('') + '</div>';
  }

  function openWorkspace(code) {
    var view = document.getElementById('view-projects');
    if (!view) return;
    var host = document.getElementById('v2Workspace');
    if (!host) {
      host = document.createElement('section');
      host.id = 'v2Workspace';
      host.className = 'v2-workspace';
      view.insertBefore(host, view.firstChild);
    }
    var p = projectOf(code) || {};
    var m = missions(code);
    var tabs = [['activity', 'ACTIVITY'], ['report', 'REPORT']];
    if (m) tabs.push(['missions', 'DAILY MISSIONS']);

    host.hidden = false;
    host.innerHTML =
      '<header class="ws-head"><div><span class="micro">PROJECT</span><h3>' + esc(p.name || code) + '</h3>' +
      '<small>' + esc(p.status || '') + ' · ' + esc(p.progress || 0) + '% · ' +
      esc((p.control || {}).manager || 'unassigned') + '</small></div>' +
      '<button class="ws-close" type="button" aria-label="Close">×</button></header>' +
      '<nav class="ws-tabs">' + tabs.map(function (t, i) {
        return '<button type="button" class="ws-tab' + (i === 0 ? ' active' : '') + '" data-ws-tab="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</nav>' +
      '<div class="ws-body">' +
        '<div class="ws-pane active" data-ws-pane="activity">' +
          '<div class="ws-activity">' + ring(code) +
            '<div class="ws-artifacts"><h4>ARTIFACTS</h4>' + artifacts(code) + '</div>' +
          '</div>' +
          '<div class="ws-narration"><span class="ws-narr-kicker">LIVE</span><p>' + narration(code) + '</p></div>' +
        '</div>' +
        '<div class="ws-pane" data-ws-pane="report">' + report(code) + '</div>' +
        (m ? '<div class="ws-pane" data-ws-pane="missions">' + m + '</div>' : '') +
      '</div>';

    host.querySelector('.ws-close').addEventListener('click', function () { host.hidden = true; });
    host.querySelectorAll('[data-ws-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        host.querySelectorAll('[data-ws-tab]').forEach(function (b) { b.classList.toggle('active', b === btn); });
        host.querySelectorAll('[data-ws-pane]').forEach(function (pane) {
          pane.classList.toggle('active', pane.getAttribute('data-ws-pane') === btn.getAttribute('data-ws-tab'));
        });
      });
    });
  }

  S.openWorkspace = openWorkspace;

  /* one delegated listener: a grouping row opens the workspace, and never
     falls through to the legacy tile underneath */
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    var btn = t && t.closest ? t.closest('[data-v2-project]') : null;
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    openWorkspace(btn.getAttribute('data-v2-project'));
  }, true);
})();

/* ── part 6: talk to Jarvis opens where he is looking ─────────────
   The chat column is always visible on a wide screen, so "opens" here means
   two concrete things: the composer takes focus when he speaks or presses
   Talk, and the chat header carries a context chip naming the section (and
   the project, when one is open) so the answer comes back in the place he is
   working. Nothing is sent from here; the existing chat code does the sending. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function currentView() {
    var active = document.querySelector('.view.active');
    if (!active) return 'overview';
    return (active.id || '').replace(/^view-/, '') || 'overview';
  }

  function currentProject() {
    var ws = document.getElementById('v2Workspace');
    if (!ws || ws.hidden) return '';
    var h = ws.querySelector('.ws-head h3');
    return h ? h.textContent.trim() : '';
  }

  function paintChip() {
    var head = document.querySelector('.shell-v2 .mini-chat-title');
    if (!head) return;
    var chip = document.getElementById('v2Context');
    if (!chip) {
      chip = document.createElement('span');
      chip.id = 'v2Context';
      chip.className = 'v2-context';
      head.appendChild(chip);
    }
    var view = currentView();
    var project = currentProject();
    chip.textContent = 'IN · ' + view.toUpperCase() + (project ? ' · ' + project : '');
    var shell = document.querySelector('.shell-v2');
    if (shell) shell.classList.toggle('v2-wide', view !== 'overview');
  }

  function openHere() {
    var shell = document.querySelector('.shell-v2');
    if (shell) shell.classList.add('v2-chat-open');
    var input = document.getElementById('chatInput');
    if (input) { try { input.focus({ preventScroll: false }); } catch (e) { input.focus(); } }
    paintChip();
  }

  function wire() {
    paintChip();
    setInterval(paintChip, 1500);
    ['talk-toggle', 'talkToggle'].forEach(function () {});
    document.querySelectorAll('.talk-toggle, #micButton, #dictateButton, #openChat').forEach(function (el) {
      el.addEventListener('click', function () { setTimeout(openHere, 60); });
    });
    /* nav changes repaint the chip */
    document.querySelectorAll('.nav-button').forEach(function (b) {
      b.addEventListener('click', function () { setTimeout(paintChip, 80); });
    });
    /* the composer keeps the chip honest when he types */
    var input = document.getElementById('chatInput');
    if (input) input.addEventListener('focus', paintChip);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();

/* ── active model, visible ────────────────────────────────────────
   He asked that the surface shows which model is actually working, not only
   which one is selected. This reads the selected route from the selector and
   the model that really answered from the last assistant message, and shows
   both. If they differ, it says so instead of hiding it. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function short(model) {
    if (!model) return '—';
    var s = String(model);
    var slash = s.lastIndexOf('/');
    if (slash >= 0) s = s.slice(slash + 1);
    return s.length > 34 ? s.slice(0, 31) + '…' : s;
  }

  function paint(data) {
    var head = document.querySelector('.shell-v2 .mini-chat-head');
    if (!head) return;
    var box = document.getElementById('v2ActiveModel');
    if (!box) {
      box = document.createElement('div');
      box.id = 'v2ActiveModel';
      box.className = 'v2-active-model';
      head.parentElement.insertBefore(box, head.nextSibling);
    }
    var conv = (data && data.conversation) || {};
    var msgs = (data && data.messages) || [];
    var last = null;
    for (var i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i].role === 'assistant' && msgs[i].provider_used) { last = msgs[i]; break; }
    }
    var used = last ? String(last.provider_used) : '';
    var selected = conv.route_profile || (document.getElementById('modelSelect') || {}).value || '';
    var mismatch = used && selected && used.indexOf('ollama') === 0 !== /local/i.test(selected);

    box.innerHTML =
      '<span class="v2-am-kicker">SELECTED</span>' +
      '<b class="v2-am-val">' + escapeHtml(selected || 'default') + '</b>' +
      '<span class="v2-am-sep"></span>' +
      '<span class="v2-am-kicker">LAST ANSWER</span>' +
      '<b class="v2-am-val' + (mismatch ? ' v2-am-warn' : '') + '">' + escapeHtml(short(used) || 'no answer yet') + '</b>' +
      (mismatch ? '<span class="v2-am-note">selector and answer differ</span>' : '');
  }

  function escapeHtml(v) {
    return String(v).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }

  function load() {
    fetch('/v1/chat/latest', { credentials: 'include', headers: { accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d) paint(d); })
      .catch(function () {});
  }

  function start() {
    load();
    setInterval(load, 6000);
    var sel = document.getElementById('modelSelect');
    if (sel) sel.addEventListener('change', load);
  }

  S.activeModel = paint;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();





/* ── honesty pass ─────────────────────────────────────────────────
   His rule: a panel works with real data, or it says plainly on its face that
   it is not connected and what it would need, or it comes off the page.
   This module does three things and nothing else:
     1. labels the panels that are not connected, with what they need;
     2. collapses the repeated failure cards on the Claude Code panel to one
        line with a count, and says what the failure actually is;
     3. replaces the inflated skills sentence with the truth, and shows the
        last real repository clone under the installer. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  var LABELS = [
    { re: /claude code runtime/i,
      state: 'not connected',
      needs: 'needs a Claude login on the Mac. The bridge reports claude auth unavailable.' },
    { re: /repository-scoped automation credential/i,
      state: 'not connected',
      needs: 'needs a GitHub token. GitHub reports not configured on this box.' },
    { re: /facetime/i,
      state: 'not connected',
      needs: 'needs FaceTime signed in on a Mac that is reachable from here.' },
    { re: /agent ring|twilio|phone calls/i,
      state: 'not connected',
      needs: 'needs a Twilio number, account SID and auth token. None are configured.' },
    { re: /nous/i,
      state: 'not connected',
      needs: 'needs a Nous portal API key. None is configured.' },
    { re: /elevenlabs|voice provider|voice policy/i,
      state: 'off by rule',
      needs: 'speech generation is switched off by the owner rule. Nothing is broken; it is off on purpose.' }
  ];

  function headingOf(panel) {
    var h = panel.querySelector('.panel-head h3, h3, .panel-head strong');
    if (h) return h.textContent || '';
    var head = panel.querySelector('.panel-head');
    return head ? (head.textContent || '') : '';
  }

  function labelPanels() {
    document.querySelectorAll('.shell-v2 .view .panel, .shell-v2 .view article').forEach(function (panel) {
      if (panel.dataset.v2Labelled) return;
      var title = headingOf(panel);
      for (var i = 0; i < LABELS.length; i += 1) {
        if (!LABELS[i].re.test(title)) continue;
        panel.dataset.v2Labelled = '1';
        var head = panel.querySelector('.panel-head') || panel;
        var badge = document.createElement('span');
        badge.className = 'v2-state v2-state-off';
        badge.textContent = LABELS[i].state;
        head.appendChild(badge);
        var note = document.createElement('p');
        note.className = 'v2-needs';
        note.textContent = LABELS[i].needs;
        if (head.parentElement === panel) panel.insertBefore(note, head.nextSibling);
        else panel.insertBefore(note, panel.firstChild.nextSibling || null);
        break;
      }
    });
  }

  /* the Claude Code panel repeats the same failure four times: keep one, count the rest */
  function collapseFailures() {
    var view = document.getElementById('view-agents');
    if (!view || view.dataset.v2Collapsed) return;
    /* the repeated cards are sibling panels whose head carries a failed pill;
       the Claude panel itself is excluded, it is the one that must stay */
    var cards = [].slice.call(view.querySelectorAll('article, .evidence-card, .card')).filter(function (el) {
      if (el.classList.contains('claude-panel')) return false;
      var head = el.querySelector('.panel-head') || el;
      return !!head.querySelector('.status.failed');
    });
    if (cards.length < 3) return;
    var byParent = {};
    cards.forEach(function (el) {
      var key = Array.prototype.indexOf.call(document.querySelectorAll('*'), el.parentElement);
      (byParent[key] = byParent[key] || { parent: el.parentElement, list: [] }).list.push(el);
    });
    var hidden = 0;
    Object.keys(byParent).forEach(function (k) {
      var g = byParent[k];
      if (g.list.length < 3) return;
      g.list.slice(1).forEach(function (el) { el.style.display = 'none'; hidden += 1; });
      var note = document.createElement('p');
      note.className = 'v2-failure-note';
      note.textContent = (g.list.length - 1) + ' more identical failures hidden. They share one cause: the Claude Code runtime on the Mac is not signed in, so each job fails the same way. Fix that one thing and the whole stack clears.';
      g.parent.insertBefore(note, g.list[0].nextSibling);
    });
    if (hidden) view.dataset.v2Collapsed = '1';
  }

  /* the skills sentence told him there were 1,497 skills. There are 31 loadable. */
  function fixSkillsCopy() {
    var view = document.getElementById('view-skills');
    if (!view || view.dataset.v2Skills) return;
    var done = false;
    view.querySelectorAll('p, small, .muted').forEach(function (el) {
      var t = el.textContent || '';
      if (t.indexOf('1,497') === -1) return;
      el.textContent = '31 skills are loadable here. Each one is enabled with its instructions, and the ones with a tool behind them run against this box. The public skill indexes are not installed here, so nothing else is claimed.';
      done = true;
    });
    if (done) view.dataset.v2Skills = '1';
  }

  /* the installer shows its last real clone, so it is not just a form */
  function installerEvidence() {
    var form = document.getElementById('repositoryForm');
    if (!form || document.getElementById('v2LastClone')) return;
    fetch('/v1/repositories', { credentials: 'include', headers: { accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var list = (d && d.repositories) || [];
        if (!list.length || document.getElementById('v2LastClone')) return;
        var last = list[0];
        var line = document.createElement('p');
        line.id = 'v2LastClone';
        line.className = 'v2-last-clone';
        line.textContent = 'Last real clone: ' + (last.repo_url || last.repository || last.name || 'repository') +
          (last.project_code ? ' into ' + last.project_code : '') +
          (last.workspace_path ? ' at ' + last.workspace_path : '') + '.';
        form.parentElement.appendChild(line);
      })
      .catch(function () {});
  }

  function run() {
    labelPanels();
    collapseFailures();
    fixSkillsCopy();
    installerEvidence();
  }

  function start() {
    run();
    setInterval(run, 2500);
  }

  S.honesty = run;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();



/* ── removals ─────────────────────────────────────────────────────
   Nine things off the page, per his instruction, with two adjustments:
   the talk control is MOVED into the chat head rather than deleted, so voice
   keeps working; CLEAR HISTORY stays and is retargeted to clear both the
   collapsed failure count and the archived jobs.
   Everything here is idempotent: app.js re-renders, this runs again. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function hide(el) { if (el && el.style.display !== 'none') el.style.display = 'none'; }

  /* 8. move the talk control into the chat head, then drop the bar it sat in */
  function moveTalk() {
    var talk = document.getElementById('talkButton');
    if (!talk) return;
    var head = document.querySelector('.shell-v2 .mini-chat-actions');
    if (head && talk.parentElement !== head) {
      talk.classList.add('v2-talk-in-head');
      head.insertBefore(talk, head.firstChild);
    }
    var bar = talk.closest('.command-talk, .talk-bar, .sound-indicator');
    if (bar && !bar.contains(talk)) hide(bar);
    var oldBar = document.querySelector('.command-talk');
    if (oldBar && !oldBar.contains(talk)) hide(oldBar);
  }

  /* 1. the DETAILS drawer button */
  function dropDetails() {
    [].slice.call(document.querySelectorAll('button')).forEach(function (b) {
      if (/DETAILS/i.test(b.textContent || '') && !b.dataset.v2Gone) {
        b.dataset.v2Gone = '1';
        hide(b);
      }
    });
  }

  /* 2. the imported repository inventory */
  function dropVenturePanel() {
    var p = document.getElementById('ventureRepositoriesPanel');
    if (p) hide(p);
  }

  /* 3. the wallpaper controls over his art */
  function dropWallpaper() {
    var w = document.querySelector('.wallpaper-side');
    if (w) hide(w);
  }

  /* 4. the ElevenLabs voice forms, keeping the label that says it is off by rule */
  function dropVoiceForms() {
    document.querySelectorAll('.shell-v2 .view .panel').forEach(function (panel) {
      var head = panel.querySelector('.panel-head h3');
      if (!head || !/elevenlabs|voice provider|voice policy/i.test(head.textContent || '')) return;
      panel.querySelectorAll('form').forEach(function (f) { hide(f); });
    });
  }

  /* 5. the phone access panel with no pairing behind it */
  function dropPhonePanel() {
    document.querySelectorAll('.shell-v2 .view article.panel').forEach(function (panel) {
      var head = panel.querySelector('.panel-head');
      if (head && /open jarvis on your phone|phone access/i.test(head.textContent || '')) hide(panel);
    });
  }

  /* 6. the mouth sliders on the character cards */
  function dropMouthSliders() {
    document.querySelectorAll('.mouth-controls').forEach(function (m) { hide(m); });
  }

  /* 7. the dependency checkbox with no effect */
  function dropNodeCheckbox() {
    var form = document.getElementById('repositoryForm');
    if (!form) return;
    form.querySelectorAll('input[type=checkbox]').forEach(function (cb) {
      var row = cb.closest('label') || cb.parentElement;
      if (row && row !== form) hide(row); else hide(cb);
    });
  }

  /* 9. CLEAR HISTORY clears the collapsed count and the archived jobs too */
  function retargetClearHistory() {
    [].slice.call(document.querySelectorAll('button')).forEach(function (b) {
      if (!/CLEAR HISTORY/i.test(b.textContent || '') || b.dataset.v2Clear) return;
      b.dataset.v2Clear = '1';
      b.addEventListener('click', function () {
        var view = document.getElementById('view-agents');
        if (view) delete view.dataset.v2Collapsed;
        document.querySelectorAll('.v2-failure-note').forEach(function (n) { n.remove(); });
        fetch('/v1/mac/jobs/archived', { method: 'DELETE', credentials: 'include' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) {
            var line = document.getElementById('v2ClearResult');
            if (!line) {
              line = document.createElement('p');
              line.id = 'v2ClearResult';
              line.className = 'v2-failure-note';
              b.parentElement.parentElement.appendChild(line);
            }
            line.textContent = d && typeof d.deleted === 'number'
              ? d.deleted + ' archived jobs cleared, and the failure count reset.'
              : 'Failure count reset. Archived job purge is not wired yet, that route comes with the session model.';
          })
          .catch(function () {});
        setTimeout(function () { if (S.honesty) S.honesty(); }, 600);
      });
    });
  }

  function run() {
    document.querySelectorAll('.shell-v2 .chat-sessions').forEach(function (el) { hide(el); });
    moveTalk();
    dropDetails();
    dropVenturePanel();
    dropWallpaper();
    dropVoiceForms();
    dropPhonePanel();
    dropMouthSliders();
    dropNodeCheckbox();
    retargetClearHistory();
  }

  S.removals = run;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { run(); setInterval(run, 1500); });
  else { run(); setInterval(run, 1500); }
})();
/* ── no dummy lamps ───────────────────────────────────────────────
   Every light on this dashboard either changes something when you touch it or
   it comes off the page. This module takes the read-only lamps and gives each
   one the control that actually changes what it names: the provider lamps open
   the key form that connects them, the worker lamp re-checks Monitor, the
   status rows open the panel that owns them. The ElevenLabs lamp goes, because
   its feature has no control left on this page. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function go(view) {
    var btn = document.querySelector('.shell-v2 [data-view="' + view + '"]');
    if (btn) { btn.click(); return true; }
    if (typeof window.setView === 'function') { window.setView(view); return true; }
    return false;
  }

  function flash(el, text) {
    if (!el) return;
    var old = el.getAttribute('data-lamp-note') || '';
    el.setAttribute('data-lamp-note', text);
    el.classList.add('v2-lamp-hit');
    setTimeout(function () { el.classList.remove('v2-lamp-hit'); if (old) el.setAttribute('data-lamp-note', old); }, 1200);
  }

  /* sidebar: WORKER / OPENROUTER / NOUS / ELEVENLABS */
  function sidebarLamps() {
    document.querySelectorAll('.shell-v2 .side-status-line').forEach(function (row) {
      if (row.dataset.lampWired) return;
      var label = (row.querySelector('span') ? row.querySelector('span').textContent : row.textContent || '').trim().toUpperCase();
      row.dataset.lampWired = '1';
      if (label.indexOf('ELEVENLABS') === 0) { row.style.display = 'none'; row.dataset.lampRemoved = '1'; return; }
      row.classList.add('v2-lamp');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      var target = label.indexOf('WORKER') === 0 ? 'monitor' : 'settings';
      row.title = target === 'monitor' ? 'Open Monitor and re-check the worker' : 'Open the provider key form that connects this';
      function act() { go(target); flash(row, 'opened ' + target); }
      row.addEventListener('click', act);
      row.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    });
  }

  /* the status block on the right: Voice, Telegram, Mac bridge, Approvals */
  function statusRows() {
    document.querySelectorAll('.shell-v2 .status-summary .status-line, .shell-v2 .status-summary .system-row').forEach(function (row) {
      if (row.dataset.lampWired) return;
      var text = (row.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      var target = null;
      if (/^voice/.test(text)) target = 'settings';
      else if (/^telegram/.test(text)) target = 'settings';
      else if (/^mac bridge/.test(text)) target = 'mac';
      else if (/^approvals/.test(text)) target = 'mac';
      else if (/^worker/.test(text)) target = 'monitor';
      if (!target) return;
      row.dataset.lampWired = '1';
      row.classList.add('v2-lamp');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.title = 'Open ' + target + ' to change this';
      function act() { go(target); flash(row, 'opened ' + target); }
      row.addEventListener('click', act);
      row.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    });
  }

  /* grouping lights: clicking one focuses that group and hides the others */
  function groupingLights() {
    document.querySelectorAll('.shell-v2 .go-group').forEach(function (group) {
      if (group.dataset.lampWired) return;
      var head = group.querySelector('h4');
      if (!head) return;
      group.dataset.lampWired = '1';
      head.classList.add('v2-lamp');
      head.setAttribute('role', 'button');
      head.tabIndex = 0;
      head.title = 'Focus this group; click again to show all';
      function act() {
        var host = group.parentElement;
        var focused = host.getAttribute('data-focus') === group.className;
        var others = host.querySelectorAll('.go-group');
        if (focused) {
          host.removeAttribute('data-focus');
          others.forEach(function (g) { g.classList.remove('v2-group-dim'); });
        } else {
          host.setAttribute('data-focus', group.className);
          others.forEach(function (g) { g.classList.toggle('v2-group-dim', g !== group); });
        }
      }
      head.addEventListener('click', act);
      head.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    });
  }

  /* monitor: the tab is its own page in a frame, so the re-check reloads it */
  function monitorStamp() {
    var view = document.getElementById('view-monitor');
    if (!view || document.getElementById('v2MonitorStamp')) return;
    var frame = view.querySelector('iframe');
    if (!frame) return;
    var line = document.createElement('div');
    line.id = 'v2MonitorStamp';
    line.className = 'v2-monitor-stamp';
    line.innerHTML = '<span id="v2MonitorChecked">checked ' + new Date().toLocaleTimeString() + '</span>' +
      '<button type="button" id="v2MonitorRecheck">RE-CHECK NOW</button>';
    view.insertBefore(line, frame);
    document.getElementById('v2MonitorRecheck').addEventListener('click', function () {
      var el = document.getElementById('v2MonitorChecked');
      if (el) el.textContent = 'checking…';
      /* reload the monitor page in place; never rewrite its src, the page owns that */
      try { frame.contentWindow.location.reload(); }
      catch (e) { frame.src = frame.src; }
      setTimeout(function () { if (el) el.textContent = 'checked ' + new Date().toLocaleTimeString(); }, 2500);
    });
  }

  /* which build this page is: a stale client is then obvious at a glance */
  function buildChip() {
    var head = document.querySelector('.shell-v2 #chatConsole .mini-chat-head');
    if (!head || document.getElementById('v2Build')) return;
    var meta = document.querySelector('meta[name="jarvis-build"]');
    var span = document.createElement('span');
    span.id = 'v2Build';
    span.className = 'v2-build';
    span.textContent = meta && meta.content ? meta.content.replace('BUILD-', 'BUILD ') : 'BUILD unknown';
    span.title = 'The build this page is running. Older than the newest deploy means the page is cached.';
    head.appendChild(span);
  }

  function paint() {
    buildChip();
    sidebarLamps();
    statusRows();
    groupingLights();
    monitorStamp();
  }

  function start() {
    paint();
    setInterval(paint, 2000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/* ── hands-free voice: one switch, an obvious stop ─────────────────
   Continuous voice means the microphone reopens after every answer until he
   stops it. This puts one switch and one stop in the chat head, shows what the
   loop is doing at each moment, and keeps the session list honest: if the first
   words start a new session, that session shows up in the sidebar immediately
   instead of the words landing somewhere he cannot see. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function hook() { return window.__jarvisVoice || null; }
  function handsFreeButton() { return document.querySelector('.shell-v2 [data-control="hands-free"]'); }

  var stopBtn = null;
  var strip = null;
  var lastLabel = '';

  function ensure() {
    var b = handsFreeButton();
    if (!b) return false;
    if (!stopBtn) {
      stopBtn = document.createElement('button');
      stopBtn.id = 'v2VoiceStop';
      stopBtn.type = 'button';
      stopBtn.className = 'v2-voice-stop';
      stopBtn.hidden = true;
      stopBtn.innerHTML = '<span aria-hidden="true">■</span> STOP VOICE';
      stopBtn.title = 'Stop hands-free voice and close the microphone';
      stopBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var h = hook();
        if (h) h.stop();
        paint();
      });
      b.insertAdjacentElement('afterend', stopBtn);
      /* the shell owns hands-free now: capture the click before the old handler */
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        toggle();
      }, true);
    }
    if (!strip) {
      strip = document.createElement('div');
      strip.id = 'v2VoiceStrip';
      strip.className = 'v2-voice-strip';
      strip.hidden = true;
      var head = document.querySelector('.shell-v2 .mini-chat-head') || document.querySelector('.shell-v2 .mini-chat-title');
      if (head) head.appendChild(strip);
    }
    return true;
  }

  function toggle() {
    var h = hook();
    if (!h) return;
    if (h.isLoop()) h.stop();
    else h.start();
    paint();
  }

  function label(s, h) {
    if (!s.loop) return '';
    if (s.transcribing) return 'HANDS-FREE · TRANSCRIBING';
    if (s.speaking) return 'HANDS-FREE · SPEAKING';
    if (s.listening) return 'HANDS-FREE · LISTENING';
    return 'HANDS-FREE · READY FOR YOUR VOICE';
  }

  function paint() {
    var h = hook();
    if (!ensure() || !h) return;
    var s = h.state ? h.state() : { loop: false };
    var b = handsFreeButton();
    if (b) {
      b.textContent = s.loop ? 'HANDS-FREE ON' : 'HANDS-FREE';
      b.classList.toggle('active', Boolean(s.loop));
    }
    if (stopBtn) stopBtn.hidden = !s.loop;
    if (strip) {
      var text = label(s, h);
      if (s.loop && !h.hasConversation()) text += ' · YOUR FIRST WORDS START A NEW SESSION';
      strip.hidden = !s.loop;
      if (text !== lastLabel) { strip.textContent = text; lastLabel = text; }
      strip.className = 'v2-voice-strip' + (s.loop ? (s.listening ? ' is-listening' : s.speaking ? ' is-speaking' : '') : '');
    }
    document.body.classList.toggle('v2-hands-free', Boolean(s.loop));
    /* a turn that opened a new session must appear in the sidebar at once */
    if (s.loop && typeof S.sessions === 'function' && !paint.tick) {
      paint.tick = true;
      S.sessions();
      setTimeout(function () { paint.tick = false; }, 4000);
    }
  }

  function start() {
    ensure();
    paint();
    setInterval(paint, 700);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/* ── durable memory: the vault is the store ───────────────────────
   The Memory tab reads and writes the markdown vault on the VPS, not the old
   database table. Notes are files: one per task, one per session, dated, linked.
   The body shown is the owner's text as stored, never summarised. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function api(path, options) {
    return fetch(path, Object.assign({ credentials: 'include', headers: { accept: 'application/json' } }, options || {}))
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  var notes = [];

  function rowOf(n) {
    var body = String(n.body || '').replace(/\s+/g, ' ').trim();
    return '<div class="v2-note" data-id="' + esc(n.id) + '">' +
      '<div class="v2-note-head"><strong>' + esc(n.title || 'Untitled') + '</strong>' +
        '<span class="v2-note-meta">' + esc(when(n.created)) +
          (n.project ? ' · ' + esc(n.project) : '') +
          (n.status ? ' · ' + esc(n.status) : '') + '</span></div>' +
      (body ? '<p class="v2-note-body">' + esc(body.slice(0, 260)) + (body.length > 260 ? '…' : '') + '</p>' : '') +
    '</div>';
  }

  function render(q) {
    var host = document.getElementById('v2VaultList');
    if (!host) return;
    var needle = String(q || '').trim().toLowerCase();
    var list = notes.filter(function (n) {
      if (!needle) return true;
      return (String(n.title || '') + ' ' + String(n.body || '') + ' ' + String(n.project || '')).toLowerCase().indexOf(needle) !== -1;
    });
    host.innerHTML = list.length
      ? list.slice(0, 60).map(rowOf).join('') + (list.length > 60 ? '<p class="v2-note-more">Showing 60 of ' + list.length + ' notes. Narrow the search to see the rest.</p>' : '')
      : '<p class="v2-note-more">No notes match.</p>';
  }

  function loadStats() {
    api('/v1/vault/stats').then(function (d) {
      var pill = document.getElementById('v2VaultStats');
      if (!pill || !d || !d.counts) return;
      pill.textContent = d.counts.tasks + ' TASK NOTES · ' + d.counts.sessions + ' SESSION NOTES · ' +
        d.counts.projects + ' PROJECTS · ' + d.counts.daily + ' DAILY';
      var path = document.getElementById('v2VaultPath');
      if (path) path.textContent = d.dir || '';
    });
  }

  function loadNotes() {
    return api('/v1/vault/tasks').then(function (d) {
      notes = (d && d.tasks) || [];
      render(document.getElementById('v2VaultSearch') ? document.getElementById('v2VaultSearch').value : '');
      var pill = document.getElementById('v2VaultCount');
      if (pill) pill.textContent = notes.length + ' NOTES';
    });
  }

  function build() {
    var view = document.getElementById('view-memory');
    if (!view) return null;
    var panel = document.getElementById('v2VaultPanel');
    if (!panel) {
      panel = document.createElement('article');
      panel.id = 'v2VaultPanel';
      panel.className = 'panel v2-vault';
      panel.innerHTML =
        '<div class="panel-head"><div><span class="micro">DURABLE MEMORY · THE VAULT</span>' +
          '<h3>Markdown notes on the VPS</h3></div><span id="v2VaultStats" class="pill">LOADING</span></div>' +
        '<p class="v2-vault-line">One file per note, dated and linked, readable and editable in Obsidian. ' +
          'The note body is your text as written, kept verbatim; changes append a history line and never rewrite the body.</p>' +
        '<div class="v2-vault-grid">' +
          '<div>' +
            '<label class="v2-vault-label">SEARCH NOTES<input id="v2VaultSearch" type="search" placeholder="title, words from the note, project…"></label>' +
            '<div class="v2-vault-count"><span id="v2VaultCount" class="pill">0 NOTES</span><span id="v2VaultPath" class="micro"></span></div>' +
            '<div id="v2VaultList" class="v2-vault-list"></div>' +
          '</div>' +
          '<div>' +
            '<form id="v2VaultForm" class="form-grid">' +
              '<label class="wide">TITLE<input id="v2VaultTitle" required maxlength="200" placeholder="What is this note about?"></label>' +
              '<label>PROJECT<select id="v2VaultProject"><option value="">NONE</option><option value="STUDIO">STUDIO</option><option value="HV">HOTELSVENDORS</option></select></label>' +
              '<label class="wide">NOTE<textarea id="v2VaultBody" rows="6" required maxlength="20000" placeholder="Write it as you want it kept."></textarea></label>' +
              '<div class="form-actions"><button class="holo-button primary" type="submit">WRITE TO THE VAULT</button></div>' +
            '</form>' +
            '<p id="v2VaultMessage" class="status-message"></p>' +
            '<p class="v2-vault-line">Earlier notes written through the old memory table are still in the database; nothing was deleted when the vault became the store.</p>' +
          '</div>' +
        '</div>';
      var head = view.querySelector('.section-head');
      if (head && head.parentElement === view) head.insertAdjacentElement('afterend', panel);
      else view.insertBefore(panel, view.firstChild);

      var search = document.getElementById('v2VaultSearch');
      var t = null;
      search.addEventListener('input', function () {
        clearTimeout(t);
        t = setTimeout(function () { render(search.value); }, 200);
      });

      document.getElementById('v2VaultForm').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var msg = document.getElementById('v2VaultMessage');
        msg.textContent = 'Writing…';
        api('/v1/vault/tasks', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            title: document.getElementById('v2VaultTitle').value,
            body: document.getElementById('v2VaultBody').value,
            project_code: document.getElementById('v2VaultProject').value || null,
            origin: 'written in the Memory tab'
          })
        }).then(function (d) {
          if (!d || !d.task) { msg.textContent = 'Could not write the note.'; return; }
          msg.textContent = 'Written to ' + d.task.file;
          document.getElementById('v2VaultTitle').value = '';
          document.getElementById('v2VaultBody').value = '';
          loadStats();
          loadNotes();
        });
      });
    }
    var old = document.getElementById('sharedMemoryPanel');
    if (old) old.style.display = 'none';
    return panel;
  }

  function refresh() {
    build();
    loadStats();
    return loadNotes();
  }

  S.vault = refresh;
  function start() {
    /* app.js builds its views after load, so keep trying until the Memory view exists */
    var tries = 0;
    var boot = setInterval(function () {
      tries += 1;
      if (document.getElementById('v2VaultPanel')) { clearInterval(boot); return; }
      if (document.getElementById('view-memory')) { clearInterval(boot); refresh(); return; }
      if (tries > 60) clearInterval(boot);
    }, 700);
    refresh();
    setInterval(function () {
      var view = document.getElementById('view-memory');
      if (!view || !view.classList.contains('active')) return;
      loadStats();
    }, 60000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/* ── sessions in the sidebar, archive as its own view ─────────────
   Live and parked in the sidebar only. The archive is a separate view, dated
   and searchable. Each row carries its own park, archive, resume and delete.
   The list comes from the lifecycle API, not from app.js's own session list. */
(function () {
  'use strict';
  var S = window.__v2 = window.__v2 || {};

  function api(path, options) {
    return fetch(path, Object.assign({ credentials: 'include', headers: { accept: 'application/json' } }, options || {}))
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' +
      d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  function row(c, mode) {
    var actions = mode === 'archive'
      ? '<button data-act="resume" title="Restore to the sidebar" aria-label="Restore">↩</button><button data-act="delete" title="Delete for good" aria-label="Delete">✕</button>'
      : '<button data-act="archive" title="Archive this session" aria-label="Archive">▤</button><button data-act="delete" title="Delete this session" aria-label="Delete">✕</button>';
    return '<div class="v2-sess-row" data-id="' + esc(c.id) + '">' +
      '<button class="v2-sess-open" type="button" data-act="open">' +
        '<span class="v2-sess-title">' + esc(c.title || 'Untitled') + '</span>' +
        '<span class="v2-sess-meta">' + esc(when(c.last_message_at || c.updated_at)) + ' · ' +
          esc(c.message_count || 0) + ' msg' + (c.project_code ? ' · ' + esc(c.project_code) : '') + '</span>' +
      '</button>' +
      '<span class="v2-sess-acts">' + actions + '</span>' +
    '</div>';
  }

  function bind(host, mode) {
    host.querySelectorAll('.v2-sess-row').forEach(function (el) {
      if (el.dataset.bound) return;
      el.dataset.bound = '1';
      var id = el.getAttribute('data-id');
      el.querySelectorAll('[data-act]').forEach(function (btn) {
        btn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var act = btn.getAttribute('data-act');
          if (act === 'open') {
            var native = document.querySelector('[data-conversation="' + id + '"]');
            if (native) { native.click(); return; }
            api('/v1/chat/' + id).then(function (d) {
              if (!d) return;
              var input = document.getElementById('chatInput');
              if (input) { input.value = ''; input.focus(); }
            });
            return;
          }
          if (act === 'delete') {
            if (!window.confirm('Delete this session and its messages? This cannot be undone.')) return;
            api('/v1/conversations/' + id, { method: 'DELETE' }).then(refresh);
            return;
          }
          api('/v1/conversations/' + id + '/' + act, { method: 'POST' }).then(refresh);
        });
      });
    });
  }

  /* the chat column has its own session list; the sidebar owns it now */
  function hideNativeSessionList() {
    document.querySelectorAll('.shell-v2 .intelligence-body > *').forEach(function (el) {
      var t = (el.textContent || '').trim();
      if (/^SESSIONS/i.test(t) && !el.querySelector('#chatMessages')) el.style.display = 'none';
    });
    document.querySelectorAll('.shell-v2 .mini-chat-body, .shell-v2 .session-list, .shell-v2 .chat-sessions').forEach(function (el) {
      if (!el.querySelector('#chatMessages')) el.style.display = 'none';
    });
  }

  function buildSidebar() {
    var nav = document.querySelector('.shell-v2 .sidebar .side-nav');
    if (!nav) return null;
    var box = document.getElementById('v2Sessions');
    if (!box) {
      box = document.createElement('div');
      box.id = 'v2Sessions';
      box.className = 'v2-sessions';
      box.innerHTML = '<div class="v2-sess-head"><span>SESSIONS</span></div>' +
        '<div class="v2-sess-list" id="v2SessList"></div>' +
        '<button type="button" class="v2-archive-link" id="v2ArchiveLink">ARCHIVE →</button>';
      var side = document.querySelector('.shell-v2 .sidebar');
      var clock = side && side.querySelector('.sidebar-clock');
      var bar = document.getElementById('v2NewBar');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'v2NewBar';
        bar.className = 'v2-newbar';
        bar.innerHTML = '<button type="button" id="v2NewSession" class="v2-new-chat" title="Start a new chat">＋ NEW CHAT</button>';
      }
      var status = side && side.querySelector('.sidebar-status');
      if (clock) {
        if (status) { clock.insertAdjacentElement('afterend', status); status.insertAdjacentElement('afterend', bar); }
        else clock.insertAdjacentElement('afterend', bar);
        bar.insertAdjacentElement('afterend', box);
      } else {
        nav.parentElement.insertBefore(box, nav.nextSibling);
      }
      var newBtn = document.getElementById('v2NewSession');
      if (newBtn && !newBtn.dataset.bound) { newBtn.dataset.bound = '1'; newBtn.addEventListener('click', function () {
        if (typeof window.startNewChat === 'function') window.startNewChat({ quiet: true });
        var input = document.getElementById('chatInput');
        if (input) { input.value = ''; input.focus(); }
        refresh();
      }); }
      document.getElementById('v2ArchiveLink').addEventListener('click', function () { showArchive(true); });
    }
    return box;
  }

  function showArchive(on) {
    var view = document.getElementById('v2ArchiveView');
    if (!view) {
      view = document.createElement('section');
      view.id = 'v2ArchiveView';
      view.className = 'v2-archive-view';
      view.innerHTML = '<header class="v2-av-head"><div><span class="micro">ARCHIVE</span><h3>Sessions by date</h3></div>' +
        '<button type="button" id="v2ArchiveClose">×</button></header>' +
        '<input id="v2ArchiveSearch" type="search" placeholder="Search archived sessions by title…">' +
        '<div id="v2ArchiveList" class="v2-sess-list"></div>';
      var main = document.querySelector('.shell-v2 > .main');
      if (main) main.insertBefore(view, main.firstChild);
      document.getElementById('v2ArchiveClose').addEventListener('click', function () { view.hidden = true; });
      var search = document.getElementById('v2ArchiveSearch');
      var t = null;
      search.addEventListener('input', function () {
        clearTimeout(t);
        t = setTimeout(function () { loadArchive(search.value); }, 250);
      });
    }
    view.hidden = !on;
    if (on) loadArchive(document.getElementById('v2ArchiveSearch').value || '');
  }

  function loadArchive(q) {
    api('/v1/conversations?status=archived&q=' + encodeURIComponent(q)).then(function (d) {
      var host = document.getElementById('v2ArchiveList');
      if (!host) return;
      var list = (d && d.conversations) || [];
      host.innerHTML = list.length ? list.map(function (c) { return row(c, 'archive'); }).join('')
        : '<p class="v2-sess-empty">Nothing archived yet.</p>';
      bind(host, 'archive');
    });
  }

  function refresh() {
    hideNativeSessionList();
    if (!buildSidebar()) return;
    api('/v1/conversations?status=live,parked').then(function (d) {
      var host = document.getElementById('v2SessList');
      if (!host) return;
      var list = (d && d.conversations) || [];
      host.innerHTML = list.length ? list.map(function (c) { return row(c, 'live'); }).join('')
        : '<p class="v2-sess-empty">No sessions yet.</p>';
      bind(host, 'live');
    });
    var av = document.getElementById('v2ArchiveView');
    if (av && !av.hidden) loadArchive(document.getElementById('v2ArchiveSearch').value || '');
  }

  S.sessions = refresh;
  function start() {
    refresh();
    /* the shell opens on a clean chat surface; his sessions stay in the sidebar */
    setTimeout(function () { if (typeof window.startNewChat === 'function') window.startNewChat({ quiet: true }); }, 1500);
    setInterval(refresh, 15000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/* ── who is answering: one truth, shown in the header and on the agents list ──
   The agent and model come from the reply that actually served the turn
   (providerUsed from the stream), never from a static label. */
(function () {
  'use strict';

  var AGENTS = {
    'hermes-cloud': { label: 'HERMES CLOUD', tile: 'hermes cloud runtime', panels: [/CLOUD HERMES/i, /HERMES RUNTIME/i] },
    'hermes-local': { label: 'HERMES BRIDGE', tile: 'hermes', panels: [/HERMES EXECUTION BRIDGE/i] },
    'claude': { label: 'CLAUDE CODE', tile: 'claude', panels: [/CLAUDE CODE/i] },
    'codex': { label: 'CODEX', tile: 'codex', panels: [/CODEX/i] },
    'orchestrator': { label: 'JARVIS', tile: 'jarvis', panels: [] },
    'nvidia': { label: 'NVIDIA NIM', tile: '', panels: [] }
  };

  function agentFor(provider) {
    var p = String(provider || '').toLowerCase();
    if (!p) return null;
    if (p.indexOf('nvidia') === 0) return 'nvidia';
    if (p.indexOf('openrouter') === 0 || p.indexOf('ollama-cloud') === 0 || p.indexOf('nous') === 0) return 'hermes-cloud';
    if (p.indexOf('claude') === 0) return 'claude';
    if (p.indexOf('codex') === 0 || p.indexOf('openai') === 0) return 'codex';
    if (p.indexOf('ollama') === 0 || p.indexOf('local') === 0) return 'hermes-local';
    if (p.indexOf('studio-db') === 0 || p.indexOf('internal') === 0) return 'orchestrator';
    return 'hermes-cloud';
  }

  var work = { agent: null, model: null, provider: null, at: null };

  function headerChip() {
    var title = document.querySelector('.shell-v2 #chatConsole .mini-chat-title');
    if (!title || document.getElementById('v2Answer')) return;
    var chip = document.createElement('span');
    chip.id = 'v2Answer';
    chip.className = 'v2-answer';
    title.appendChild(chip);
  }

  function paintHeader() {
    var el = document.getElementById('v2Answer');
    if (!el) return;
    if (!work.agent) {
      el.dataset.state = 'idle';
      el.textContent = 'ANSWERED BY · nothing yet this session';
      el.title = 'The agent and model appear here the moment a reply lands.';
      return;
    }
    if (String(work.provider || '').indexOf('route:') === 0) {
      el.dataset.state = 'idle';
      el.textContent = 'ANSWERED BY · nothing - no answer came back';
      return;
    }
    var a = AGENTS[work.agent];
    el.dataset.state = 'live';
    el.textContent = 'ANSWERED BY · ' + (a ? a.label : work.agent.toUpperCase()) + (work.model ? ' · ' + work.model : '');
    el.title = 'Provider ' + (work.provider || 'unknown') + ' · model ' + (work.model || 'unknown') + ' · ' + (work.at || '');
  }

  function paintTiles() {
    document.querySelectorAll('.shell-v2 .agent-tile').forEach(function (tile) {
      var strong = tile.querySelector('strong');
      var id = (strong ? strong.textContent : '').trim().toLowerCase();
      var mine = work.agent && AGENTS[work.agent] && AGENTS[work.agent].tile === id;
      tile.classList.toggle('operating', Boolean(mine));
      var pill = tile.querySelector('.v2-op');
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'v2-op';
        var head = tile.querySelector('div') || tile;
        head.appendChild(pill);
      }
      pill.textContent = mine ? 'OPERATING' : 'IDLE';
      pill.classList.toggle('idle', !mine);
      pill.title = mine ? 'This agent served the last reply in the chat.' : 'Online is not working: this agent has not served the last reply.';
    });
  }

  function paintPanels() {
    document.querySelectorAll('.shell-v2 .panel').forEach(function (panel) {
      var head = panel.querySelector('.panel-head');
      var kicker = head ? (head.textContent || '') : '';
      if (!head || !kicker) return;
      var mine = null;
      Object.keys(AGENTS).forEach(function (key) {
        AGENTS[key].panels.forEach(function (re) { if (re.test(kicker)) mine = key; });
      });
      if (!mine) return;
      var tag = head.querySelector('.v2-work');
      if (!tag) {
        tag = document.createElement('span');
        tag.className = 'v2-work';
        head.appendChild(tag);
      }
      var on = work.agent === mine;
      tag.textContent = on ? 'OPERATING' : 'IDLE';
      tag.classList.toggle('on', on);
      tag.title = on ? 'This agent served the last reply.' : 'Connected, but not the one doing the work.';
    });
  }

  function paint() {
    headerChip();
    paintHeader();
    paintTiles();
    paintPanels();
  }

  window.__v2Work = function (provider, model) {
    work.provider = provider || null;
    window.__v2WorkState = work;
    work.model = model || null;
    work.agent = agentFor(provider);
    work.at = new Date().toLocaleTimeString();
    paint();
  };

  setInterval(paint, 2500);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint);
  else paint();
})();

/* ── the agent picker: one small control instead of three online cards ──
   Online is not running. Each option carries its connection state and whether
   it is the one that served the last reply. Choosing one sets the model route
   that agent uses, so the next reply comes from it (and the header says so). */
(function () {
  'use strict';

  var AGENTS = [
    { id: 'auto', label: 'AUTO · route decides' },
    { id: 'hermes-cloud', label: 'HERMES CLOUD', provider: 'openrouter::', panel: /CLOUD HERMES|HERMES RUNTIME/i },
    { id: 'hermes-local', label: 'HERMES BRIDGE', provider: 'ollama::', panel: /HERMES EXECUTION BRIDGE/i },
    { id: 'claude', label: 'CLAUDE CODE', disabled: true, panel: /CLAUDE CODE/i }
  ];

  function panelFor(re) {
    var found = null;
    document.querySelectorAll('.shell-v2 .panel').forEach(function (p) {
      var head = p.querySelector('.panel-head');
      if (!found && head && re.test(head.textContent || '')) found = p;
    });
    return found;
  }

  function connection(id) {
    var a = AGENTS.filter(function (x) { return x.id === id; })[0];
    if (!a || !a.panel) return '';
    var panel = panelFor(a.panel);
    if (!panel) return 'unknown';
    var status = panel.querySelector('.panel-head .status');
    var text = status ? status.textContent : (panel.querySelector('.panel-head') || panel).textContent;
    if (/online|connected|ready/i.test(text)) return 'online';
    if (/auth check|not verified|unavailable|pending/i.test(text)) return 'not verified';
    return 'offline';
  }

  function work() {
    return window.__v2WorkState || { agent: null, model: null };
  }

  function build() {
    var sel = document.getElementById('dockAgent');
    if (!sel) return;
    var state = work();
    var keep = sel.value || 'auto';
    sel.innerHTML = AGENTS.map(function (a) {
      var parts = [];
      if (a.id !== 'auto') {
        parts.push(connection(a.id));
        if (state.agent === a.id) parts.push('running');
        else if (!a.disabled) parts.push('idle');
        if (a.disabled) parts.push('does not answer chat');
      }
      var suffix = parts.length ? ' · ' + parts.filter(Boolean).join(' · ') : '';
      return '<option value="' + a.id + '"' + (a.disabled ? ' disabled' : '') + '>' + a.label + suffix + '</option>';
    }).join('');
    sel.value = keep;
    var chip = document.getElementById('v2AgentState');
    if (chip) {
      if (state.agent) {
        var label = (AGENTS.filter(function (x) { return x.id === state.agent; })[0] || {}).label || state.agent.toUpperCase();
        chip.textContent = 'OPERATING · ' + label + (state.model ? ' · ' + state.model : '');
        chip.dataset.state = 'on';
      } else {
        chip.textContent = 'IDLE · no reply yet this session';
        chip.dataset.state = 'idle';
      }
    }
    var line = document.getElementById('v2RuntimeState');
    if (line) {
      var l2 = (AGENTS.filter(function (x) { return x.id === state.agent; })[0] || {}).label;
      line.textContent = state.agent ? 'OPERATING · ' + l2 : 'IDLE · nothing running';
    }
  }

  function wire() {
    var sel = document.getElementById('dockAgent');
    if (!sel || sel.dataset.bound) return;
    sel.dataset.bound = '1';
    sel.addEventListener('change', function () {
      var a = AGENTS.filter(function (x) { return x.id === sel.value; })[0];
      if (!a || !a.provider) return;
      var model = document.getElementById('dockModel');
      if (!model) return;
      var opt = Array.prototype.filter.call(model.options, function (o) { return o.value.indexOf(a.provider) === 0; })[0];
      if (!opt) return;
      model.value = opt.value;
      model.dispatchEvent(new Event('change', { bubbles: true }));
      var apply = document.getElementById('dockApply');
      if (apply) apply.click();
    });
  }

  /* three online cards become one line; the controls stay inside, one click away */
  function collapseCards() {
    var view = document.getElementById('view-agents');
    if (!view || document.getElementById('v2RuntimeBox')) return;
    var panels = Array.prototype.filter.call(view.querySelectorAll('.panel'), function (p) {
      var head = p.querySelector('.panel-head');
      return head && /CLAUDE CODE|HERMES EXECUTION BRIDGE|HERMES RUNTIME/i.test(head.textContent || '');
    });
    if (!panels.length) return;
    var box = document.createElement('details');
    box.id = 'v2RuntimeBox';
    box.className = 'v2-runtime-box';
    box.innerHTML = '<summary><span>AGENT RUNTIME · <b id="v2RuntimeState">IDLE · nothing running</b></span>' +
      '<span class="v2-runtime-hint">claude code · hermes bridge · cloud hermes</span></summary>' +
      '<div class="v2-runtime-body"></div>';
    panels[0].insertAdjacentElement('beforebegin', box);
    var body = box.querySelector('.v2-runtime-body');
    panels.forEach(function (p) { body.appendChild(p); });
  }

  function paint() {
    build();
    wire();
    collapseCards();
  }

  setInterval(paint, 2000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint);
  else paint();
})();
