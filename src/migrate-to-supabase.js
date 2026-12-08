require('dotenv').config();
const { getSqliteDb } = require('./db');
const { isCloudMode, getSupabase } = require('./store');

async function migrate() {
  if (!isCloudMode()) {
    console.error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.\n' +
        'Copy .env.example to .env, add your Supabase credentials, and run:\n' +
        '  npm run migrate-to-supabase'
    );
    process.exit(1);
  }

  const db = getSqliteDb();
  const sb = getSupabase();

  // 1. Migrate settings
  const settings = db.prepare('SELECT key, value FROM settings').all();
  if (settings.length) {
    const { error } = await sb.from('settings').upsert(settings, { onConflict: 'key' });
    if (error) throw new Error('Settings migration failed: ' + error.message);
  }
  console.log(`Migrated ${settings.length} settings.`);

  // 2. Migrate leads in batches of 200
  const leads = db.prepare('SELECT * FROM leads ORDER BY id ASC').all();
  console.log(`Found ${leads.length} local leads to migrate...`);

  const idMap = new Map();
  const BATCH = 200;
  for (let i = 0; i < leads.length; i += BATCH) {
    const slice = leads.slice(i, i + BATCH).map((l) => ({
      handle: l.handle,
      display_name: l.display_name || '',
      profile_url: l.profile_url || '',
      account_type: l.account_type || 'podcast',
      niche: l.niche || '',
      followers: l.followers ?? null,
      posting_frequency: l.posting_frequency || '',
      bio: l.bio || '',
      recent_content_notes: l.recent_content_notes || '',
      source: l.source || 'manual',
      source_context: l.source_context || '',
      person_group_id: l.person_group_id || null,
      status: l.status || 'new',
      is_outreach: Boolean(l.is_outreach),
      warmup_followed: Boolean(l.warmup_followed),
      warmup_liked: Boolean(l.warmup_liked),
      warmup_commented: Boolean(l.warmup_commented),
      touch_stage: l.touch_stage || 0,
      first_contacted_at: l.first_contacted_at || null,
      last_contacted_at: l.last_contacted_at || null,
      next_followup_at: l.next_followup_at || null,
      draft_day0: l.draft_day0 || '',
      draft_day3: l.draft_day3 || '',
      draft_day7: l.draft_day7 || '',
      draft_day14: l.draft_day14 || '',
      ai_gap_analysis: l.ai_gap_analysis || '',
      ai_fit_score: l.ai_fit_score ?? null,
      notes: l.notes || '',
      last_reply_snippet: l.last_reply_snippet || '',
      ig_thread_id: l.ig_thread_id || null,
      owner_name: l.owner_name || 'Danny',
      created_at: l.created_at ? new Date(l.created_at).toISOString() : new Date().toISOString(),
      updated_at: l.updated_at ? new Date(l.updated_at).toISOString() : new Date().toISOString(),
    }));

    const { data, error } = await sb
      .from('leads')
      .upsert(slice, { onConflict: 'handle' })
      .select('id, handle');
    if (error) throw new Error('Leads batch failed: ' + error.message);

    const handleToNewId = new Map(data.map((r) => [r.handle, r.id]));
    for (const orig of leads.slice(i, i + BATCH)) {
      const newId = handleToNewId.get(orig.handle);
      if (newId) idMap.set(orig.id, newId);
    }
    console.log(`  Uploaded leads ${Math.min(i + BATCH, leads.length)} / ${leads.length}`);
  }

  // 3. Migrate messages (replace messages for migrated leads to stay idempotent)
  const allMessages = db.prepare('SELECT * FROM messages ORDER BY id ASC').all();
  console.log(`Found ${allMessages.length} local messages to migrate...`);

  const newLeadIds = Array.from(new Set(Array.from(idMap.values())));
  for (let i = 0; i < newLeadIds.length; i += 200) {
    const chunkIds = newLeadIds.slice(i, i + 200);
    const { error } = await sb.from('messages').delete().in('lead_id', chunkIds);
    if (error) throw new Error('Clearing messages failed: ' + error.message);
  }

  const mappedMsgs = [];
  for (const m of allMessages) {
    const newLeadId = idMap.get(m.lead_id);
    if (!newLeadId) continue;
    mappedMsgs.push({
      lead_id: newLeadId,
      direction: m.direction,
      touch_number: m.touch_number ?? null,
      body: m.body || '',
      sent_at: m.sent_at || new Date().toISOString(),
    });
  }

  for (let i = 0; i < mappedMsgs.length; i += 400) {
    const slice = mappedMsgs.slice(i, i + 400);
    const { error } = await sb.from('messages').insert(slice);
    if (error) throw new Error('Messages batch failed: ' + error.message);
    console.log(`  Uploaded messages ${Math.min(i + 400, mappedMsgs.length)} / ${mappedMsgs.length}`);
  }

  console.log('Migration to Supabase COMPLETE!');
}

migrate().catch((err) => {
  console.error('Migration error:', err.message || err);
  process.exit(1);
});
