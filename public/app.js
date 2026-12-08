const state = {
  view: 'queue',
  qtab: 'ready',
  queue: { newLeads: [], warmup: [], readyToSend: [], followupsDue: [], sentToday: 0 },
  settings: {},
  leads: [],
  passcode: localStorage.getItem('outreach_os_passcode') || '',
  operator: localStorage.getItem('outreach_os_operator') || 'Danny',
};

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(url, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (state.passcode) headers.set('x-team-passcode', state.passcode);
  if (state.operator) headers.set('x-operator-name', state.operator);
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json();
  if (res.status === 401) {
    document.getElementById('authModal')?.classList.remove('hidden');
  }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtFollowers(n) {
  if (!n) return '—';
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function touchLabel(stage) {
  return ['Not sent', 'Day 0 sent', 'Day 3 sent', 'Day 7 sent', 'Day 14 done'][stage] || `Touch ${stage}`;
}

function nextDraftForLead(lead) {
  const stage = lead.touch_stage || 0;
  if (stage === 0) return { field: 'draft_day0', label: 'Day 0 DM', text: lead.draft_day0 || '' };
  if (stage === 1) return { field: 'draft_day3', label: 'Day 3 Follow-up', text: lead.draft_day3 || '' };
  if (stage === 2) return { field: 'draft_day7', label: 'Day 7 Follow-up', text: lead.draft_day7 || '' };
  return { field: 'draft_day14', label: 'Day 14 Close-Loop', text: lead.draft_day14 || '' };
}

// Navigation
document.querySelectorAll('#mainNav .nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#mainNav .nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.view = btn.dataset.view;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.getElementById(`view-${state.view}`).classList.add('active');

    if (state.view === 'queue') loadQueue();
    if (state.view === 'leads') loadLeads();
    if (state.view === 'analytics') loadAnalytics();
    if (state.view === 'settings') loadSettings();
  });
});

document.querySelectorAll('#queueSubTabs .sub-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#queueSubTabs .sub-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.qtab = btn.dataset.qtab;
    renderQueue();
  });
});

// Load Queue
async function loadQueue() {
  const data = await api('/api/queue/today');
  state.queue = data;
  document.getElementById('cnt-ready').textContent = data.readyToSend.length;
  document.getElementById('cnt-followups').textContent = data.followupsDue.length;
  document.getElementById('cnt-warmup').textContent = data.warmup.length;
  document.getElementById('cnt-new').textContent = data.newLeads.length;

  const limit = state.settings.daily_dm_limit || 15;
  document.getElementById('dailyPill').textContent = `${data.sentToday} / ${limit} sent today`;
  renderQueue();
}

function renderLinkedBadge(lead) {
  if (!lead.linked_accounts || !lead.linked_accounts.length) return '';
  const names = lead.linked_accounts.map((a) => `@${a.handle} (${a.status})`).join(', ');
  return `<div class="linked-pill">Linked page: ${esc(names)}</div>`;
}

