const { getAllSettings } = require('./store');

function buildPrompt(lead, settings) {
  const firstName =
    (lead.display_name || lead.handle || '')
      .split(/[|·—\-(\s]/)[0]
      .trim() || lead.handle;

  return `You are an elite Instagram DM copywriter for a short-form video editor named ${settings.sender_name || 'Danny'}.

SENDER'S CORE OFFER:
${settings.core_offer}

LEAD PROFILE:
- Instagram Handle: @${lead.handle}
- Name: ${lead.display_name || firstName}
- Account Type: ${lead.account_type || 'podcast'}
- Niche: ${lead.niche || 'Podcast / Educational / Personal Brand'}
- Followers: ${lead.followers ? lead.followers.toLocaleString() : 'Unknown'}
- Posting Frequency: ${lead.posting_frequency || 'Unknown'}
- Bio: ${lead.bio || '(not provided)'}
- Recent Content / Notes / Gap Observed: ${lead.recent_content_notes || lead.notes || '(not provided)'}
- How Found: ${lead.source_context || lead.source || 'Instagram'}

TASK:
Return ONLY valid JSON (no markdown fences, no commentary) with this exact shape:
{
  "fit_score": 8,
  "gap_analysis": "1-2 sentences on their specific content/editing opportunity and whether they fit the 5k-300k active podcaster/personal-brand criteria.",
  "draft_day0": "...",
  "draft_day3": "...",
  "draft_day7": "...",
  "draft_day14": "..."
}

STRICT RULES FOR THE DMs (Instagram DM Playbook):
1. draft_day0 MUST be under 75 words, casual human IG DM tone (NOT a cover letter, NOT AI-sounding).
2. Follow the 5-part framework seamlessly without labels:
   - Personal opener referencing their actual content/bio/niche (use first name "${firstName}" if natural; never invent fake video titles if none were provided — reference their bio/angle honestly instead).
   - Specific gap you noticed (e.g., slow first 3s hook, missing visual pacing, podcast clips not cut for Reels retention). State it directly as an observation.
   - Quick value/fix in one sentence they can picture.
   - 1-line proof ("I edit short-form for podcasters and creators").
   - Soft, low-friction CTA (e.g., "Mind if I recut one of your recent clips with a sharper hook and send it over? No strings." or "Want me to send 2 quick hook ideas for your next clip?").
3. NEVER include any URL or portfolio link in draft_day0 (links trigger IG Hidden Requests).
4. BANNED PHRASES — NEVER use ANY of these anywhere in any draft or gap analysis:
   - "I think" / "I believe" / "I feel like" (state observations directly, never hedge!)
   - "B2B podcaster" or "B2B podcast" (just say "podcast" or "podcasters")
   - "Hope you're doing well", "How are you today?", "My name is...", "I'd love to...", "Cheers!", "Let me know if you need anything"
   - Avoid excessive em-dashes (—). Use normal periods and commas like a real person typing on Instagram.
5. draft_day3 (< 45 words): Gentle bump + ONE new concrete editing idea. NEVER say "just following up" or "I think".
6. draft_day7 (< 45 words): Fresh angle (e.g., offering a quick 15-second before/after hook test on one of their recent clips).
7. draft_day14 (< 30 words): Friendly close-the-loop ("Last note from me. If short-form editing ever becomes a priority for the show, I'm right here.").`;
}

async function callClaude(prompt, apiKey, model) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: model || 'claude-sonnet-4-20250514',
      max_tokens: 900,
      temperature: 0.7,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error?.message || `Claude API error (${res.status})`);
  }
  return data.content?.[0]?.text || '';
}

async function callGemini(prompt, apiKey, model) {
  const primary = model || 'gemini-3.6-flash';
  const fallbacks = [primary, 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(
    (v, i, a) => a.indexOf(v) === i
  );

  let lastErr = null;
  for (const m of fallbacks) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      m
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
        },
      }),
    });
    const data = await res.json();
    if (res.ok) {
      return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }
    lastErr = new Error(data.error?.message || `Gemini API error (${res.status})`);
    // Retry with fallback model on temporary 503 / 429 / unavailable errors
    if (res.status !== 503 && res.status !== 429 && res.status !== 404) {
      throw lastErr;
    }
  }
  throw lastErr || new Error('Gemini API error');
}

async function callOpenAI(prompt, apiKey, model) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'gpt-4o-mini',
      temperature: 0.7,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error?.message || `OpenAI API error (${res.status})`);
  }
  return data.choices?.[0]?.message?.content || '';
}

