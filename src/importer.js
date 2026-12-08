const path = require('path');
const AdmZip = require('adm-zip');
const { getSqliteDb } = require('./db');
const { isCloudMode, getSupabase, getAllSettings } = require('./store');

// Instagram JSON exports encode UTF-8 strings as latin1 byte sequences.
function fixIgEncoding(str) {
  if (!str || typeof str !== 'string') return '';
  try {
    return Buffer.from(str, 'latin1').toString('utf8');
  } catch {
    return str;
  }
}

const OUTREACH_KEYWORDS = [
  'video editor',
  'samples of my work',
  'drive.google.com',
  'podcast',
  'join your team',
  'my name is danny',
  'edit for you',
  'editing team',
  'short-form',
  'reels',
];

function parseZipThreads(zipPath, myName) {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();

  const threadsMap = new Map();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const normPath = entry.entryName.replace(/\\/g, '/');
    const base = path.basename(normPath);
    if (base.startsWith('message_') && base.endsWith('.json')) {
      const folder = path.dirname(normPath);
      if (!threadsMap.has(folder)) threadsMap.set(folder, []);
      threadsMap.get(folder).push(entry);
    }
  }

  const parsedThreads = [];
  let skippedGroupChats = 0;
  let outreachCount = 0;
  let repliedCount = 0;

  for (const [folder, files] of threadsMap.entries()) {
    const folderName = path.basename(folder);
    const parts = folderName.split('_');
    const threadId = parts.length > 1 ? parts[parts.length - 1] : folderName;
    const slugHandle = (parts.length > 1 ? parts.slice(0, -1).join('_') : folderName)
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, '');

    let participants = [];
    let allMsgs = [];
    for (const f of files) {
      try {
        const parsed = JSON.parse(f.getData().toString('utf8'));
        if (!participants.length && Array.isArray(parsed.participants)) {
          participants = parsed.participants.map((p) => fixIgEncoding(p.name || ''));
        }
        if (Array.isArray(parsed.messages)) {
          allMsgs.push(...parsed.messages);
        }
      } catch {
        // ignore malformed chunk
      }
    }

    if (participants.length !== 2 || allMsgs.length === 0) {
      skippedGroupChats++;
      continue;
    }

    allMsgs.sort((a, b) => (a.timestamp_ms || 0) - (b.timestamp_ms || 0));

    const otherName =
      participants.find((p) => p !== myName) || participants[0] || slugHandle;
    const handle = slugHandle || `ig_${threadId}`;

    const myMsgs = allMsgs.filter((m) => fixIgEncoding(m.sender_name) === myName);
    const theirMsgs = allMsgs.filter((m) => fixIgEncoding(m.sender_name) !== myName);

    const firstMsg = allMsgs[0];
    const firstMyText = myMsgs.length
      ? fixIgEncoding(myMsgs[0].content || '').toLowerCase()
      : '';

    const isOutreach =
      myMsgs.length > 0 &&
      fixIgEncoding(firstMsg.sender_name) === myName &&
      OUTREACH_KEYWORDS.some((kw) => firstMyText.includes(kw));

    let status = 'archived_chat';
    let touchStage = 0;
    if (isOutreach) {
      outreachCount++;
      status = theirMsgs.length > 0 ? 'replied' : 'sent';
      if (theirMsgs.length > 0) repliedCount++;

      let touches = 1;
      let lastTs = myMsgs[0].timestamp_ms || 0;
      for (let i = 1; i < myMsgs.length; i++) {
        const ts = myMsgs[i].timestamp_ms || 0;
        if (ts - lastTs > 12 * 3600 * 1000) {
          touches++;
          lastTs = ts;
        }
      }
      touchStage = Math.min(touches, 4);
    }

    const firstContactedAt = myMsgs.length
      ? new Date(myMsgs[0].timestamp_ms).toISOString()
      : null;
    const lastContactedAt = myMsgs.length
      ? new Date(myMsgs[myMsgs.length - 1].timestamp_ms).toISOString()
      : null;
    const lastReplySnippet = theirMsgs.length
      ? fixIgEncoding(theirMsgs[theirMsgs.length - 1].content || '').slice(0, 240)
      : '';

    const messages = [];
    if (isOutreach) {
      for (const m of allMsgs) {
        const body = fixIgEncoding(m.content || '');
        if (!body) continue;
        const dir = fixIgEncoding(m.sender_name) === myName ? 'outbound' : 'inbound';
        const sentAt = new Date(m.timestamp_ms || Date.now()).toISOString();
        messages.push({ direction: dir, body: body.slice(0, 1500), sent_at: sentAt });
      }
    }

    parsedThreads.push({
      handle,
      threadId,
      otherName,
      accountType: firstMyText.includes('podcast') ? 'podcast' : 'personal_brand',
      status,
      isOutreach,
      touchStage,
      firstContactedAt,
      lastContactedAt,
      lastReplySnippet,
      messages,
    });
  }

  return {
    totalThreads: threadsMap.size,
    skippedGroupChats,
    outreachCount,
    repliedCount,
    parsedThreads,
  };
}