function renderQueue() {
  const container = document.getElementById('queueList');
  let list = [];
  if (state.qtab === 'ready') list = state.queue.readyToSend;
  else if (state.qtab === 'followups') list = state.queue.followupsDue;
  else if (state.qtab === 'warmup') list = state.queue.warmup;
  else list = state.queue.newLeads;

  if (!list.length) {
    const hints = {
      ready: 'No DMs ready right now. Draft a New lead or finish a Warm-up lead to move it here.',
      followups: 'Zero follow-ups due today. You are all caught up!',
      warmup: 'No accounts in warm-up. Save profiles with the Chrome extension or Add / Import.',
      new: 'No un-drafted new leads.',
    };
    container.innerHTML = `<div class="empty-state">${hints[state.qtab]}</div>`;
    return;
  }

  container.innerHTML = list
    .map((lead) => {
      const nextDraft = nextDraftForLead(lead);
      const igChatUrl = `https://ig.me/m/${encodeURIComponent(lead.handle)}`;
      const igProfileUrl = `https://instagram.com/${encodeURIComponent(lead.handle)}`;

      if (state.qtab === 'warmup') {
        return `
          <div class="lead-card" data-id="${lead.id}">
            <div class="lead-card-top">
              <div>
                <a class="lead-handle" href="${igProfileUrl}" target="_blank">@${esc(lead.handle)}</a>
                <div class="lead-meta">${esc(lead.display_name || '')} · ${esc(lead.account_type)} · ${fmtFollowers(lead.followers)} followers</div>
              </div>
              <span class="badge purple">${esc(lead.niche || 'General')}</span>
            </div>
            ${renderLinkedBadge(lead)}
            ${lead.bio ? `<div class="muted small">${esc(lead.bio)}</div>` : ''}
            ${lead.source_context ? `<div class="muted small">Found via: ${esc(lead.source_context)}</div>` : ''}
            <div class="warmup-checks">
              <label><input type="checkbox" class="wu-cb" data-field="warmup_followed" ${lead.warmup_followed ? 'checked' : ''}/> Followed</label>
              <label><input type="checkbox" class="wu-cb" data-field="warmup_liked" ${lead.warmup_liked ? 'checked' : ''}/> Liked 2 posts</label>
              <label><input type="checkbox" class="wu-cb" data-field="warmup_commented" ${lead.warmup_commented ? 'checked' : ''}/> Commented</label>
            </div>
            <div class="card-actions">
              <a class="btn sm" href="${igProfileUrl}" target="_blank">Open IG Profile</a>
              <button class="btn primary sm btn-ai-draft" data-id="${lead.id}">Draft DM with AI</button>
              <button class="btn green sm btn-move-ready" data-id="${lead.id}">Move to Ready</button>
              <button class="btn sm btn-open-modal" data-id="${lead.id}">Details</button>
            </div>
          </div>`;
      }

      if (state.qtab === 'new') {
        return `
          <div class="lead-card" data-id="${lead.id}">
            <div class="lead-card-top">
              <div>
                <a class="lead-handle" href="${igProfileUrl}" target="_blank">@${esc(lead.handle)}</a>
                <div class="lead-meta">${esc(lead.display_name || '')} · ${esc(lead.account_type)} · ${fmtFollowers(lead.followers)} followers</div>
              </div>
              <span class="badge">${esc(lead.source)}</span>
            </div>
            ${renderLinkedBadge(lead)}
            ${lead.bio ? `<div class="muted small">${esc(lead.bio)}</div>` : ''}
            <div class="card-actions">
              <a class="btn sm" href="${igProfileUrl}" target="_blank">View Profile</a>
              <button class="btn primary sm btn-ai-draft" data-id="${lead.id}">Draft with AI</button>
              <button class="btn sm btn-move-warmup" data-id="${lead.id}">Send to Warm-up</button>
              <button class="btn sm btn-open-modal" data-id="${lead.id}">Edit</button>
            </div>
          </div>`;
      }

      // Ready to Send OR Follow-ups Due
      return `
        <div class="lead-card" data-id="${lead.id}">
          <div class="lead-card-top">
            <div>
              <a class="lead-handle" href="${igProfileUrl}" target="_blank">@${esc(lead.handle)}</a>
              <div class="lead-meta">${esc(lead.display_name || '')} · ${fmtFollowers(lead.followers)} · ${nextDraft.label}</div>
            </div>
            ${lead.ai_fit_score ? `<span class="badge purple">Fit ${lead.ai_fit_score}/10</span>` : ''}
          </div>
          ${renderLinkedBadge(lead)}
          ${lead.ai_gap_analysis ? `<div class="gap-box">${esc(lead.ai_gap_analysis)}</div>` : ''}
          <textarea class="draft-area" rows="4" data-field="${nextDraft.field}" placeholder="Click 'Draft with AI' or write your DM here...">${esc(nextDraft.text)}</textarea>
          <div class="card-actions">
            <button class="btn primary sm btn-copy-open" data-id="${lead.id}" data-url="${igChatUrl}">Copy &amp; Open IG Chat</button>
            <button class="btn green sm btn-mark-sent" data-id="${lead.id}">Mark Sent</button>
            <button class="btn sm btn-ai-draft" data-id="${lead.id}">AI Draft</button>
            ${
              state.qtab === 'followups'
                ? `<button class="btn amber sm btn-mark-replied" data-id="${lead.id}">They Replied!</button>`
                : ''
            }
            <button class="btn sm btn-open-modal" data-id="${lead.id}">Details</button>
          </div>
        </div>`;
    })
    .join('');

  bindQueueEvents();
}

