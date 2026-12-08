const DEFAULT_API = 'https://outreach-os-7a0d.onrender.com';
let conn = { apiUrl: DEFAULT_API, passcode: '', operatorName: 'Team' };

async function loadConfig() {
  const cfg = await chrome.storage.local.get(['apiUrl', 'passcode', 'operatorName']);
  conn = {
    apiUrl: (cfg.apiUrl || DEFAULT_API).replace(/\/+$/, ''),
    passcode: cfg.passcode || '',
    operatorName: cfg.operatorName || 'Team',
  };
  document.getElementById('cfgUrl').value = conn.apiUrl;
  document.getElementById('cfgPasscode').value = conn.passcode;
  document.getElementById('cfgOperator').value = conn.operatorName;
  document.getElementById('openAppLink').href = conn.apiUrl;
}

function apiHeaders(extra = {}) {
  const h = { ...extra };
  if (conn.passcode) h['x-team-passcode'] = conn.passcode;
  if (conn.operatorName) h['x-operator-name'] = conn.operatorName;
  return h;
}

function setBanner(type, text) {
  const b = document.getElementById('statusBanner');
  b.className = `banner ${type}`;
  b.textContent = text;
}

document.getElementById('toggleConnBtn').addEventListener('click', () => {
  document.getElementById('connBox').classList.toggle('hidden');
});

document.getElementById('saveConnBtn').addEventListener('click', async () => {
  const rawUrl = document.getElementById('cfgUrl').value.trim().replace(/\/+$/, '') || DEFAULT_API;
  const passcode = document.getElementById('cfgPasscode').value;
  const operatorName = document.getElementById('cfgOperator').value.trim() || 'Team';

  const btn = document.getElementById('saveConnBtn');
  btn.disabled = true;
  btn.textContent = 'Testing...';

  try {
    const health = await fetch(`${rawUrl}/api/health`).then((r) => r.json());
    if (!health.ok) throw new Error('Server health check failed');
    if (health.authRequired) {
      const verify = await fetch(`${rawUrl}/api/auth/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      if (!verify.ok) throw new Error('Incorrect Team Passcode');
    }

    await chrome.storage.local.set({ apiUrl: rawUrl, passcode, operatorName });
    conn = { apiUrl: rawUrl, passcode, operatorName };
    document.getElementById('openAppLink').href = rawUrl;
    document.getElementById('connBox').classList.add('hidden');
    setBanner('ok', `Connected to ${rawUrl} (${health.cloudMode ? 'Cloud' : 'Local'})!`);
    init();
  } catch (err) {
    setBanner('err', `Connection failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Test & Save Connection';
  }
});

// Runs inside the active Instagram tab when the user clicks the extension
function scrapeCurrentIgPage() {
  const url = window.location.href;
  const ignore = new Set([
    'p', 'reel', 'reels', 'explore', 'stories', 'tv', 'accounts', 'direct', 'about', 'legal', 'developer', ''
  ]);
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  let handle = pathParts[0] && !ignore.has(pathParts[0].toLowerCase()) ? pathParts[0].toLowerCase() : '';

  let followers = null;
  let displayName = '';
  let bio = '';

  const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
  const fMatch = metaDesc.match(/([\d.,]+)\s*([KMB]?)\s+Followers/i);
  if (fMatch) {
    let num = parseFloat(fMatch[1].replace(/,/g, ''));
    const unit = (fMatch[2] || '').toUpperCase();
    if (unit === 'K') num *= 1000;
    else if (unit === 'M') num *= 1000000;
    else if (unit === 'B') num *= 1000000000;
    if (!Number.isNaN(num)) followers = Math.round(num);
  }

  const header = document.querySelector('header');
  if (header) {
    const spans = Array.from(header.querySelectorAll('span, h1, h2'))
      .map((el) => el.textContent?.trim())
      .filter(Boolean);
    if (spans.length) {
      displayName = spans.find((s) => s.toLowerCase() !== handle && s.length > 1 && s.length < 60) || '';
    }
    const headerText = header.innerText || '';
    const lines = headerText.split('\n').map((l) => l.trim()).filter(Boolean);
    bio = lines.slice(4, 10).join(' · ').slice(0, 350);
  }

  const visibleHandles = new Set();
  document.querySelectorAll('a[href^="/"]').forEach((a) => {
    const href = a.getAttribute('href') || '';
    const m = href.match(/^\/([a-zA-Z0-9._]{2,30})\/$/);
    if (m) {
      const h = m[1].toLowerCase();
      if (!ignore.has(h) && h !== handle) visibleHandles.add(h);
    }
  });

  return {
    url,
    handle,
    displayName,
    followers,
    bio,
    visibleHandles: Array.from(visibleHandles).slice(0, 40),
  };
}

let pageData = { visibleHandles: [], url: '' };

async function init() {
  await loadConfig();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url?.includes('instagram.com')) {
      setBanner('warn', 'Open an Instagram profile or post to auto-fill, or type a handle below.');
      return;
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeCurrentIgPage,
    });
    pageData = result || { visibleHandles: [], url: tab.url };

    if (pageData.handle) {
      document.getElementById('handle').value = pageData.handle;
      document.getElementById('display_name').value = pageData.displayName || '';
      if (pageData.followers) document.getElementById('followers').value = pageData.followers;
      document.getElementById('bio').value = pageData.bio || '';

      try {
        const res = await fetch(`${conn.apiUrl}/api/leads/check/${encodeURIComponent(pageData.handle)}`, {
          headers: apiHeaders(),
        });
        if (res.status === 401) {
          document.getElementById('connBox').classList.remove('hidden');
          setBanner('err', 'Team Passcode required — enter it above and click Test & Save.');
          return;
        }
        const check = await res.json();
        if (check.exists) {
          const linkedNote = check.linked?.length
            ? ` (Linked: ${check.linked.map((l) => '@' + l.handle + ' [' + l.status + ']').join(', ')})`
            : '';
          if (check.anyContacted) {
            setBanner('err', `ALREADY CONTACTED: @${pageData.handle} is "${check.lead.status}"${linkedNote}`);
          } else {
            setBanner('warn', `Already saved in Outreach OS as "${check.lead.status}"${linkedNote}`);
          }
        } else {
          setBanner('ok', `New lead! @${pageData.handle} is not in your database yet.`);
        }
      } catch {
        document.getElementById('connBox').classList.remove('hidden');
        setBanner('err', `Cannot reach ${conn.apiUrl}. Check Server ⚙ settings above.`);
      }
    } else {
      setBanner('ok', `Found ${pageData.visibleHandles.length} visible IG accounts on this page. Click "Scan Visible Accounts" below.`);
    }
  } catch (err) {
    setBanner('err', `Error reading page: ${err.message}`);
  }
}

