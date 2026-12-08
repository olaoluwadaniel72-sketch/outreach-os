const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const {
  DEFAULT_SETTINGS,
  getSqliteDb,
  normalizeHandle,
  addDaysISO,
  todayISO,
} = require('./db');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim();
const SUPABASE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const CLOUD_MODE = Boolean(SUPABASE_URL && SUPABASE_KEY);

let supabaseClient = null;
function getSupabase() {
  if (!supabaseClient) {
    supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabaseClient;
}

function isCloudMode() {
  return CLOUD_MODE;
}

function normalizeLeadRow(row) {
  if (!row) return null;
  return {
    ...row,
    is_outreach: row.is_outreach ? 1 : 0,
    warmup_followed: row.warmup_followed ? 1 : 0,
    warmup_liked: row.warmup_liked ? 1 : 0,
    warmup_commented: row.warmup_commented ? 1 : 0,
  };
}

// ---------- SETTINGS ----------
async function getAllSettings() {
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    const rows = db.prepare('SELECT key, value FROM settings').all();
    const obj = { ...DEFAULT_SETTINGS };
    for (const r of rows) obj[r.key] = r.value;
    return obj;
  }

  const sb = getSupabase();
  const { data, error } = await sb.from('settings').select('key, value');
  if (error) throw new Error(error.message);
  const obj = { ...DEFAULT_SETTINGS };
  for (const r of data || []) obj[r.key] = r.value;
  return obj;
}

async function setSetting(key, value) {
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, String(value ?? ''));
    return;
  }

  const sb = getSupabase();
  const { error } = await sb
    .from('settings')
    .upsert({ key, value: String(value ?? '') }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
}

// ---------- LINKED ACCOUNTS ----------
async function attachLinkedAccounts(leads) {
  if (!leads || !leads.length) return [];
  const norm = leads.map(normalizeLeadRow);
  const groupIds = Array.from(
    new Set(norm.map((l) => l.person_group_id).filter(Boolean))
  );
  if (!groupIds.length) {
    return norm.map((l) => ({ ...l, linked_accounts: [] }));
  }

  let groupRows = [];
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    const placeholders = groupIds.map(() => '?').join(',');
    groupRows = db
      .prepare(
        `SELECT id, handle, display_name, account_type, status, last_contacted_at, person_group_id
         FROM leads WHERE person_group_id IN (${placeholders})`
      )
      .all(...groupIds);
  } else {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('leads')
      .select('id, handle, display_name, account_type, status, last_contacted_at, person_group_id')
      .in('person_group_id', groupIds);
    if (error) throw new Error(error.message);
    groupRows = data || [];
  }

  const byGroup = new Map();
  for (const g of groupRows) {
    if (!byGroup.has(g.person_group_id)) byGroup.set(g.person_group_id, []);
    byGroup.get(g.person_group_id).push(g);
  }

  return norm.map((l) => ({
    ...l,
    linked_accounts: l.person_group_id
      ? (byGroup.get(l.person_group_id) || []).filter((x) => x.id !== l.id)
      : [],
  }));
}

async function getLeadById(id) {
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    return normalizeLeadRow(db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(id)));
  }
  const sb = getSupabase();
  const { data, error } = await sb.from('leads').select('*').eq('id', Number(id)).maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeLeadRow(data);
}

async function getLeadByHandle(handle) {
  const h = normalizeHandle(handle);
  if (!h) return null;
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    return normalizeLeadRow(db.prepare('SELECT * FROM leads WHERE handle = ?').get(h));
  }
  const sb = getSupabase();
  const { data, error } = await sb.from('leads').select('*').eq('handle', h).maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeLeadRow(data);
}

async function checkLead(rawHandle) {
  const lead = await getLeadByHandle(rawHandle);
  if (!lead) return { exists: false };
  const [enriched] = await attachLinkedAccounts([lead]);
  const linked = enriched.linked_accounts || [];
  const contactedStatuses = new Set(['sent', 'replied', 'call_booked', 'client']);
  const anyContacted =
    contactedStatuses.has(lead.status) || linked.some((l) => contactedStatuses.has(l.status));
  return { exists: true, anyContacted, lead: enriched, linked };
}