async function importInstagramZip(zipPath) {
  const settings = await getAllSettings();
  const myName = settings.ig_display_name || 'Daniel Olaoluwa | Video Editor';
  const parsed = parseZipThreads(zipPath, myName);

  const stats = {
    totalThreads: parsed.totalThreads,
    importedLeads: 0,
    updatedLeads: 0,
    outreachCount: parsed.outreachCount,
    repliedCount: parsed.repliedCount,
    skippedGroupChats: parsed.skippedGroupChats,
  };

  if (!isCloudMode()) {
    const db = getSqliteDb();
    const findLead = db.prepare('SELECT id, status FROM leads WHERE handle = ? OR ig_thread_id = ?');
    const insertLead = db.prepare(`
      INSERT INTO leads (
        handle, display_name, profile_url, account_type, source, status,
        is_outreach, touch_stage, first_contacted_at, last_contacted_at,
        last_reply_snippet, ig_thread_id, notes
      ) VALUES (?, ?, ?, ?, 'ig_import', ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateLead = db.prepare(`
      UPDATE leads SET
        display_name = CASE WHEN display_name = '' THEN ? ELSE display_name END,
        status = CASE WHEN status IN ('call_booked', 'client') THEN status ELSE ? END,
        is_outreach = ?,
        touch_stage = MAX(touch_stage, ?),
        first_contacted_at = COALESCE(first_contacted_at, ?),
        last_contacted_at = COALESCE(?, last_contacted_at),
        last_reply_snippet = CASE WHEN ? != '' THEN ? ELSE last_reply_snippet END,
        ig_thread_id = COALESCE(ig_thread_id, ?),
        updated_at = datetime('now')
      WHERE id = ?
    `);
    const clearMessages = db.prepare('DELETE FROM messages WHERE lead_id = ?');
    const insertMsg = db.prepare(
      'INSERT INTO messages (lead_id, direction, touch_number, body, sent_at) VALUES (?, ?, ?, ?, ?)'
    );

    db.exec('BEGIN');
    try {
      for (const t of parsed.parsedThreads) {
        const existing = findLead.get(t.handle, t.threadId);
        let leadId;
        if (existing) {
          leadId = existing.id;
          updateLead.run(
            t.otherName,
            t.status,
            t.isOutreach ? 1 : 0,
            t.touchStage,
            t.firstContactedAt,
            t.lastContactedAt,
            t.lastReplySnippet,
            t.lastReplySnippet,
            t.threadId,
            leadId
          );
          stats.updatedLeads++;
        } else {
          const res = insertLead.run(
            t.handle,
            t.otherName,
            `https://instagram.com/${t.handle}`,
            t.accountType,
            t.status,
            t.isOutreach ? 1 : 0,
            t.touchStage,
            t.firstContactedAt,
            t.lastContactedAt,
            t.lastReplySnippet,
            t.threadId,
            ''
          );
          leadId = res.lastInsertRowid;
          stats.importedLeads++;
        }

        if (t.isOutreach) {
          clearMessages.run(leadId);
          for (const m of t.messages) {
            insertMsg.run(leadId, m.direction, null, m.body, m.sent_at);
          }
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return stats;
  }

  // Cloud mode (Supabase)
  const sb = getSupabase();
  for (const t of parsed.parsedThreads) {
    const { data: existing } = await sb
      .from('leads')
      .select('id, display_name, status, touch_stage, first_contacted_at, last_contacted_at, last_reply_snippet, ig_thread_id')
      .eq('handle', t.handle)
      .maybeSingle();

    let leadId;
    if (existing) {
      leadId = existing.id;
      const keepStatus = ['call_booked', 'client'].includes(existing.status)
        ? existing.status
        : t.status;
      await sb
        .from('leads')
        .update({
          display_name: existing.display_name || t.otherName,
          status: keepStatus,
          is_outreach: t.isOutreach,
          touch_stage: Math.max(existing.touch_stage || 0, t.touchStage),
          first_contacted_at: existing.first_contacted_at || t.firstContactedAt,
          last_contacted_at: t.lastContactedAt || existing.last_contacted_at,
          last_reply_snippet: t.lastReplySnippet || existing.last_reply_snippet,
          ig_thread_id: existing.ig_thread_id || t.threadId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', leadId);
      stats.updatedLeads++;
    } else {
      const { data: inserted, error: insErr } = await sb
        .from('leads')
        .insert({
          handle: t.handle,
          display_name: t.otherName,
          profile_url: `https://instagram.com/${t.handle}`,
          account_type: t.accountType,
          source: 'ig_import',
          status: t.status,
          is_outreach: t.isOutreach,
          touch_stage: t.touchStage,
          first_contacted_at: t.firstContactedAt,
          last_contacted_at: t.lastContactedAt,
          last_reply_snippet: t.lastReplySnippet,
          ig_thread_id: t.threadId,
        })
        .select('id')
        .single();
      if (insErr) throw new Error(insErr.message);
      leadId = inserted.id;
      stats.importedLeads++;
    }

    if (t.isOutreach && t.messages.length) {
      await sb.from('messages').delete().eq('lead_id', leadId);
      await sb.from('messages').insert(
        t.messages.map((m) => ({
          lead_id: leadId,
          direction: m.direction,
          touch_number: null,
          body: m.body,
          sent_at: m.sent_at,
        }))
      );
    }
  }

  return stats;
}

module.exports = { importInstagramZip };
