const DEFAULT_API = 'https://outreach-os-7a0d.onrender.com';

async function getConfig() {
  const cfg = await chrome.storage.local.get(['apiUrl', 'passcode', 'operatorName']);
  return {
    apiUrl: (cfg.apiUrl || DEFAULT_API).replace(/\/+$/, ''),
    passcode: cfg.passcode || '',
    operatorName: cfg.operatorName || 'Team',
  };
}

function buildHeaders(cfg, extra = {}) {
  const h = { ...extra };
  if (cfg.passcode) h['x-team-passcode'] = cfg.passcode;
  if (cfg.operatorName) h['x-operator-name'] = cfg.operatorName;
  return h;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      const cfg = await getConfig();

      if (msg.type === 'GET_CONFIG') {
        sendResponse({ ok: true, config: cfg });
        return;
      }

      if (msg.type === 'CHECK_LEAD') {
        const res = await fetch(`${cfg.apiUrl}/api/leads/check/${encodeURIComponent(msg.handle)}`, {
          headers: buildHeaders(cfg),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
        sendResponse({ ok: true, data });
      } else if (msg.type === 'SAVE_LEAD') {
        const res = await fetch(`${cfg.apiUrl}/api/leads`, {
          method: 'POST',
          headers: buildHeaders(cfg, { 'content-type': 'application/json' }),
          body: JSON.stringify(msg.payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Save failed');
        sendResponse({ ok: true, data });
      } else if (msg.type === 'DRAFT_LEAD') {
        const res = await fetch(`${cfg.apiUrl}/api/leads/${msg.id}/draft`, {
          method: 'POST',
          headers: buildHeaders(cfg),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Draft failed');
        sendResponse({ ok: true, data });
      } else if (msg.type === 'MARK_SENT') {
        const res = await fetch(`${cfg.apiUrl}/api/leads/${msg.id}/mark-sent`, {
          method: 'POST',
          headers: buildHeaders(cfg, { 'content-type': 'application/json' }),
          body: JSON.stringify({ body: msg.body || '' }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Mark sent failed');
        sendResponse({ ok: true, data });
      } else if (msg.type === 'VOICE_REPLY') {
        const res = await fetch(`${cfg.apiUrl}/api/ai/voice-reply`, {
          method: 'POST',
          headers: buildHeaders(cfg, { 'content-type': 'application/json' }),
          body: JSON.stringify(msg.payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Voice analysis failed');
        sendResponse({ ok: true, data });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message || 'Cannot reach Outreach OS server' });
    }
  })();
  return true;
});