// ---------- LIST LEADS ----------
async function listLeads({ status, search, outreach_only, limit = 100, offset = 0 }) {
  const lim = Number(limit) || 100;
  const off = Number(offset) || 0;

  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    const where = [];
    const params = [];
    if (outreach_only !== 'false') where.push("status != 'archived_chat'");
    if (status && status !== 'all') {
      where.push('status = ?');
      params.push(status);
    }
    if (search) {
      where.push('(handle LIKE ? OR display_name LIKE ? OR niche LIKE ? OR bio LIKE ? OR notes LIKE ?)');
      const q = `%${search}%`;
      params.push(q, q, q, q, q);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) as c FROM leads ${whereSql}`).get(...params).c;
    const rows = db
      .prepare(`SELECT * FROM leads ${whereSql} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, lim, off);
    return { total, leads: await attachLinkedAccounts(rows) };
  }

  const sb = getSupabase();
  let q = sb.from('leads').select('*', { count: 'exact' });
  if (outreach_only !== 'false') q = q.neq('status', 'archived_chat');
  if (status && status !== 'all') q = q.eq('status', status);
  if (search) {
    const s = String(search).replace(/[%_,]/g, ' ').trim();
    if (s) {
      q = q.or(
        `handle.ilike.%${s}%,display_name.ilike.%${s}%,niche.ilike.%${s}%,bio.ilike.%${s}%,notes.ilike.%${s}%`
      );
    }
  }
  const { data, count, error } = await q
    .order('updated_at', { ascending: false })
    .order('id', { ascending: false })
    .range(off, off + lim - 1);
  if (error) throw new Error(error.message);

  return { total: count || 0, leads: await attachLinkedAccounts(data || []) };
}

// ---------- TODAY QUEUE ----------
async function getTodayQueue() {
  const today = todayISO();

  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    const newLeads = db
      .prepare("SELECT * FROM leads WHERE status = 'new' ORDER BY ai_fit_score DESC NULLS LAST, created_at DESC LIMIT 50")
      .all();
    const warmup = db
      .prepare("SELECT * FROM leads WHERE status = 'warmup' ORDER BY created_at ASC LIMIT 50")
      .all();
    const readyToSend = db
      .prepare("SELECT * FROM leads WHERE status = 'ready' ORDER BY ai_fit_score DESC NULLS LAST, updated_at ASC LIMIT 50")
      .all();
    const followupsDue = db
      .prepare(
        `SELECT * FROM leads
         WHERE status IN ('sent', 'not_now')
           AND touch_stage < 4
           AND next_followup_at IS NOT NULL
           AND next_followup_at <= ?
         ORDER BY next_followup_at ASC LIMIT 50`
      )
      .all(today);
    const sentToday = db
      .prepare("SELECT COUNT(*) as c FROM messages WHERE direction = 'outbound' AND substr(sent_at, 1, 10) = ?")
      .get(today).c;

    return {
      today,
      sentToday,
      newLeads: await attachLinkedAccounts(newLeads),
      warmup: await attachLinkedAccounts(warmup),
      readyToSend: await attachLinkedAccounts(readyToSend),
      followupsDue: await attachLinkedAccounts(followupsDue),
    };
  }

  const sb = getSupabase();
  const [rNew, rWarmup, rReady, rFollow, rSentToday] = await Promise.all([
    sb
      .from('leads')
      .select('*')
      .eq('status', 'new')
      .order('ai_fit_score', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(50),
    sb
      .from('leads')
      .select('*')
      .eq('status', 'warmup')
      .order('created_at', { ascending: true })
      .limit(50),
    sb
      .from('leads')
      .select('*')
      .eq('status', 'ready')
      .order('ai_fit_score', { ascending: false, nullsFirst: false })
      .order('updated_at', { ascending: true })
      .limit(50),
    sb
      .from('leads')
      .select('*')
      .in('status', ['sent', 'not_now'])
      .lt('touch_stage', 4)
      .not('next_followup_at', 'is', null)
      .lte('next_followup_at', today)
      .order('next_followup_at', { ascending: true })
      .limit(50),
    sb
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('direction', 'outbound')
      .gte('sent_at', `${today}T00:00:00.000Z`)
      .lte('sent_at', `${today}T23:59:59.999Z`),
  ]);

  for (const r of [rNew, rWarmup, rReady, rFollow, rSentToday]) {
    if (r.error) throw new Error(r.error.message);
  }

  return {
    today,
    sentToday: rSentToday.count || 0,
    newLeads: await attachLinkedAccounts(rNew.data || []),
    warmup: await attachLinkedAccounts(rWarmup.data || []),
    readyToSend: await attachLinkedAccounts(rReady.data || []),
    followupsDue: await attachLinkedAccounts(rFollow.data || []),
  };
}