function extractJson(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '');
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error('Model did not return JSON.');
  }
  return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
}

async function draftForLead(lead) {
  const settings = await getAllSettings();
  const provider = (settings.ai_provider || 'claude').toLowerCase();
  const prompt = buildPrompt(lead, settings);

  let rawText = '';
  if (provider === 'claude') {
    if (!settings.claude_api_key) {
      throw new Error('Claude API key not set. Add it in Settings (or switch provider to Gemini/OpenAI).');
    }
    rawText = await callClaude(prompt, settings.claude_api_key, settings.claude_model);
  } else if (provider === 'gemini') {
    if (!settings.gemini_api_key) {
      throw new Error('Gemini API key not set. Add it in Settings (or switch provider).');
    }
    rawText = await callGemini(prompt, settings.gemini_api_key, settings.gemini_model);
  } else if (provider === 'openai') {
    if (!settings.openai_api_key) {
      throw new Error('OpenAI API key not set. Add it in Settings (or switch provider).');
    }
    rawText = await callOpenAI(prompt, settings.openai_api_key, settings.openai_model);
  } else {
    throw new Error(`Unknown AI provider: ${provider}`);
  }

  const parsed = extractJson(rawText);
  return {
    provider,
    fit_score: Number(parsed.fit_score) || 7,
    gap_analysis: String(parsed.gap_analysis || ''),
    draft_day0: String(parsed.draft_day0 || ''),
    draft_day3: String(parsed.draft_day3 || ''),
    draft_day7: String(parsed.draft_day7 || ''),
    draft_day14: String(parsed.draft_day14 || ''),
  };
}

async function analyzeVoiceNoteAndSuggestReplies({ audioBase64, mimeType, handle, context }) {
  const settings = await getAllSettings();
  const apiKey = settings.gemini_api_key;
  if (!apiKey) {
    throw new Error('Gemini API key is required for voice note listening. Add it in Settings.');
  }

  const prompt = `You are an elite sales & DM coach for ${settings.sender_name || 'Danny'}, a short-form video editor for podcasters and personal brands.
Core offer: ${settings.core_offer}
Portfolio (ONLY share if they specifically asked for samples/work): ${settings.portfolio_url}
Prospect handle: ${handle ? '@' + handle : 'Unknown'}
Extra context: ${context || 'Prospect just replied to our outreach with this Instagram voice note.'}

Listen carefully to the attached voice note (or read the context if no audio) and return ONLY valid JSON:
{
  "transcript": "Accurate word-for-word transcript of what they said.",
  "intent": "Short label: e.g. Interested / Asking Rates / Wants Sample / Busy Right Now / Skeptical / Not Interested",
  "coaching_tip": "1 crisp sentence explaining how to handle this reply so it leads to a sample clip, quick call, or WhatsApp move.",
  "replies": [
    { "label": "Recommended", "text": "..." },
    { "label": "Short & Casual", "text": "..." },
    { "label": "Sample / Call Bridge", "text": "..." }
  ]
}

STRICT RULES:
- Replies must sound like a real human typing on Instagram DM (under 55 words each).
- NEVER use "I think", "I believe", "I feel like", "Hope you're doing well", "Cheers!", or heavy em-dashes.
- If they ask "how much?", ask 1 quick scope question first (how many clips/episodes per week or month) OR give a clean range, then offer a 1-clip sample or quick call.
- Remember Danny's #1 closer is cutting a quick sample reel from one of their own episodes or moving warm leads to WhatsApp/a 10-min call.
- NEVER offer huge discounts (like 70% off). Keep confident, peer-level positioning.`;

  const parts = [{ text: prompt }];
  if (audioBase64) {
    parts.push({
      inlineData: {
        mimeType: mimeType || 'audio/mp4',
        data: audioBase64,
      },
    });
  }

  const primary = settings.gemini_model || 'gemini-3.6-flash';
  const fallbacks = [primary, 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(
    (v, i, a) => a.indexOf(v) === i
  );

  let lastErr = null;
  for (const m of fallbacks) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      m
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
    const data = await res.json();
    if (res.ok) {
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      return extractJson(raw);
    }
    lastErr = new Error(data.error?.message || `Gemini audio error (${res.status})`);
    if (res.status !== 503 && res.status !== 429 && res.status !== 404) throw lastErr;
  }
  throw lastErr || new Error('Gemini audio analysis failed');
}

module.exports = { draftForLead, analyzeVoiceNoteAndSuggestReplies };