function bindQueueEvents() {
  document.querySelectorAll('.wu-cb').forEach((cb) => {
    cb.addEventListener('change', async (e) => {
      const card = e.target.closest('.lead-card');
      const id = card.dataset.id;
      await api(`/api/leads/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [e.target.dataset.field]: e.target.checked ? 1 : 0 }),
      });
      toast('Warm-up updated');
    });
  });

  document.querySelectorAll('.draft-area').forEach((ta) => {
    ta.addEventListener('blur', async (e) => {
      const id = e.target.closest('.lead-card').dataset.id;
      await api(`/api/leads/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [e.target.dataset.field]: e.target.value }),
      });
    });
  });

  document.querySelectorAll('.btn-copy-open').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      const card = e.target.closest('.lead-card');
      const text = card.querySelector('.draft-area').value.trim();
      if (!text) return toast('Write or generate a DM first');
      await navigator.clipboard.writeText(text);
      window.open(btn.dataset.url, '_blank');
      toast('Copied DM to clipboard & opened IG chat!');
    });
  });

  document.querySelectorAll('.btn-mark-sent').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.lead-card');
      const body = card.querySelector('.draft-area')?.value || '';
      await api(`/api/leads/${btn.dataset.id}/mark-sent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      toast('Marked sent & next follow-up scheduled!');
      loadQueue();
    });
  });

  document.querySelectorAll('.btn-ai-draft').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const orig = btn.textContent;
      btn.textContent = 'Drafting...';
      btn.disabled = true;
      try {
        const res = await api(`/api/leads/${btn.dataset.id}/draft`, { method: 'POST' });
        toast(`Drafted 4-touch sequence with ${res.provider}!`);
        loadQueue();
      } catch (err) {
        toast(err.message);
      } finally {
        btn.textContent = orig;
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll('.btn-move-ready').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/leads/${btn.dataset.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'ready' }),
      });
      toast('Moved to Ready to Send');
      loadQueue();
    });
  });

  document.querySelectorAll('.btn-move-warmup').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/leads/${btn.dataset.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'warmup' }),
      });
      toast('Moved to Warm-up');
      loadQueue();
    });
  });

  document.querySelectorAll('.btn-mark-replied').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/leads/${btn.dataset.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'replied', next_followup_at: null }),
      });
      toast('Marked as Replied!');
      loadQueue();
    });
  });

  document.querySelectorAll('.btn-open-modal').forEach((btn) => {
    btn.addEventListener('click', () => openLeadModal(Number(btn.dataset.id)));
  });
}

// All Leads Table
async function loadLeads() {
  const search = document.getElementById('leadSearch').value.trim();
  const status = document.getElementById('leadStatusFilter').value;
  const params = new URLSearchParams({ status, search, limit: 150 });
  const data = await api(`/api/leads?${params}`);
  state.leads = data.leads;
  document.getElementById('leadsCountText').textContent = `Showing ${data.leads.length} of ${data.total} outreach leads`;

  const tbody = document.getElementById('leadsTableBody');
  tbody.innerHTML = data.leads
    .map(
      (l) => `
      <tr>
        <td>
          <a class="lead-handle" style="font-size:13.5px" href="https://instagram.com/${esc(l.handle)}" target="_blank">@${esc(l.handle)}</a>
          <div class="muted small">${esc(l.display_name || '')}</div>
          ${l.linked_accounts?.length ? `<div class="small" style="color:var(--amber)">Linked: ${l.linked_accounts.map((a) => '@' + esc(a.handle)).join(', ')}</div>` : ''}
        </td>
        <td>${esc(l.account_type)}<div class="muted small">${esc(l.niche || '')}</div></td>
        <td>${fmtFollowers(l.followers)}</td>
        <td><span class="badge ${l.status === 'replied' || l.status === 'client' ? 'green' : l.status === 'call_booked' ? 'amber' : ''}">${esc(l.status)}</span></td>
        <td>${touchLabel(l.touch_stage || 0)}</td>
        <td>${esc(l.next_followup_at || '—')}</td>
        <td><button class="btn sm" onclick="openLeadModal(${l.id})">Open</button></td>
      </tr>`
    )
    .join('');
}

document.getElementById('leadSearch').addEventListener('input', () => {
  clearTimeout(window._searchTimer);
  window._searchTimer = setTimeout(loadLeads, 250);
});
document.getElementById('leadStatusFilter').addEventListener('change', loadLeads);

// Modal
window.openLeadModal = async function (id) {
  const lead =
    state.leads.find((l) => l.id === id) ||
    [...state.queue.newLeads, ...state.queue.warmup, ...state.queue.readyToSend, ...state.queue.followupsDue].find(
      (l) => l.id === id
    );
  if (!lead) return;

  document.getElementById('modalTitle').textContent = `@${lead.handle} (${lead.display_name || 'No name'})`;
  const modalBody = document.getElementById('modalBody');
  modalBody.innerHTML = `
    <div class="form-stack">
      <div class="form-row">
        <label>Status
          <select id="m-status">
            ${['new','warmup','ready','sent','replied','call_booked','client','not_now','declined']
              .map((s) => `<option value="${s}" ${lead.status === s ? 'selected' : ''}>${s}</option>`)
              .join('')}
          </select>
        </label>
        <label>Next Follow-up Date
          <input type="date" id="m-followup" value="${esc(lead.next_followup_at || '')}" />
        </label>
      </div>
      <div class="form-row">
        <label>Niche
          <input type="text" id="m-niche" value="${esc(lead.niche || '')}" />
        </label>
        <label>Followers
          <input type="number" id="m-followers" value="${lead.followers || ''}" />
        </label>
      </div>
      <label>Recent Content / Specific Gap
        <textarea id="m-gap" rows="2">${esc(lead.recent_content_notes || '')}</textarea>
      </label>
      <label>Day 0 DM
        <textarea id="m-d0" rows="3">${esc(lead.draft_day0 || '')}</textarea>
      </label>
      <label>Day 3 Follow-up
        <textarea id="m-d3" rows="2">${esc(lead.draft_day3 || '')}</textarea>
      </label>
      <label>Day 7 Follow-up
        <textarea id="m-d7" rows="2">${esc(lead.draft_day7 || '')}</textarea>
      </label>
      <label>Day 14 Close-Loop
        <textarea id="m-d14" rows="2">${esc(lead.draft_day14 || '')}</textarea>
      </label>
      <label>Notes / Last Reply
        <textarea id="m-notes" rows="2">${esc(lead.notes || lead.last_reply_snippet || '')}</textarea>
      </label>

      <div class="panel" style="padding:12px">
        <div class="small muted" style="margin-bottom:6px">Link Podcast Page ↔ Host Personal Page</div>
        <div class="form-inline" style="margin-top:0">
          <input type="text" id="m-link-handle" placeholder="@other_handle" style="flex:1" />
          <button class="btn sm" id="m-link-btn">Link Account</button>
        </div>
        ${lead.linked_accounts?.length ? `<div class="small" style="margin-top:8px;color:var(--amber)">Currently linked: ${lead.linked_accounts.map((a) => '@' + esc(a.handle)).join(', ')}</div>` : ''}
      </div>

      <div class="card-actions">
        <button class="btn primary" id="m-save-btn">Save Changes</button>
        <button class="btn" id="m-ai-btn">Generate AI Drafts</button>
        <button class="btn danger" id="m-del-btn">Delete Lead</button>
      </div>
    </div>`;

  document.getElementById('leadModal').classList.remove('hidden');

  document.getElementById('m-save-btn').onclick = async () => {
    await api(`/api/leads/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        status: document.getElementById('m-status').value,
        next_followup_at: document.getElementById('m-followup').value || null,
        niche: document.getElementById('m-niche').value,
        followers: document.getElementById('m-followers').value ? Number(document.getElementById('m-followers').value) : null,
        recent_content_notes: document.getElementById('m-gap').value,
        draft_day0: document.getElementById('m-d0').value,
        draft_day3: document.getElementById('m-d3').value,
        draft_day7: document.getElementById('m-d7').value,
        draft_day14: document.getElementById('m-d14').value,
        notes: document.getElementById('m-notes').value,
      }),
    });
    document.getElementById('leadModal').classList.add('hidden');
    toast('Lead saved!');
    if (state.view === 'queue') loadQueue();
    if (state.view === 'leads') loadLeads();
  };

  document.getElementById('m-ai-btn').onclick = async (e) => {
    e.target.textContent = 'Drafting...';
    try {
      const r = await api(`/api/leads/${id}/draft`, { method: 'POST' });
      document.getElementById('m-d0').value = r.lead.draft_day0;
      document.getElementById('m-d3').value = r.lead.draft_day3;
      document.getElementById('m-d7').value = r.lead.draft_day7;
      document.getElementById('m-d14').value = r.lead.draft_day14;
      toast(`Drafted with ${r.provider}!`);
    } catch (err) {
      toast(err.message);
    } finally {
      e.target.textContent = 'Generate AI Drafts';
    }
  };

  document.getElementById('m-link-btn').onclick = async () => {
    const other = document.getElementById('m-link-handle').value.trim();
    if (!other) return;
    try {
      await api('/api/leads/link', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lead_id: id, other_handle: other }),
      });
      toast(`Linked @${other}!`);
      document.getElementById('leadModal').classList.add('hidden');
      loadLeads();
      loadQueue();
    } catch (err) {
      toast(err.message);
    }
  };

  document.getElementById('m-del-btn').onclick = async () => {
    if (!confirm(`Delete @${lead.handle}?`)) return;
    await api(`/api/leads/${id}`, { method: 'DELETE' });
    document.getElementById('leadModal').classList.add('hidden');
    toast('Deleted');
    loadLeads();
    loadQueue();
  };
};