// ---------- UPSERT LEAD ----------
async function upsertLead(body, operatorName = 'Danny') {
  const handle = normalizeHandle(body.handle);
  if (!handle) throw new Error('Valid Instagram handle is required.');

  const existing = await getLeadByHandle(handle);
  const followersVal =
    body.followers != null && body.followers !== '' ? Number(body.followers) : null;

  if (existing) {
    const patch = { updated_at: new Date().toISOString() };
    const textFields = [
      'display_name',
      'account_type',
      'niche',
      'posting_frequency',
      'bio',
      'recent_content_notes',
      'source_context',
      'notes',
    ];
    for (const f of textFields) {
      if (body[f] && String(body[f]).trim() !== '') patch[f] = String(body[f]).trim();
    }
    if (followersVal != null && !Number.isNaN(followersVal)) patch.followers = followersVal;

    const updated = await updateLead(existing.id, patch);
    return { duplicate: true, lead: updated };
  }

  let personGroupId = null;
  if (body.link_to_handle) {
    const other = await getLeadByHandle(body.link_to_handle);
    if (other) {
      personGroupId = other.person_group_id || crypto.randomUUID();
      if (!other.person_group_id) {
        await updateLead(other.id, { person_group_id: personGroupId });
      }
    }
  }

  const record = {
    handle,
    display_name: body.display_name || '',
    profile_url: body.profile_url || `https://instagram.com/${handle}`,
    account_type: body.account_type || 'podcast',
    niche: body.niche || '',
    followers: Number.isNaN(followersVal) ? null : followersVal,
    posting_frequency: body.posting_frequency || '',
    bio: body.bio || '',
    recent_content_notes: body.recent_content_notes || '',
    source: body.source || 'manual',
    source_context: body.source_context || '',
    person_group_id: personGroupId,
    status: body.status || 'warmup',
    is_outreach: true,
    owner_name: body.owner_name || operatorName || 'Danny',
  };

  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    const res = db
      .prepare(`
        INSERT INTO leads (
          handle, display_name, profile_url, account_type, niche, followers,
          posting_frequency, bio, recent_content_notes, source, source_context,
          person_group_id, status, owner_name, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.handle,
        record.display_name,
        record.profile_url,
        record.account_type,
        record.niche,
        record.followers,
        record.posting_frequency,
        record.bio,
        record.recent_content_notes,
        record.source,
        record.source_context,
        record.person_group_id,
        record.status,
        record.owner_name,
        body.notes || ''
      );
    const created = await getLeadById(res.lastInsertRowid);
    const [enriched] = await attachLinkedAccounts([created]);
    return { duplicate: false, lead: enriched };
  }

  const sb = getSupabase();
  const { data, error } = await sb
    .from('leads')
    .insert({ ...record, notes: body.notes || '' })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  const [enriched] = await attachLinkedAccounts([data]);
  return { duplicate: false, lead: enriched };
}

// ---------- GOOGLE PASTE BULK ----------
async function bulkInsertGoogleHandles(handles, accountType, niche, operatorName = 'Danny') {
  const added = [];
  const skipped = [];

  for (const handle of handles) {
    const exists = await getLeadByHandle(handle);
    if (exists) {
      skipped.push({ handle, status: exists.status });
      continue;
    }
    const res = await upsertLead(
      {
        handle,
        profile_url: `https://instagram.com/${handle}`,
        account_type: accountType || 'podcast',
        niche: niche || '',
        source: 'google_paste',
        status: 'new',
        owner_name: operatorName,
      },
      operatorName
    );
    added.push({ id: res.lead.id, handle });
  }
  return { found: handles.length, addedCount: added.length, skippedCount: skipped.length, added, skipped };
}

