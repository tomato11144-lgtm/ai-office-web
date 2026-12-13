/*
 * AI 비서실 웹앱
 * - Google Identity Services 로그인 -> 릴레이 세션 토큰(sessionStorage)
 * - 탭1: 비서실 지시 (1회 질문, 25초 폴링, 답변 확인 후 ack)
 * - 탭2: 에이전트 채팅방 (28초 피드 동기화, 4·6·8턴 자동 회의)
 * 비밀값은 이 파일에 없습니다. 공개 설정은 config.js에서 읽습니다.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ 설정
  var STORE = {
    session: 'ai-office.session',
    direct: 'ai-office.direct',
    hidden: 'ai-office.hidden',
    mode: 'ai-office.mode',
    turns: 'ai-office.turns',
    config: 'ai-office.config'
  };

  function readJSON(raw, fallback) {
    try {
      var value = JSON.parse(raw);
      return value === null || value === undefined ? fallback : value;
    } catch (e) {
      return fallback;
    }
  }

  var localConfig = readJSON(localStorage.getItem(STORE.config), {});
  var fileConfig = window.APP_CONFIG || {};
  var CLIENT_ID = String(localConfig.GOOGLE_CLIENT_ID || fileConfig.GOOGLE_CLIENT_ID || '').trim();
  var BASE = String(localConfig.RELAY_BASE_URL || fileConfig.RELAY_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  var DEFAULT_TURNS = Number(fileConfig.DEFAULT_MEETING_TURNS) === 8 ? 8
    : Number(fileConfig.DEFAULT_MEETING_TURNS) === 6 ? 6 : 4;

  var DIRECT_POLL_MS = 25000; // 비서실 지시 폴링 주기
  var ROOM_SYNC_MS = 28000;   // 채팅방 피드 동기화 주기
  var DIRECT_MAX = 20;

  // ------------------------------------------------------------------ DOM
  function $(selector) {
    return document.querySelector(selector);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  var loginView = $('#login-view');
  var appView = $('#app-view');
  var gsiSlot = $('#gsi-button');
  var loginError = $('#login-error');
  var configWarning = $('#config-warning');
  var configMissingList = $('#config-missing-list');
  var settingsToggle = $('#settings-toggle');
  var settingsPanel = $('#settings-panel');
  var cfgClientId = $('#cfg-client-id');
  var cfgBaseUrl = $('#cfg-base-url');
  var whoEmail = $('#who-email');
  var directLog = $('#direct-log');
  var directForm = $('#direct-form');
  var directInput = $('#direct-input');
  var targetSelect = $('#target');
  var directRefresh = $('#direct-refresh');
  var chatBox = $('#chat');
  var roomStatus = $('#room-status');
  var roomWait = $('#room-wait');
  var modeSingle = $('#mode-single');
  var modeMeeting = $('#mode-meeting');
  var turnPills = $('#turn-pills');
  var modeHint = $('#mode-hint');
  var roomForm = $('#room-form');
  var roomInput = $('#room-input');
  var toastBox = $('#toast');

  // ------------------------------------------------------------------ 상태
  var directItems = readJSON(sessionStorage.getItem(STORE.direct), []);
  if (!Array.isArray(directItems)) directItems = [];
  var hiddenIds = new Set(readJSON(localStorage.getItem(STORE.hidden), []));
  var feedItems = [];
  var directTimer = null;
  var roomTimer = null;
  var toastTimer = null;
  var currentMode = sessionStorage.getItem(STORE.mode) === 'meeting' ? 'meeting' : 'single';
  var savedTurns = Number(sessionStorage.getItem(STORE.turns));
  var currentTurns = [4, 6, 8].indexOf(savedTurns) >= 0 ? savedTurns : DEFAULT_TURNS;

  // ------------------------------------------------------------------ 유틸
  function getSession() {
    return readJSON(sessionStorage.getItem(STORE.session), null);
  }

  function setSession(session) {
    sessionStorage.setItem(STORE.session, JSON.stringify(session));
  }

  function clearSession() {
    sessionStorage.removeItem(STORE.session);
  }

  function formatTime(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }

  function nowLabel() {
    return new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }

  function toast(message) {
    toastBox.textContent = message;
    toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastBox.hidden = true; }, 3600);
  }

  function sourceMeta(source) {
    if (source === 'pickle') {
      return { label: '피클 AI', short: '피클AI', avatar: '🥒', cls: 'pickle' };
    }
    if (source === 'agent-room') {
      return { label: '메타 뮤즈', short: '메타 뮤즈', avatar: '🎼', cls: 'muse' };
    }
    return { label: '나', short: '나', avatar: '🙋', cls: 'me' };
  }

  /** `[자동 회의 n/m] 주제:` 머리말과 중계용 [직전 답변] 꼬리를 떼고 주제 원문만 남긴다. */
  function topicOf(item) {
    if (item && item.topic) return item.topic;
    var msg = String((item && item.message) || '');
    msg = msg.replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*(?:주제:\s*)?/, '');
    var cut = msg.indexOf('\n\n[직전 답변]');
    if (cut >= 0) msg = msg.slice(0, cut);
    return msg.trim();
  }

  function saveDirect() {
    if (directItems.length > DIRECT_MAX) directItems = directItems.slice(-DIRECT_MAX);
    sessionStorage.setItem(STORE.direct, JSON.stringify(directItems));
  }

  function saveHidden() {
    localStorage.setItem(STORE.hidden, JSON.stringify(Array.from(hiddenIds)));
  }

  // ------------------------------------------------------------------ API
  function api(path, options) {
    options = options || {};
    var session = getSession();
    if (!session || !session.token) {
      showLogin('다시 로그인해 주세요.');
      return Promise.reject(new Error('로그인이 필요합니다.'));
    }
    var headers = { Authorization: 'Bearer ' + session.token };
    var init = { method: options.method || 'GET', headers: headers, cache: 'no-store' };
    if (options.body) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    return fetch(BASE + path, init).catch(function () {
      throw new Error('릴레이 서버에 연결할 수 없습니다. RELAY_BASE_URL을 확인해 주세요.');
    }).then(function (response) {
      if (response.status === 401) {
        clearSession();
        showLogin('세션이 만료되었습니다. 다시 로그인해 주세요.');
        throw new Error('세션이 만료되었습니다.');
      }
      return response.json().catch(function () { return null; }).then(function (data) {
        if (!response.ok) {
          var detail = data && data.detail;
          var message = Array.isArray(detail)
            ? (detail[0] && detail[0].msg) || '요청이 올바르지 않습니다.'
            : detail || '요청 실패 (' + response.status + ')';
          throw new Error(message);
        }
        return data || {};
      });
    });
  }

  // ------------------------------------------------------------------ 로그인
  function setLoginError(message) {
    loginError.textContent = message || '';
  }

  function showLogin(message) {
    clearTimeout(directTimer);
    clearTimeout(roomTimer);
    if (message) setLoginError(message);
    appView.hidden = true;
    loginView.hidden = false;
    checkConfig();
    initGoogle();
  }

  function showApp() {
    var session = getSession();
    if (!session || !BASE) {
      showLogin();
      return;
    }
    loginView.hidden = true;
    appView.hidden = false;
    whoEmail.textContent = session.email || '';
    renderDirect();
    applyMode();
    scheduleDirectPoll();
    syncFeed(true);
    if (currentTab() === 'room') {
      var chat = chatBox;
      chat.scrollTop = chat.scrollHeight;
    }
  }

  function checkConfig() {
    var missing = [];
    if (!CLIENT_ID) missing.push('GOOGLE_CLIENT_ID (Google OAuth 웹 클라이언트 ID)');
    if (!BASE) missing.push('RELAY_BASE_URL (릴레이 서버 주소)');
    configMissingList.innerHTML = '';
    missing.forEach(function (name) {
      configMissingList.appendChild(el('li', null, name));
    });
    configWarning.hidden = missing.length === 0;
    gsiSlot.hidden = missing.length > 0 || !CLIENT_ID;
    if (window.google && window.google.accounts && window.google.accounts.id && CLIENT_ID) {
      try { window.google.accounts.id.renderButton(gsiSlot, googleButtonOptions()); } catch (e) { /* noop */ }
    }
  }

  function googleButtonOptions() {
    return {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text: 'signin_with',
      logo_alignment: 'left',
      locale: 'ko'
    };
  }

  var googleReady = false;

  function whenGoogle() {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      (function check() {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          return resolve();
        }
        if (Date.now() - started > 12000) {
          return reject(new Error('Google 로그인 스크립트를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.'));
        }
        setTimeout(check, 200);
      })();
    });
  }

  function handleCredential(response) {
    setLoginError('');
    if (!response || !response.credential) {
      setLoginError('Google 로그인 응답이 없습니다.');
      return;
    }
    fetch(BASE + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id_token: response.credential })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          throw new Error(data.detail || ('로그인 실패 (' + res.status + ')'));
        }
        var previous = getSession();
        if (previous && previous.email && previous.email !== data.email) {
          directItems = [];
          saveDirect();
        }
        setSession({
          token: data.session_token,
          email: data.email,
          expires_at: data.expires_at
        });
        showApp();
      });
    }).catch(function (error) {
      setLoginError(error.message || '로그인에 실패했습니다.');
    });
  }

  function initGoogle() {
    if (!CLIENT_ID || !BASE) return;
    whenGoogle().then(function () {
      googleReady = true;
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: handleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: 'popup'
      });
      window.google.accounts.id.disableAutoSelect();
      window.google.accounts.id.renderButton(gsiSlot, googleButtonOptions());
    }).catch(function (error) {
      setLoginError(error.message);
    });
  }

  // ------------------------------------------------------------------ 탭
  function currentTab() {
    var active = document.querySelector('.tab.active');
    return active ? active.getAttribute('data-tab') : 'direct';
  }

  function selectTab(name) {
    document.querySelectorAll('.tab').forEach(function (tab) {
      var isActive = tab.getAttribute('data-tab') === name;
      tab.classList.toggle('active', isActive);
      tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach(function (panel) {
      panel.classList.toggle('active', panel.id === 'tab-' + name);
    });
    if (name === 'room') {
      syncFeed(true);
      chatBox.scrollTop = chatBox.scrollHeight;
    } else {
      scheduleDirectPoll();
    }
  }

  // ------------------------------------------------------------------ 탭1: 비서실 지시
  function renderDirect() {
    directLog.innerHTML = '';
    if (!directItems.length) {
      directLog.appendChild(el('p', 'empty', '아직 보낸 지시가 없습니다. 아래에 한 번 전달할 지시를 적어 주세요.'));
      return;
    }
    directItems.slice().reverse().forEach(function (entry) {
      var card = el('div', 'direct-item');
      var meta = el('div', 'direct-meta');
      var who = sourceMeta(entry.source);
      meta.appendChild(el('span', 'tag ' + who.cls, who.label));
      meta.appendChild(el('span', 'time', formatTime(entry.createdAt)));
      card.appendChild(meta);
      card.appendChild(el('p', 'direct-q', entry.text));

      if (entry.status === 'done' && entry.reply) {
        card.appendChild(el('div', 'direct-a done', entry.reply));
        card.appendChild(el('p', 'direct-note', '읽음 처리됨 · ' + formatTime(entry.repliedAt)));
      } else {
        var pending = el('div', 'direct-a pending');
        pending.appendChild(el('span', 'dot'));
        pending.appendChild(document.createTextNode('답변을 기다리는 중'));
        card.appendChild(pending);
      }
      directLog.appendChild(card);
    });
    directLog.scrollTop = 0;
  }

  function scheduleDirectPoll() {
    clearTimeout(directTimer);
    var hasPending = directItems.some(function (entry) { return entry.status === 'pending'; });
    if (!hasPending || !getSession()) return;
    directTimer = setTimeout(pollDirect, DIRECT_POLL_MS);
  }

  function pollDirect() {
    var pending = directItems.filter(function (entry) { return entry.status === 'pending'; });
    if (!pending.length) return Promise.resolve();
    return api('/api/agent-chat/feed?limit=200').then(function (data) {
      var byId = {};
      (data.items || []).forEach(function (item) { byId[item.id] = item; });
      var changed = false;
      directItems.forEach(function (entry) {
        if (entry.status !== 'pending') return;
        var remote = byId[entry.id];
        if (!remote) return;
        if (remote.status === 'done' && remote.reply) {
          entry.status = 'done';
          entry.reply = remote.reply;
          entry.repliedAt = remote.replied_at;
          changed = true;
          ack(entry.id);
        }
      });
      if (changed) {
        saveDirect();
        renderDirect();
      }
    }).catch(function (error) {
      toast(error.message);
    }).then(function () {
      scheduleDirectPoll();
    });
  }

  function ack(itemId) {
    api('/api/muse-chat/ack', { method: 'POST', body: { id: itemId } }).catch(function () {
      /* ack 실패는 화면 표시를 막지 않는다 */
    });
  }

  function sendDirect(event) {
    event.preventDefault();
    var text = directInput.value.trim();
    if (!text) return;
    var button = directForm.querySelector('button[type="submit"]');
    button.disabled = true;
    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, source: targetSelect.value, meeting_turns: 1 }
    }).then(function (data) {
      var item = data.item;
      directItems.push({
        id: item.id,
        text: text,
        source: item.source,
        createdAt: item.created_at,
        status: 'pending',
        reply: null,
        repliedAt: null
      });
      saveDirect();
      renderDirect();
      directInput.value = '';
      scheduleDirectPoll();
    }).catch(function (error) {
      toast(error.message);
    }).then(function () {
      button.disabled = false;
    });
  }

  // ------------------------------------------------------------------ 탭2: 채팅방
  function relayBadge(item) {
    var meta = sourceMeta(item.source);
    var state = item.status === 'pending'
      ? meta.short + '에게 전달 중'
      : meta.short + ' 답변 도착';
    return '🤝 회의 ' + item.turn_index + '/' + item.max_turns + ' · ' + state;
  }

  function avatar(emoji, cls) {
    var node = el('div', 'avatar ' + cls, emoji);
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  function userBubble(text, item) {
    var row = el('div', 'row me');
    var bubble = el('div', 'bubble user');
    if (item && item.meeting_id) {
      bubble.appendChild(el('span', 'bubble-badge', '회의 ' + item.turn_index + '/' + item.max_turns));
    }
    bubble.appendChild(el('div', 'bubble-text', text));
    bubble.appendChild(el('span', 'time', formatTime(item && item.created_at)));
    row.appendChild(bubble);
    row.appendChild(avatar('🙋', 'me'));
    return row;
  }

  function agentBubble(item) {
    var meta = sourceMeta(item.source);
    var row = el('div', 'row ' + meta.cls);
    row.appendChild(avatar(meta.avatar, meta.cls));
    var stack = el('div', 'stack');
    stack.appendChild(el('div', 'name ' + meta.cls, meta.label));
    var bubble = el('div', 'bubble ' + meta.cls);
    if (item.meeting_id) {
      bubble.appendChild(el('span', 'bubble-badge', '회의 ' + item.turn_index + '/' + item.max_turns));
    }
    bubble.appendChild(el('div', 'bubble-text', item.reply || ''));
    bubble.appendChild(el('span', 'time', formatTime(item.replied_at)));
    stack.appendChild(bubble);
    row.appendChild(stack);
    return row;
  }

  function renderChat() {
    var atBottom = chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < 90;
    var visible = feedItems.filter(function (item) { return !hiddenIds.has(item.id); });
    chatBox.innerHTML = '';
    if (!visible.length) {
      chatBox.appendChild(el('p', 'empty', feedItems.length
        ? '대화를 화면에서 정리했습니다. ‘되돌리기’로 복원할 수 있어요.'
        : '대화가 여기에 표시됩니다. 피클 AI와 메타 뮤즈가 번갈아 답합니다.'));
    } else {
      visible.sort(function (a, b) {
        return String(a.created_at || '').localeCompare(String(b.created_at || ''));
      });
      var fragment = document.createDocumentFragment();
      visible.forEach(function (item) {
        var isMeeting = Boolean(item.meeting_id);
        if (isMeeting && Number(item.turn_index) >= 2) {
          fragment.appendChild(el('div', 'relay-badge', relayBadge(item)));
        } else {
          fragment.appendChild(userBubble(topicOf(item), item));
          if (isMeeting) {
            fragment.appendChild(el('div', 'relay-badge', relayBadge(item)));
          }
        }
        if (item.status === 'done' && item.reply) {
          fragment.appendChild(agentBubble(item));
        } else if (item.status === 'pending' && !isMeeting) {
          var waiting = el('div', 'pending-line');
          waiting.appendChild(el('span', 'dot'));
          waiting.appendChild(document.createTextNode('다음 답변을 기다려요'));
          fragment.appendChild(waiting);
        }
      });
      chatBox.appendChild(fragment);
    }
    if (atBottom) chatBox.scrollTop = chatBox.scrollHeight;
  }

  function syncFeed(silent) {
    clearTimeout(roomTimer);
    if (!getSession()) return Promise.resolve();
    return api('/api/agent-chat/feed?limit=200').then(function (data) {
      feedItems = Array.isArray(data.items) ? data.items : [];
      renderChat();
      var pendingCount = feedItems.filter(function (item) { return item.status === 'pending'; }).length;
      roomStatus.textContent = pendingCount
        ? '대기 ' + pendingCount + '건 · 다음 답변을 기다려요'
        : '동기화 ' + nowLabel() + ' · 대화 ' + feedItems.length + '건';
      roomStatus.classList.toggle('waiting', pendingCount > 0);
      roomWait.hidden = pendingCount === 0;
    }).catch(function (error) {
      roomStatus.textContent = '동기화 실패 · ' + error.message;
      if (!silent) toast(error.message);
    }).then(function () {
      clearTimeout(roomTimer);
      if (getSession()) {
        roomTimer = setTimeout(function () { syncFeed(true); }, ROOM_SYNC_MS);
      }
    });
  }

  function applyMode() {
    modeSingle.classList.toggle('active', currentMode === 'single');
    modeMeeting.classList.toggle('active', currentMode === 'meeting');
    turnPills.hidden = currentMode !== 'meeting';
    Array.prototype.forEach.call(turnPills.querySelectorAll('.pill'), function (pill) {
      var turns = Number(pill.getAttribute('data-turns'));
      pill.classList.toggle('active', turns === currentTurns);
      pill.setAttribute('aria-pressed', turns === currentTurns ? 'true' : 'false');
    });
    if (currentMode === 'meeting') {
      modeHint.textContent = '메타 뮤즈와 피클 AI가 ' + currentTurns + '턴 동안 번갈아 답합니다.';
      roomInput.placeholder = currentTurns + '턴 자동 회의 주제를 입력하세요';
    } else {
      modeHint.textContent = '한 번만 묻고 답을 기다립니다.';
      roomInput.placeholder = '피클 AI에게 한 번 물어보기';
    }
    sessionStorage.setItem(STORE.mode, currentMode);
    sessionStorage.setItem(STORE.turns, String(currentTurns));
  }

  function sendRoom(event) {
    event.preventDefault();
    var text = roomInput.value.trim();
    if (!text) return;
    var button = roomForm.querySelector('button[type="submit"]');
    var meeting = currentMode === 'meeting';
    button.disabled = true;
    var body = { message: text, meeting_turns: meeting ? currentTurns : 1 };
    if (!meeting) body.source = 'web';
    api('/api/muse-chat/send', { method: 'POST', body: body }).then(function () {
      roomInput.value = '';
      return syncFeed(true);
    }).catch(function (error) {
      toast(error.message);
    }).then(function () {
      button.disabled = false;
    });
  }

  // ------------------------------------------------------------------ 이벤트
  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      selectTab(tab.getAttribute('data-tab'));
    });
  });

  directForm.addEventListener('submit', sendDirect);
  directRefresh.addEventListener('click', function () {
    pollDirect().then(function () { toast('최신 상태를 확인했습니다.'); });
  });

  roomForm.addEventListener('submit', sendRoom);

  modeSingle.addEventListener('click', function () {
    currentMode = 'single';
    applyMode();
    roomInput.focus();
  });

  modeMeeting.addEventListener('click', function () {
    currentMode = 'meeting';
    applyMode();
    roomInput.focus();
  });

  turnPills.addEventListener('click', function (event) {
    var pill = event.target.closest('.pill');
    if (!pill) return;
    var turns = Number(pill.getAttribute('data-turns'));
    if ([4, 6, 8].indexOf(turns) >= 0) {
      currentTurns = turns;
      applyMode();
    }
  });

  $('#tidy').addEventListener('click', function () {
    feedItems.forEach(function (item) { hiddenIds.add(item.id); });
    saveHidden();
    renderChat();
    toast('화면에서만 정리했습니다. 서버 기록은 그대로입니다.');
  });

  $('#restore').addEventListener('click', function () {
    hiddenIds.clear();
    saveHidden();
    renderChat();
  });

  $('#logout').addEventListener('click', function () {
    clearSession();
    clearTimeout(directTimer);
    clearTimeout(roomTimer);
    showLogin('로그아웃되었습니다.');
  });

  settingsToggle.addEventListener('click', function () {
    settingsPanel.hidden = !settingsPanel.hidden;
  });

  cfgClientId.value = CLIENT_ID;
  cfgBaseUrl.value = BASE;

  $('#cfg-save').addEventListener('click', function () {
    var next = {
      GOOGLE_CLIENT_ID: cfgClientId.value.trim(),
      RELAY_BASE_URL: cfgBaseUrl.value.trim().replace(/\/+$/, '')
    };
    localStorage.setItem(STORE.config, JSON.stringify(next));
    location.reload();
  });

  $('#cfg-clear').addEventListener('click', function () {
    localStorage.removeItem(STORE.config);
    location.reload();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !getSession()) return;
    if (currentTab() === 'direct' && directItems.some(function (entry) { return entry.status === 'pending'; })) {
      pollDirect();
    } else {
      syncFeed(true);
    }
  });

  // ------------------------------------------------------------------ 시작
  (function boot() {
    var session = getSession();
    if (session && session.expires_at) {
      var expiry = new Date(session.expires_at);
      if (!isNaN(expiry.getTime()) && expiry.getTime() <= Date.now()) {
        clearSession();
        session = null;
      }
    }
    checkConfig();
    if (session && BASE) {
      showApp();
    } else {
      showLogin('');
    }
  })();
})();