document.getElementById('closeModalBtn').onclick = () => {
  document.getElementById('leadModal').classList.add('hidden');
};

// Add Lead Form
document.getElementById('addLeadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  try {
    const res = await api('/api/leads', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    toast(res.duplicate ? `@${res.lead.handle} already existed (updated)` : `Saved @${res.lead.handle}!`);
    e.target.reset();
    loadQueue();
  } catch (err) {
    toast(err.message);
  }
});

// Paste Google Search Results
document.getElementById('googlePasteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  try {
    const res = await api('/api/leads/parse-google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const box = document.getElementById('googlePasteResult');
    box.textContent = `Found ${res.found} IG handles → Added ${res.addedCount} new leads, skipped ${res.skippedCount} already in your database.`;
    box.classList.remove('hidden');
    e.target.reset();
    loadQueue();
  } catch (err) {
    toast(err.message);
  }
});

// Upload Instagram ZIP
document.getElementById('zipImportForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const btn = e.target.querySelector('button');
  btn.textContent = 'Importing...';
  btn.disabled = true;
  try {
    const res = await api('/api/import/instagram-zip', { method: 'POST', body: fd });
    const box = document.getElementById('zipImportResult');
    box.textContent = `Imported ${res.stats.totalThreads} threads (${res.stats.outreachCount} outreach, ${res.stats.repliedCount} replies).`;
    box.classList.remove('hidden');
    toast('Instagram ZIP synced!');
  } catch (err) {
    toast(err.message);
  } finally {
    btn.textContent = 'Import ZIP';
    btn.disabled = false;
  }
});