// ---------- UPDATE LEAD ----------
const ALLOWED_PATCH_FIELDS = new Set([
  'display_name',
  'account_type',
  'niche',
  'followers',
  'posting_frequency',
  'bio',
  'recent_content_notes',
  'source_context',
  'status',
  'warmup_followed',
  'warmup_liked',
  'warmup_commented',
  'touch_stage',
  'next_followup_at',
  'draft_day0',
  'draft_day3',
  'draft_day7',
  'draft_day14',
  'ai_gap_analysis',
  'ai_fit_score',
  'notes',
  'last_reply_snippet',
  'person_group_id',
  'owner_name',
]);

async function updateLead(id, rawPatch) {
  const lead = await getLeadById(id);
  if (!lead) return null;

  const patch = {};
  for (const [k, v] of Object.entries(rawPatch || {})) {
    if (!ALLOWED_PATCH_FIELDS.has(k)) continue;
    patch[k] = v;
  }
  if (Object.keys(patch).length === 0) {
    const [enriched] = await attachLinkedAccounts([lead]);
    return enriched;
  }

  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    const sets = [];
    const vals = [];
    for (const [k, v] of Object.entries(patch)) {
      sets.push(`${k} = ?`);
      if (['warmup_followed', 'warmup_liked', 'warmup_commented'].includes(k)) {
        vals.push(v ? 1 : 0);
      } else {
        vals.push(v);
      }
    }
    sets.push("updated_at = datetime('now')");
    vals.push(Number(id));
    db.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    const updated = await getLeadById(id);
    const [enriched] = await attachLinkedAccounts([updated]);
    return enriched;
  }

  const sbPatch = { ...patch, updated_at: new Date().toISOString() };
  for (const boolKey of ['warmup_followed', 'warmup_liked', 'warmup_commented']) {
    if (boolKey in sbPatch) sbPatch[boolKey] = Boolean(sbPatch[boolKey]);
  }
  const sb = getSupabase();
  const { data, error } = await sb
    .from('leads')
    .update(sbPatch)
    .eq('id', Number(id))
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  const [enriched] = await attachLinkedAccounts([data]);
  return enriched;
}

