const isZh = (navigator.language || '').toLowerCase().startsWith('zh');

const copy = isZh
  ? {
      unpaired: '未配对',
      connected: '已连接',
      paused: '已暂停',
      reconnecting: '重连中',
      runtimeLabel: 'MateOne 本机地址',
      codeLabel: '6 位配对码',
      profileInputLabel: '设备备注（可选）',
      pairBtn: '配对并连接',
      pairing: '正在配对…',
      profileLabel: '配置文件',
      tabsLabel: '受控标签页',
      pauseBtn: '暂停 Agent 控制',
      resumeBtn: '恢复 Agent 控制',
      clipBtn: '剪藏当前页到 MateOne',
      clipping: '正在发送…',
      clippedOk: '已发送到 MateOne 设置 → 自动操作',
      reconnectBtn: '重新连接',
      unpairBtn: '断开配对',
      footer: '新页面将在后台独立窗口打开，不会抢占当前焦点。',
    }
  : {
      unpaired: 'Unpaired',
      connected: 'Connected',
      paused: 'Paused',
      reconnecting: 'Offline',
      runtimeLabel: 'MateOne Runtime URL',
      codeLabel: '6-digit Pairing Code',
      profileInputLabel: 'Profile Label (optional)',
      pairBtn: 'Pair & Connect',
      pairing: 'Pairing…',
      profileLabel: 'Profile',
      tabsLabel: 'Managed Tabs',
      pauseBtn: 'Pause Agent Control',
      resumeBtn: 'Resume Agent Control',
      clipBtn: 'Clip Page to MateOne',
      clipping: 'Sending…',
      clippedOk: 'Sent to MateOne Settings → Automation',
      reconnectBtn: 'Reconnect',
      unpairBtn: 'Unpair',
      footer: 'New pages open in a background window without stealing focus.',
    };

const el = (id) => document.getElementById(id);

function applyI18n() {
  el('lbl-runtime').textContent = copy.runtimeLabel;
  el('lbl-code').textContent = copy.codeLabel;
  el('lbl-profile').textContent = copy.profileInputLabel;
  el('pair-btn').textContent = copy.pairBtn;
  el('lbl-profile-name').textContent = copy.profileLabel;
  el('lbl-tabs').textContent = copy.tabsLabel;
  el('clip-btn').textContent = copy.clipBtn;
  el('reconnect-btn').textContent = copy.reconnectBtn;
  el('unpair-btn').textContent = copy.unpairBtn;
  el('footer-hint').textContent = copy.footer;
}

function showError(msg) {
  const banner = el('error-banner');
  if (!msg) {
    banner.classList.add('hidden');
    banner.textContent = '';
    return;
  }
  banner.textContent = msg;
  banner.classList.remove('hidden');
}

function renderState(s) {
  if (!s) return;
  el('version-label').textContent = `v${s.version || '0.3.1'}`;
  const badge = el('status-badge');
  badge.className = 'badge';
  if (!s.paired) {
    badge.classList.add('badge-idle');
    badge.textContent = copy.unpaired;
    el('pair-panel').classList.remove('hidden');
    el('connected-panel').classList.add('hidden');
    if (s.runtimeUrl) el('runtime-url').value = s.runtimeUrl;
    setTimeout(() => el('pair-code')?.focus(), 50);
  } else {
    el('pair-panel').classList.add('hidden');
    el('connected-panel').classList.remove('hidden');
    el('val-profile').textContent = s.profileLabel || s.browser || 'Chrome';
    el('val-tabs').textContent = String(s.agentTabCount ?? 0);
    el('pause-btn').textContent = s.paused ? copy.resumeBtn : copy.pauseBtn;
    if (s.paused) {
      badge.classList.add('badge-warn');
      badge.textContent = copy.paused;
    } else if (s.connected) {
      badge.classList.add('badge-ok');
      badge.textContent = copy.connected;
    } else {
      badge.classList.add('badge-err');
      badge.textContent = copy.reconnecting;
    }
  }
  showError(s.lastError || '');
}

async function send(msg) {
  return chrome.runtime.sendMessage(msg);
}

applyI18n();

const pairCodeInput = el('pair-code');
pairCodeInput.addEventListener('input', () => {
  const digits = pairCodeInput.value.replace(/\D+/g, '').slice(0, 6);
  if (pairCodeInput.value !== digits) pairCodeInput.value = digits;
});
pairCodeInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    el('pair-btn').click();
  }
});

el('pair-btn').addEventListener('click', async () => {
  const btn = el('pair-btn');
  btn.disabled = true;
  btn.textContent = copy.pairing;
  showError('');
  const resp = await send({
    type: 'pair',
    runtimeUrl: el('runtime-url').value,
    code: el('pair-code').value,
    profileLabel: el('profile-label').value,
  });
  btn.disabled = false;
  btn.textContent = copy.pairBtn;
  if (!resp?.ok) {
    showError(resp?.error || 'Pairing failed');
    return;
  }
  el('pair-code').value = '';
  renderState(resp.state);
});

el('clip-btn').addEventListener('click', async () => {
  const btn = el('clip-btn');
  btn.disabled = true;
  btn.textContent = copy.clipping;
  showError('');
  const resp = await send({ type: 'clipActiveTab', op: 'summarize' });
  btn.disabled = false;
  if (!resp?.ok) {
    btn.textContent = copy.clipBtn;
    showError(resp?.error || 'Clip failed');
    return;
  }
  btn.textContent = copy.clippedOk;
  setTimeout(() => {
    btn.textContent = copy.clipBtn;
  }, 2200);
});

el('pause-btn').addEventListener('click', async () => {
  const resp = await send({ type: 'togglePause' });
  if (resp?.ok) renderState(resp.state);
});

el('reconnect-btn').addEventListener('click', async () => {
  const resp = await send({ type: 'reconnect' });
  if (resp?.ok) renderState(resp.state);
});

el('unpair-btn').addEventListener('click', async () => {
  const resp = await send({ type: 'unpair' });
  if (resp?.ok) renderState(resp.state);
});

send({ type: 'getState' }).then((resp) => {
  if (resp?.ok) renderState(resp.state);
});