// Analytics
async function loadAnalytics() {
  const data = await api('/api/analytics');
  const c = data.counts;
  const replyRate = c.total_sent ? ((c.total_replied / c.total_sent) * 100).toFixed(1) : '0.0';

  document.getElementById('funnelGrid').innerHTML = `
    <div class="stat-card"><div class="stat-num">${c.total_sent || 0}</div><div class="stat-label">Outreach Sent</div></div>
    <div class="stat-card highlight"><div class="stat-num">${c.total_replied || 0}</div><div class="stat-label">Replies (${replyRate}%)</div></div>
    <div class="stat-card"><div class="stat-num">${c.total_calls || 0}</div><div class="stat-label">Calls Booked</div></div>
    <div class="stat-card gold"><div class="stat-num">${c.total_clients || 0}</div><div class="stat-label">Clients Closed</div></div>
    <div class="stat-card"><div class="stat-num">${c.in_warmup || 0}</div><div class="stat-label">In Warm-up</div></div>
    <div class="stat-card"><div class="stat-num">${c.in_ready || 0}</div><div class="stat-label">Ready to Send</div></div>
  `;

  const chart = document.getElementById('monthlyChart');
  if (!data.monthly.length) {
    chart.innerHTML = '<div class="muted small">No outreach history yet.</div>';
    return;
  }
  chart.innerHTML = data.monthly
    .map((m) => {
      const pct = m.sent ? ((m.replied / m.sent) * 100).toFixed(1) : '0.0';
      const width = Math.min(Number(pct) * 3.5, 100);
      return `
        <div class="month-row">
          <strong>${esc(m.month)}</strong>
          <div class="bar-bg"><div class="bar-fill" style="width:${width}%"></div></div>
          <div class="muted small">${m.sent} sent · <strong>${m.replied} replies (${pct}%)</strong></div>
        </div>`;
    })
    .join('');
}