// ---------- MARK SENT ----------
async function markLeadSent(id, bodyText, operatorName) {
  const lead = await getLeadById(id);
  if (!lead) return null;

  const nowIso = new Date().toISOString();
  const nextTouch = Math.min((lead.touch_stage || 0) + 1, 4);
  const messageBody =
    bodyText ||
    (nextTouch === 1
      ? lead.draft_day0
      : nextTouch === 2
      ? lead.draft_day3
      : nextTouch === 3
      ? lead.draft_day7
      : lead.draft_day14) ||
    '';

  let nextFollowup = null;
  if (nextTouch === 1) nextFollowup = addDaysISO(null, 3);
  else if (nextTouch === 2) nextFollowup = addDaysISO(null, 4);
  else if (nextTouch === 3) nextFollowup = addDaysISO(null, 7);

  const touchDays = [0, 0, 3, 7, 14][nextTouch] ?? 0;

  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    db.prepare(`
      UPDATE leads SET
        status = 'sent',
        is_outreach = 1,
        touch_stage = ?,
        first_contacted_at = COALESCE(first_contacted_at, ?),
        last_contacted_at = ?,
        next_followup_at = ?,
        owner_name = COALESCE(NULLIF(?, ''), owner_name),
        updated_at = datetime('now')
      WHERE id = ?
    `).run(nextTouch, nowIso, nowIso, nextFollowup, operatorName || '', Number(id));

    db.prepare(
      "INSERT INTO messages (lead_id, direction, touch_number, body, sent_at) VALUES (?, 'outbound', ?, ?, ?)"
    ).run(Number(id), touchDays, messageBody, nowIso);
    return getLeadById(id);
  }

  const sb = getSupabase();
  const upd = {
    status: 'sent',
    is_outreach: true,
    touch_stage: nextTouch,
    first_contacted_at: lead.first_contacted_at || nowIso,
    last_contacted_at: nowIso,
    next_followup_at: nextFollowup,
    updated_at: nowIso,
  };
  if (operatorName) upd.owner_name = operatorName;

  const { data, error } = await sb
    .from('leads')
    .update(upd)
    .eq('id', Number(id))
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  const { error: msgErr } = await sb.from('messages').insert({
    lead_id: Number(id),
    direction: 'outbound',
    touch_number: touchDays,
    body: messageBody,
    sent_at: nowIso,
  });
  if (msgErr) throw new Error(msgErr.message);

  return normalizeLeadRow(data);
}

// ---------- LINK ACCOUNTS ----------
async function linkAccounts(leadId, otherHandle) {
  const lead = await getLeadById(leadId);
  if (!lead) throw new Error('Lead not found');

  const normOther = normalizeHandle(otherHandle);
  if (!normOther) throw new Error('Enter a valid IG handle to link.');

  let other = await getLeadByHandle(normOther);
  if (!other) {
    const created = await upsertLead({
      handle: normOther,
      profile_url: `https://instagram.com/${normOther}`,
      account_type: lead.account_type === 'podcast' ? 'personal_brand' : 'podcast',
      niche: lead.niche || '',
      source: 'linked_account',
      status: 'new',
    });
    other = created.lead;
  }

  const groupId = lead.person_group_id || other.person_group_id || crypto.randomUUID();
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    db.prepare('UPDATE leads SET person_group_id = ? WHERE id IN (?, ?)').run(
      groupId,
      lead.id,
      other.id
    );
  } else {
    const sb = getSupabase();
    const { error } = await sb
      .from('leads')
      .update({ person_group_id: groupId, updated_at: new Date().toISOString() })
      .in('id', [lead.id, other.id]);
    if (error) throw new Error(error.message);
  }

  const updated = await getLeadById(lead.id);
  const [enriched] = await attachLinkedAccounts([updated]);
  return enriched;
}

// ---------- SAVE AI DRAFTS ----------
async function saveLeadDrafts(id, result) {
  const lead = await getLeadById(id);
  if (!lead) return null;
  const nextStatus = lead.status === 'new' ? 'ready' : lead.status;
  return updateLead(id, {
    ai_fit_score: result.fit_score,
    ai_gap_analysis: result.gap_analysis,
    draft_day0: result.draft_day0,
    draft_day3: result.draft_day3,
    draft_day7: result.draft_day7,
    draft_day14: result.draft_day14,
    status: nextStatus,
  });
}

// ---------- DELETE LEAD ----------
async function deleteLead(id) {
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    db.prepare('DELETE FROM leads WHERE id = ?').run(Number(id));
    return;
  }
  const sb = getSupabase();
  const { error } = await sb.from('leads').delete().eq('id', Number(id));
  if (error) throw new Error(error.message);
}