document.getElementById('saveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('saveBtn');
  btn.disabled = true;
  btn.textContent = 'Saving...';
  try {
    const payload = {
      handle: document.getElementById('handle').value.trim(),
      display_name: document.getElementById('display_name').value.trim(),
      followers: document.getElementById('followers').value ? Number(document.getElementById('followers').value) : null,
      account_type: document.getElementById('account_type').value,
      niche: document.getElementById('niche').value.trim(),
      link_to_handle: document.getElementById('link_to_handle').value.trim(),
      bio: document.getElementById('bio').value.trim(),
      recent_content_notes: document.getElementById('recent_content_notes').value.trim(),
      source: 'chrome_extension',
      source_context: pageData.url || 'Instagram',
      status: 'warmup',
    };

    const res = await fetch(`${conn.apiUrl}/api/leads`, {
      method: 'POST',
      headers: apiHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save');
    setBanner('ok', data.duplicate ? `Updated existing @${data.lead.handle}!` : `Saved @${data.lead.handle} to Warm-up Queue!`);
  } catch (err) {
    setBanner('err', err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save to Warm-up Queue';
  }
});

document.getElementById('scanBtn').addEventListener('click', () => {
  const box = document.getElementById('batchBox');
  const list = document.getElementById('batchList');
  if (!pageData.visibleHandles.length) {
    setBanner('warn', 'No other visible @handles found on this page.');
    return;
  }
  box.classList.remove('hidden');
  list.innerHTML = pageData.visibleHandles
    .map(
      (h) => `
      <label class="batch-item">
        <input type="checkbox" value="${h}" checked />
        <span>@${h}</span>
      </label>`
    )
    .join('');
});

document.getElementById('batchSaveBtn').addEventListener('click', async () => {
  const checked = Array.from(document.querySelectorAll('#batchList input:checked')).map((c) => c.value);
  if (!checked.length) return;
  const btn = document.getElementById('batchSaveBtn');
  btn.disabled = true;
  btn.textContent = `Saving ${checked.length}...`;

  let added = 0;
  let dupes = 0;
  for (const h of checked) {
    try {
      const res = await fetch(`${conn.apiUrl}/api/leads`, {
        method: 'POST',
        headers: apiHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          handle: h,
          account_type: document.getElementById('account_type').value,
          niche: document.getElementById('niche').value.trim(),
          source: 'suggested_account',
          source_context: `Scanned from ${pageData.handle ? '@' + pageData.handle : pageData.url}`,
          status: 'new',
        }),
      });
      const data = await res.json();
      if (data.duplicate) dupes++;
      else added++;
    } catch {
      // ignore individual failures
    }
  }
  setBanner('ok', `Batch saved ${added} new accounts (${dupes} already in DB skipped).`);
  btn.disabled = false;
  btn.textContent = 'Save Selected Accounts';
});

init();