// Settings
function updateProviderBoxes() {
  const active = document.getElementById('aiProviderSelect').value;
  document.querySelectorAll('.provider-box').forEach((box) => {
    box.style.display = box.dataset.provider === active ? 'block' : 'none';
  });
}

async function loadSettings() {
  const data = await api('/api/settings');
  state.settings = data.settings;
  const form = document.getElementById('settingsForm');
  for (const [k, v] of Object.entries(data.settings)) {
    const input = form.elements[k];
    if (input) input.value = v;
  }
  updateProviderBoxes();
}

document.getElementById('aiProviderSelect').addEventListener('change', updateProviderBoxes);

document.getElementById('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  const data = await api('/api/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  state.settings = data.settings;
  toast('Settings saved!');
});

// Operator name sync
const opInput = document.getElementById('operatorInput');
if (opInput) {
  opInput.value = state.operator;
  opInput.addEventListener('change', () => {
    state.operator = opInput.value.trim() || 'Danny';
    localStorage.setItem('outreach_os_operator', state.operator);
    toast(`Active user set to ${state.operator}`);
  });
}

// Team Passcode login form
document.getElementById('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('authError');
  errEl.style.display = 'none';
  const pass = document.getElementById('authPasscode').value;
  const op = document.getElementById('authOperator').value.trim() || 'Danny';
  try {
    const res = await fetch('/api/auth/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode: pass }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Invalid passcode');
    state.passcode = pass;
    state.operator = op;
    localStorage.setItem('outreach_os_passcode', pass);
    localStorage.setItem('outreach_os_operator', op);
    if (opInput) opInput.value = op;
    document.getElementById('authModal').classList.add('hidden');
    await loadSettings();
    await loadQueue();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = 'block';
  }
});

// Boot
(async function init() {
  try {
    const health = await fetch('/api/health').then((r) => r.json());
    const badge = document.getElementById('modeBadge');
    if (badge) {
      badge.textContent = health.cloudMode ? 'IG DM Playbook · Cloud (Supabase)' : 'IG DM Playbook · Local (SQLite)';
    }
    if (health.authRequired) {
      const verify = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode: state.passcode }),
      });
      if (!verify.ok) {
        document.getElementById('authOperator').value = state.operator;
        document.getElementById('authModal').classList.remove('hidden');
        return;
      }
    }
    await loadSettings();
    await loadQueue();
  } catch (err) {
    toast(err.message);
  }
})();
