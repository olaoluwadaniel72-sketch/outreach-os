(() => {
  if (window.__outreachOsHudLoaded) return;
  window.__outreachOsHudLoaded = true;

  const IGNORE_PATHS = new Set([
    'p', 'reel', 'reels', 'explore', 'stories', 'tv', 'accounts', 'direct',
    'about', 'legal', 'developer', 'create', 'emails', 'challenge', ''
  ]);

  let minimized = false;
  let currentHandle = null;
  let currentInfo = null;
  let currentCheck = null;
  let checkCache = new Map();
  let scanTimer = null;

  // Shadow DOM host so IG styles never clash
  const host = document.createElement('div');
  host.id = 'outreach-os-hud-host';
  host.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif;';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      .hud {
        width: 320px; background: #101218; color: #f3f4f8;
        border: 1px solid #2a2f40; border-radius: 14px;
        box-shadow: 0 12px 32px rgba(0,0,0,0.55); overflow: hidden;
        font-size: 13px; line-height: 1.4;
      }
      .hud.min { width: auto; }
      .bar {
        display: flex; align-items: center; justify-content: space-between;
        padding: 9px 12px; background: #161923; border-bottom: 1px solid #262a38;
        cursor: pointer;
      }
      .brand { display: flex; align-items: center; gap: 7px; font-weight: 700; font-size: 12.5px; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 8px #22c55e; }
      .dot.off { background: #ef4444; box-shadow: none; }
      .min-btn {
        background: transparent; border: none; color: #989eb3; cursor: pointer;
        font-size: 15px; padding: 0 4px; line-height: 1;
      }
      .body { padding: 12px; display: flex; flex-direction: column; gap: 9px; }
      .hud.min .body { display: none; }
      .status {
        display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px;
        border-radius: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.03em; width: fit-content;
      }
      .status.new { background: rgba(34,197,94,0.16); color: #86efac; border: 1px solid rgba(34,197,94,0.4); }
      .status.warn { background: rgba(245,165,36,0.16); color: #fcd34d; border: 1px solid rgba(245,165,36,0.4); }
      .status.contacted { background: rgba(239,68,68,0.18); color: #fca5a5; border: 1px solid rgba(239,68,68,0.45); }
      .status.idle { background: #1c202d; color: #989eb3; border: 1px solid #2a2f40; }
      .handle-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
      .handle { font-size: 15px; font-weight: 700; color: #fff; }
      .meta { font-size: 11.5px; color: #989eb3; }
      .snippet {
        font-size: 11.5px; color: #b7bdd0; background: #0c0d11;
        padding: 6px 8px; border-radius: 7px; border: 1px solid #222634;
        max-height: 54px; overflow: hidden;
      }
      .actions { display: flex; gap: 7px; flex-wrap: wrap; }
      button.btn {
        flex: 1; padding: 7px 9px; border-radius: 8px; border: 1px solid #2a2f40;
        background: #1b1f2c; color: #f3f4f8; font-weight: 600; font-size: 12px; cursor: pointer;
      }
      button.btn:hover { filter: brightness(1.15); }
      button.btn.primary { background: #7c5cff; border-color: #7c5cff; color: #fff; }
      button.btn.green { background: rgba(34,197,94,0.18); border-color: rgba(34,197,94,0.45); color: #86efac; }
      button.btn:disabled { opacity: 0.55; cursor: default; }
      textarea {
        width: 100%; background: #0c0d11; color: #f3f4f8; border: 1px solid #2a2f40;
        border-radius: 8px; padding: 8px; font-size: 12px; line-height: 1.4;
        font-family: inherit; resize: vertical;
      }
      .msg { font-size: 11.5px; color: #a78bfa; }
      .voice-box {
        background: #0c0d11; border: 1px solid #2a2f40; border-radius: 9px;
        padding: 9px; display: flex; flex-direction: column; gap: 7px;
        max-height: 280px; overflow-y: auto;
      }
      .reply-opt {
        background: #161923; border: 1px solid #2a2f40; border-radius: 7px;
        padding: 7px 8px; cursor: pointer; font-size: 12px;
      }
      .reply-opt:hover { border-color: #7c5cff; }
      .reply-label { font-size: 10.5px; font-weight: 700; color: #f5a524; text-transform: uppercase; margin-bottom: 3px; }
      .hidden { display: none !important; }
    </style>
    <div class="hud" id="hud">
      <div class="bar" id="bar">
        <div class="brand">
          <span class="dot" id="dot"></span>
          <span id="barTitle">Outreach OS · Reading</span>
        </div>
        <button class="min-btn" id="minBtn" title="Minimize">−</button>
      </div>
      <div class="body" id="body">
        <div class="status idle" id="statusPill">Scrolling Instagram...</div>
        <div class="handle-row">
          <div class="handle" id="handleText">—</div>
          <div class="meta" id="metaText"></div>
        </div>
        <div class="snippet hidden" id="snippetBox"></div>
        <div class="actions" id="primaryActions">
          <button class="btn" id="saveBtn" disabled>Save Lead</button>
          <button class="btn primary" id="draftBtn" disabled>Draft DM Now</button>
        </div>
        <div class="actions">
          <button class="btn" id="voiceBtn">🎙️ Listen to Voice Note</button>
          <button class="btn hidden" id="recBtn">🔴 Record Audio</button>
        </div>
        <div id="voiceWrap" class="voice-box hidden"></div>
        <div id="draftWrap" class="hidden">
          <textarea id="draftText" rows="4"></textarea>
          <div class="actions" style="margin-top:7px;">
            <button class="btn primary" id="copyChatBtn">Copy &amp; Open Chat</button>
            <button class="btn green" id="markSentBtn">Mark Sent</button>
          </div>
        </div>
        <div class="msg hidden" id="feedbackMsg"></div>
      </div>
    </div>
  `;

  const $ = (id) => shadow.getElementById(id);

  $('bar').addEventListener('click', (e) => {
    if (e.target === $('minBtn') || minimized) {
      minimized = !minimized;
      $('hud').classList.toggle('min', minimized);
      $('minBtn').textContent = minimized ? '+' : '−';
    }
  });

  function showFeedback(text) {
    const el = $('feedbackMsg');
    el.textContent = text;
    el.classList.remove('hidden');
  }

  function parseFollowersCount(text) {
    const m = String(text || '').match(/([\d.,]+)\s*([KMB]?)\s+followers/i);
    if (!m) return null;
    let num = parseFloat(m[1].replace(/,/g, ''));
    const unit = (m[2] || '').toUpperCase();
    if (unit === 'K') num *= 1000;
    else if (unit === 'M') num *= 1000000;
    else if (unit === 'B') num *= 1000000000;
    return Number.isNaN(num) ? null : Math.round(num);
  }

  function fmtFollowers(n) {
    if (!n) return '';
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M followers';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K followers';
    return `${n} followers`;
  }

  function extractHandleFromHref(href) {
    if (!href) return '';
    const m = href.match(/^\/([a-zA-Z0-9._]{2,30})\/?$/);
    if (!m) return '';
    const h = m[1].toLowerCase();
    return IGNORE_PATHS.has(h) ? '' : h;
  }

  // Detect the account currently being viewed (either profile page OR post/Reel in viewport)
  function detectActiveAccount() {
    const parts = window.location.pathname.split('/').filter(Boolean);

    // 1. Direct Profile Page: instagram.com/<handle>/
    if (parts.length >= 1 && !IGNORE_PATHS.has(parts[0].toLowerCase()) && !['p', 'reel', 'reels'].includes(parts[0].toLowerCase())) {
      const handle = parts[0].toLowerCase();
      const header = document.querySelector('header');
      const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
      const followers = parseFollowersCount(metaDesc) || parseFollowersCount(header?.innerText || '');
      let bio = '';
      if (header) {
        const lines = (header.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean);
        bio = lines.slice(4, 9).join(' · ').slice(0, 260);
      }
      return { handle, followers, bio, recent_content_notes: '', source_context: window.location.href };
    }

    // 2. Feed / Reels / Post page: find the article or media container closest to viewport center
    const centerY = window.innerHeight / 2;
    const candidates = Array.from(document.querySelectorAll('article, main section, div[role="presentation"]'));
    let bestEl = null;
    let bestDist = Infinity;

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.height < 180 || rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const elCenter = rect.top + rect.height / 2;
      const dist = Math.abs(elCenter - centerY);
      if (dist < bestDist) {
        // Must contain a valid profile link
        const links = el.querySelectorAll('a[href^="/"]');
        for (const a of links) {
          const h = extractHandleFromHref(a.getAttribute('href'));
          if (h) {
            bestDist = dist;
            bestEl = { el, handle: h };
            break;
          }
        }
      }
    }

    if (bestEl) {
      const text = (bestEl.el.innerText || '').replace(/\s+/g, ' ').trim();
      const snippet = text.slice(0, 220);
      return {
        handle: bestEl.handle,
        followers: null,
        bio: '',
        recent_content_notes: snippet,
        source_context: `Scrolled on ${window.location.pathname}`,
      };
    }

    return null;
  }

  function renderLeadState(info, check) {
    $('handleText').textContent = `@${info.handle}`;
    $('metaText').textContent = fmtFollowers(info.followers || check?.lead?.followers);
    const snip = info.bio || info.recent_content_notes || check?.lead?.bio || '';
    if (snip) {
      $('snippetBox').textContent = snip.slice(0, 150);
      $('snippetBox').classList.remove('hidden');
    } else {
      $('snippetBox').classList.add('hidden');
    }

    $('saveBtn').disabled = false;
    $('draftBtn').disabled = false;
    $('feedbackMsg').classList.add('hidden');

    if (!check) {
      $('dot').classList.add('off');
      $('statusPill').className = 'status contacted';
      $('statusPill').textContent = 'DISCONNECTED / CHECK PASSCODE';
      $('barTitle').textContent = 'Outreach OS · Offline';
      showFeedback('Click the Outreach OS icon in Chrome toolbar -> Server ⚙ to set your Cloud URL & Passcode.');
      return;
    }

    $('dot').classList.remove('off');
    if (check.exists && check.anyContacted) {
      const linked = check.linked?.length ? ` · Linked @${check.linked[0].handle}` : '';
      $('statusPill').className = 'status contacted';
      $('statusPill').textContent = `ALREADY CONTACTED (${check.lead.status})${linked}`;
      $('barTitle').textContent = `@${info.handle} · Contacted`;
      $('saveBtn').textContent = 'Already Contacted';
    } else if (check.exists) {
      $('statusPill').className = 'status warn';
      $('statusPill').textContent = `IN QUEUE (${check.lead.status})`;
      $('barTitle').textContent = `@${info.handle} · Saved`;
      $('saveBtn').textContent = 'Saved ✓';
    } else {
      $('statusPill').className = 'status new';
      $('statusPill').textContent = 'NEW LEAD DETECTED';
      $('barTitle').textContent = `@${info.handle} · New Lead`;
      $('saveBtn').textContent = 'Save to Queue';
    }

    if (check.lead?.draft_day0) {
      $('draftText').value = check.lead.draft_day0;
      $('draftWrap').classList.remove('hidden');
    } else {
      $('draftWrap').classList.add('hidden');
    }
  }

  async function inspectScreen() {
    const info = detectActiveAccount();
    if (!info || !info.handle) return;
    if (info.handle === currentHandle && currentCheck) return;

    currentHandle = info.handle;
    currentInfo = info;

    const cached = checkCache.get(info.handle);
    if (cached && Date.now() - cached.ts < 60000) {
      currentCheck = cached.data;
      renderLeadState(info, currentCheck);
      return;
    }

    chrome.runtime.sendMessage({ type: 'CHECK_LEAD', handle: info.handle }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        currentCheck = null;
        renderLeadState(info, null);
        return;
      }
      currentCheck = res.data;
      checkCache.set(info.handle, { ts: Date.now(), data: res.data });
      if (currentHandle === info.handle) {
        renderLeadState(info, currentCheck);
      }
    });
  }

  function scheduleInspect() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(inspectScreen, 550);
  }

  // Save Lead button
  $('saveBtn').addEventListener('click', () => {
    if (!currentInfo) return;
    $('saveBtn').disabled = true;
    $('saveBtn').textContent = 'Saving...';
    chrome.runtime.sendMessage(
      {
        type: 'SAVE_LEAD',
        payload: {
          handle: currentInfo.handle,
          followers: currentInfo.followers,
          bio: currentInfo.bio,
          recent_content_notes: currentInfo.recent_content_notes,
          source: 'chrome_extension',
          source_context: currentInfo.source_context,
          status: 'warmup',
        },
      },
      (res) => {
        $('saveBtn').disabled = false;
        if (!res?.ok) {
          showFeedback(res?.error || 'Could not save');
          $('saveBtn').textContent = 'Save to Queue';
          return;
        }
        currentCheck = { exists: true, anyContacted: false, lead: res.data.lead, linked: res.data.lead.linked_accounts || [] };
        checkCache.set(currentInfo.handle, { ts: Date.now(), data: currentCheck });
        renderLeadState(currentInfo, currentCheck);
        showFeedback(`Saved @${currentInfo.handle} to your Warm-up Queue!`);
      }
    );
  });

  // Draft DM Now button (saves if needed, then calls AI drafter right inside the HUD)
  $('draftBtn').addEventListener('click', () => {
    if (!currentInfo) return;
    $('draftBtn').disabled = true;
    $('draftBtn').textContent = 'Drafting...';
    showFeedback('Saving lead & drafting personalized DM...');

    const runDraft = (leadId) => {
      chrome.runtime.sendMessage({ type: 'DRAFT_LEAD', id: leadId }, (dRes) => {
        $('draftBtn').disabled = false;
        $('draftBtn').textContent = 'Re-draft DM';
        if (!dRes?.ok) {
          showFeedback(dRes?.error || 'AI draft failed');
          return;
        }
        const lead = dRes.data.lead;
        currentCheck = { exists: true, anyContacted: false, lead, linked: [] };
        checkCache.set(currentInfo.handle, { ts: Date.now(), data: currentCheck });
        $('draftText').value = lead.draft_day0 || '';
        $('draftWrap').classList.remove('hidden');
        showFeedback(`Drafted with ${dRes.data.provider}! Edit if needed, then Copy & Open Chat.`);
      });
    };

    if (currentCheck?.lead?.id) {
      runDraft(currentCheck.lead.id);
    } else {
      chrome.runtime.sendMessage(
        {
          type: 'SAVE_LEAD',
          payload: {
            handle: currentInfo.handle,
            followers: currentInfo.followers,
            bio: currentInfo.bio,
            recent_content_notes: currentInfo.recent_content_notes,
            source: 'chrome_extension',
            source_context: currentInfo.source_context,
            status: 'ready',
          },
        },
        (sRes) => {
          if (!sRes?.ok) {
            $('draftBtn').disabled = false;
            $('draftBtn').textContent = 'Draft DM Now';
            showFeedback(sRes?.error || 'Could not save lead');
            return;
          }
          runDraft(sRes.data.lead.id);
        }
      );
    }
  });

  // Copy & Open Chat
  $('copyChatBtn').addEventListener('click', async () => {
    const text = $('draftText').value.trim();
    if (!text || !currentInfo) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // fallback
    }
    window.open(`https://ig.me/m/${encodeURIComponent(currentInfo.handle)}`, '_blank');
    showFeedback('Copied DM & opened IG chat! Paste and hit Send, then click Mark Sent.');
  });

  // Mark Sent
  $('markSentBtn').addEventListener('click', () => {
    const leadId = currentCheck?.lead?.id;
    if (!leadId) return;
    $('markSentBtn').disabled = true;
    chrome.runtime.sendMessage(
      { type: 'MARK_SENT', id: leadId, body: $('draftText').value.trim() },
      (res) => {
        $('markSentBtn').disabled = false;
        if (!res?.ok) return showFeedback(res?.error || 'Failed to mark sent');
        currentCheck = { exists: true, anyContacted: true, lead: res.data.lead, linked: [] };
        checkCache.set(currentInfo.handle, { ts: Date.now(), data: currentCheck });
        renderLeadState(currentInfo, currentCheck);
        showFeedback('Marked sent! Day 3 / 7 / 14 follow-ups scheduled.');
      }
    );
  });

  // Voice Note Listener (auto-grabs IG <audio> or records via mic fallback)
  let mediaRecorder = null;
  let audioChunks = [];

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        const b64 = res.includes(',') ? res.split(',')[1] : res;
        resolve(b64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function renderVoiceResult(result) {
    const wrap = $('voiceWrap');
    wrap.classList.remove('hidden');
    const escHtml = (s) =>
      String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    wrap.innerHTML = `
      <div style="font-size:11px;color:#989eb3;"><strong>Intent:</strong> ${escHtml(result.intent)}</div>
      <div style="font-size:11.5px;color:#d7d4f5;"><strong>Heard:</strong> "${escHtml(result.transcript)}"</div>
      <div style="font-size:11px;color:#86efac;"><strong>Tip:</strong> ${escHtml(result.coaching_tip)}</div>
      ${(result.replies || [])
        .map(
          (r, idx) => `
          <div class="reply-opt" data-idx="${idx}">
            <div class="reply-label">${escHtml(r.label)} (Click to Copy)</div>
            <div>${escHtml(r.text)}</div>
          </div>`
        )
        .join('')}
    `;
    wrap.querySelectorAll('.reply-opt').forEach((el) => {
      el.addEventListener('click', async () => {
        const text = result.replies[Number(el.dataset.idx)]?.text || '';
        await navigator.clipboard.writeText(text);
        showFeedback('Copied reply! Paste into Instagram DM (Cmd+V).');
      });
    });
  }

  function sendAudioToCoach(audioBase64, mimeType) {
    showFeedback('Gemini is listening to the voice note...');
    $('voiceBtn').disabled = true;
    chrome.runtime.sendMessage(
      {
        type: 'VOICE_REPLY',
        payload: {
          audioBase64,
          mimeType,
          handle: currentInfo?.handle || '',
          context: `Instagram DM thread on ${window.location.href}`,
        },
      },
      (res) => {
        $('voiceBtn').disabled = false;
        $('voiceBtn').textContent = '🎙️ Listen to Voice Note';
        if (!res?.ok) {
          showFeedback(res?.error || 'Could not analyze voice note');
          return;
        }
        renderVoiceResult(res.data.result);
        showFeedback('Done! Click any reply above to copy it.');
      }
    );
  }

  $('voiceBtn').addEventListener('click', async () => {
    // 1. Find the latest <audio> element on Instagram DM page
    const audios = Array.from(document.querySelectorAll('audio')).filter((a) => a.currentSrc || a.src);
    if (!audios.length) {
      $('recBtn').classList.remove('hidden');
      showFeedback('Press Play on the voice note once and click again — OR click "Record Audio" while playing it.');
      return;
    }

    const latest = audios[audios.length - 1];
    const src = latest.currentSrc || latest.src;
    $('voiceBtn').textContent = 'Reading audio...';
    $('voiceBtn').disabled = true;

    try {
      const resp = await fetch(src);
      const blob = await resp.blob();
      const b64 = await blobToBase64(blob);
      const mime = blob.type && blob.type.startsWith('audio/') ? blob.type : 'audio/mp4';
      sendAudioToCoach(b64, mime);
    } catch {
      $('voiceBtn').disabled = false;
      $('voiceBtn').textContent = '🎙️ Listen to Voice Note';
      $('recBtn').classList.remove('hidden');
      showFeedback('Instagram blocked direct audio fetch — click "Record Audio", hit Play on the voice note, then click Stop!');
    }
  });

  $('recBtn').addEventListener('click', async () => {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
      $('recBtn').textContent = '🔴 Record Audio';
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunks.push(e.data);
      };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        const b64 = await blobToBase64(blob);
        sendAudioToCoach(b64, (blob.type || 'audio/webm').split(';')[0]);
      };
      mediaRecorder.start();
      $('recBtn').textContent = '⏹️ Stop & Analyze';
      showFeedback('Recording... Hit Play on the voice note now, then click Stop & Analyze.');
    } catch (err) {
      showFeedback('Mic permission needed: ' + err.message);
    }
  });

  window.addEventListener('scroll', scheduleInspect, { passive: true });
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      currentHandle = null;
      scheduleInspect();
    }
  }, 800);

  scheduleInspect();
})();
