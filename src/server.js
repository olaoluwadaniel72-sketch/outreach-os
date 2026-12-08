require('dotenv').config();
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const multer = require('multer');

const { todayISO } = require('./db');
const store = require('./store');
const { importInstagramZip } = require('./importer');
const { draftForLead, analyzeVoiceNoteAndSuggestReplies } = require('./ai');

const app = express();
const PORT = process.env.PORT || 3000;
const TEAM_PASSCODE = (process.env.TEAM_PASSCODE || '').trim();

const uploadDir = path.join(os.tmpdir(), 'outreach-os-uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({ dest: uploadDir });

app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Public health & auth status
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    today: todayISO(),
    cloudMode: store.isCloudMode(),
    authRequired: Boolean(TEAM_PASSCODE),
  });
});

app.post('/api/auth/verify', (req, res) => {
  if (!TEAM_PASSCODE) return res.json({ ok: true });
  const provided = req.body?.passcode || req.headers['x-team-passcode'] || '';
  if (!safeEqual(provided, TEAM_PASSCODE)) {
    return res.status(401).json({ error: 'Incorrect Team Passcode.' });
  }
  res.json({ ok: true });
});

// Protect all other /api/* routes when TEAM_PASSCODE is configured
app.use('/api', (req, res, next) => {
  if (!TEAM_PASSCODE) return next();
  const provided = req.headers['x-team-passcode'] || '';
  if (!safeEqual(provided, TEAM_PASSCODE)) {
    return res.status(401).json({ error: 'Unauthorized: Team Passcode required.' });
  }
  next();
});

function getOperator(req) {
  return String(req.headers['x-operator-name'] || req.body?.owner_name || 'Danny').trim() || 'Danny';
}

// Check if a handle (or any linked account) already exists — used by Chrome Extension
app.get('/api/leads/check/:handle', async (req, res) => {
  try {
    const result = await store.checkLead(req.params.handle);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List leads with filters
app.get('/api/leads', async (req, res) => {
  try {
    const { status, search, outreach_only, limit = 100, offset = 0 } = req.query;
    const data = await store.listLeads({ status, search, outreach_only, limit, offset });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Daily Queue: Warm-up, Ready to Send, Follow-ups Due Today
app.get('/api/queue/today', async (req, res) => {
  try {
    const data = await store.getTodayQueue();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create or upsert a lead (from UI or Chrome Extension)
app.post('/api/leads', async (req, res) => {
  try {
    const result = await store.upsertLead(req.body || {}, getOperator(req));
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Parse pasted Google search results for IG profiles
app.post('/api/leads/parse-google', async (req, res) => {
  try {
    const { text = '', niche = '', account_type = 'podcast' } = req.body || {};
    const regex = /instagram\.com\/([a-zA-Z0-9._]{2,30})/gi;
    const ignore = new Set([
      'p', 'reel', 'reels', 'explore', 'stories', 'tv', 'accounts', 'direct', 'about',
    ]);

    const found = new Set();
    let match;
    while ((match = regex.exec(text)) !== null) {
      const h = match[1].toLowerCase().replace(/\.$/, '');
      if (!ignore.has(h) && !h.startsWith('_')) found.add(h);
    }

    const result = await store.bulkInsertGoogleHandles(
      Array.from(found),
      account_type,
      niche,
      getOperator(req)
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Update lead fields
app.patch('/api/leads/:id', async (req, res) => {
  try {
    const lead = await store.updateLead(req.params.id, req.body || {});
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json({ lead });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Mark DM / follow-up sent and schedule next follow-up
app.post('/api/leads/:id/mark-sent', async (req, res) => {
  try {
    const lead = await store.markLeadSent(
      req.params.id,
      req.body?.body || '',
      getOperator(req)
    );
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json({ lead });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Link two accounts (e.g., podcast page + host's personal page)
app.post('/api/leads/link', async (req, res) => {
  try {
    const { lead_id, other_handle } = req.body || {};
    const lead = await store.linkAccounts(lead_id, other_handle);
    res.json({ lead });
  } catch (err) {
    const code = err.message === 'Lead not found' ? 404 : 400;
    res.status(code).json({ error: err.message });
  }
});

// AI Draft generation for a lead
app.post('/api/leads/:id/draft', async (req, res) => {
  try {
    const lead = await store.getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const result = await draftForLead(lead);
    const updated = await store.saveLeadDrafts(req.params.id, result);
    res.json({ lead: updated, provider: result.provider });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Delete a lead
app.delete('/api/leads/:id', async (req, res) => {
  try {
    await store.deleteLead(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Analytics dashboard
app.get('/api/analytics', async (req, res) => {
  try {
    const data = await store.getAnalytics();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Import Instagram ZIP via upload
app.post('/api/import/instagram-zip', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No ZIP file uploaded.' });
  try {
    const stats = await importInstagramZip(req.file.path);
    fs.unlink(req.file.path, () => {});
    res.json({ ok: true, stats });
  } catch (err) {
    fs.unlink(req.file.path, () => {});
    res.status(400).json({ error: err.message });
  }
});

// Voice note transcription & reply coach (Gemini native audio)
app.post('/api/ai/voice-reply', async (req, res) => {
  try {
    const { audioBase64, mimeType, handle, context } = req.body || {};
    if (!audioBase64 && !context) {
      return res.status(400).json({ error: 'Audio or context is required.' });
    }
    const result = await analyzeVoiceNoteAndSuggestReplies({
      audioBase64,
      mimeType,
      handle,
      context,
    });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Settings endpoints
app.get('/api/settings', async (req, res) => {
  try {
    const settings = await store.getAllSettings();
    res.json({ settings });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/settings', async (req, res) => {
  try {
    const body = req.body || {};
    for (const [k, v] of Object.entries(body)) {
      await store.setSetting(k, v);
    }
    const settings = await store.getAllSettings();
    res.json({ settings });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Outreach OS running on port ${PORT} [${
        store.isCloudMode() ? 'CLOUD: Supabase' : 'LOCAL: SQLite'
      }]${TEAM_PASSCODE ? ' [Passcode Protected]' : ''}`
    );
  });
}

module.exports = app;