// ---------- ANALYTICS ----------
async function getAnalytics() {
  if (!CLOUD_MODE) {
    const db = getSqliteDb();
    const counts = db
      .prepare(`
        SELECT
          COUNT(*) as total_all,
          SUM(CASE WHEN is_outreach = 1 THEN 1 ELSE 0 END) as total_outreach,
          SUM(CASE WHEN status IN ('sent', 'replied', 'call_booked', 'client') AND is_outreach = 1 THEN 1 ELSE 0 END) as total_sent,
          SUM(CASE WHEN status IN ('replied', 'call_booked', 'client') AND is_outreach = 1 THEN 1 ELSE 0 END) as total_replied,
          SUM(CASE WHEN status IN ('call_booked', 'client') THEN 1 ELSE 0 END) as total_calls,
          SUM(CASE WHEN status = 'client' THEN 1 ELSE 0 END) as total_clients,
          SUM(CASE WHEN status = 'warmup' THEN 1 ELSE 0 END) as in_warmup,
          SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) as in_ready
        FROM leads
      `)
      .get();

    const monthly = db
      .prepare(`
        SELECT
          substr(first_contacted_at, 1, 7) as month,
          COUNT(*) as sent,
          SUM(CASE WHEN status IN ('replied', 'call_booked', 'client') THEN 1 ELSE 0 END) as replied
        FROM leads
        WHERE is_outreach = 1 AND first_contacted_at IS NOT NULL
        GROUP BY month
        ORDER BY month DESC
        LIMIT 12
      `)
      .all()
      .reverse();

    return { counts, monthly };
  }

  const sb = getSupabase();
  const [cAll, cOutreach, cSent, cReplied, cCalls, cClients, cWarmup, cReady] = await Promise.all([
    sb.from('leads').select('id', { count: 'exact', head: true }),
    sb.from('leads').select('id', { count: 'exact', head: true }).eq('is_outreach', true),
    sb.from('leads').select('id', { count: 'exact', head: true }).eq('is_outreach', true).in('status', ['sent', 'replied', 'call_booked', 'client']),
    sb.from('leads').select('id', { count: 'exact', head: true }).eq('is_outreach', true).in('status', ['replied', 'call_booked', 'client']),
    sb.from('leads').select('id', { count: 'exact', head: true }).in('status', ['call_booked', 'client']),
    sb.from('leads').select('id', { count: 'exact', head: true }).eq('status', 'client'),
    sb.from('leads').select('id', { count: 'exact', head: true }).eq('status', 'warmup'),
    sb.from('leads').select('id', { count: 'exact', head: true }).eq('status', 'ready'),
  ]);

  // Paginate outreach rows to compute exact monthly chart without hitting PostgREST 1000-row limit
  const monthlyMap = new Map();
  let page = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await sb
      .from('leads')
      .select('first_contacted_at, status')
      .eq('is_outreach', true)
      .not('first_contacted_at', 'is', null)
      .range(page * pageSize, (page + 1) * pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;

    for (const r of data) {
      const ym = String(r.first_contacted_at).slice(0, 7);
      if (!monthlyMap.has(ym)) monthlyMap.set(ym, { month: ym, sent: 0, replied: 0 });
      const entry = monthlyMap.get(ym);
      entry.sent += 1;
      if (['replied', 'call_booked', 'client'].includes(r.status)) entry.replied += 1;
    }
    if (data.length < pageSize) break;
    page += 1;
  }

  const monthly = Array.from(monthlyMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-12);

  return {
    counts: {
      total_all: cAll.count || 0,
      total_outreach: cOutreach.count || 0,
      total_sent: cSent.count || 0,
      total_replied: cReplied.count || 0,
      total_calls: cCalls.count || 0,
      total_clients: cClients.count || 0,
      in_warmup: cWarmup.count || 0,
      in_ready: cReady.count || 0,
    },
    monthly,
  };
}

module.exports = {
  isCloudMode,
  getSupabase,
  getAllSettings,
  setSetting,
  getLeadById,
  getLeadByHandle,
  checkLead,
  listLeads,
  getTodayQueue,
  upsertLead,
  bulkInsertGoogleHandles,
  updateLead,
  markLeadSent,
  linkAccounts,
  saveLeadDrafts,
  deleteLead,
  getAnalytics,
};
