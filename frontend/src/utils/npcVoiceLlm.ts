export interface NpcPersonSummary {
  id: number;
  age: number;
  life_stage: string;
  job: string;
  species_profile?: string;
  lod?: number;
  mode?: string;
  backstory?: string;
  faction?: string;
  team?: string;
  social_class?: string;
  rank?: number;
  skills?: Record<string, number>;
  morals?: Record<string, number>;
  implicit_values_count?: number;
  activity: string;
  health: number;
  hunger: number;
  thirst: number;
  sleep: number;
  wealth: number;
  big5: {
    openness: number;
    conscientiousness: number;
    extraversion: number;
    agreeableness: number;
    neuroticism: number;
  };
  emotions: Array<{ kind: string; intensity: number; valence: number }>;
  memories: string[];
  goals: Array<{ text: string; progress: number }>;
  mental_models_count: number;
  inventory: Record<string, number>;
}

export interface LlmConfig {
  endpoint: string;
  model: string;
  mode: 'ollama' | 'openai';
  ttsEnabled: boolean;
}

const STORAGE_KEY = 'niu.npcLlm.v2';

export function loadLlmConfig(): LlmConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<LlmConfig>;
      return {
        endpoint: p.endpoint || 'http://127.0.0.1:11435/v1/chat/completions',
        model: p.model || 'qwen2.5-1.5b-instruct',
        mode: p.mode === 'ollama' ? 'ollama' : 'openai',
        ttsEnabled: p.ttsEnabled !== false,
      };
    }
  } catch {
    /* ignore storage errors */
  }
  return {
    endpoint: 'http://127.0.0.1:11435/v1/chat/completions',
    model: 'qwen2.5-1.5b-instruct',
    mode: 'openai',
    ttsEnabled: true,
  };
}

export function saveLlmConfig(cfg: LlmConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore storage errors */
  }
}

export function speakNpcLine(text: string, npcId: number, ageTicks = 2000): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const hash = Math.abs(npcId * 2654435761) % 100;
    const basePitch = ageTicks < 1000 ? 1.3 : ageTicks > 8500 ? 0.85 : 0.88 + (hash / 100) * 0.34;
    u.pitch = Math.max(0.7, Math.min(1.5, basePitch));
    u.rate = ageTicks > 8500 ? 0.88 : 0.96 + ((hash % 15) / 100);
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function synthesizeOfflineCognitiveReply(
  person: NpcPersonSummary | null,
  npcName: string,
  userPrompt: string
): string {
  if (!person) {
    return `I'm ${npcName}. Tell me what you need around the village.`;
  }
  const q = userPrompt.toLowerCase();
  const mood =
    person.health < 35
      ? 'hurt and worn down'
      : person.hunger > 65
        ? 'hungry'
        : person.thirst > 65
          ? 'thirsty'
          : person.emotions[0]?.kind
            ? `feeling ${person.emotions[0].kind}`
            : person.big5.agreeableness > 0.65
              ? 'warm and neighborly'
              : person.big5.neuroticism > 0.65
                ? 'a bit on edge'
                : 'steady';
  const invKeys = Object.keys(person.inventory || {});
  const invNote = invKeys.length
    ? `I'm carrying ${invKeys.map((k) => `${person.inventory[k].toFixed(2)} ${k}`).join(', ')}.`
    : 'My hands are empty right now.';
  const memNote = person.memories.length
    ? ` Lately I remember: ${person.memories[person.memories.length - 1]}.`
    : '';
  if (q.includes('carry') || q.includes('inventory') || q.includes('have')) {
    return `${invNote} Currently I'm set to ${person.activity.replace('_', ' ')} as a ${person.job}.`;
  }
  if (q.includes('feel') || q.includes('how are') || q.includes('mood') || q.includes('health')) {
    return `Honestly, I'm ${mood} (health ${Math.round(person.health)}, hunger ${Math.round(person.hunger)}, thirst ${Math.round(person.thirst)}).${memNote}`;
  }
  if (q.includes('remember') || q.includes('memory') || q.includes('happened')) {
    return person.memories.length
      ? `What sticks with me is ${person.memories.slice(0, 2).join('; ')}.`
      : `Nothing unusual has stayed with me today — mostly ${person.activity.replace('_', ' ')}.`;
  }
  if (q.includes('job') || q.includes('work') || q.includes('doing')) {
    return `I'm a ${person.job} (${person.life_stage}). Right now my schedule has me on ${person.activity.replace('_', ' ')} while working toward "${person.goals[0]?.text ?? 'getting by'}".`;
  }
  return `I hear you about "${userPrompt.slice(0, 48)}". As a ${person.job} who's ${mood}, I'm focused on ${person.activity.replace('_', ' ')}. ${invNote}${memNote}`;
}

export async function detectLocalLlmEndpoint(): Promise<{ endpoint: string; model: string; mode: 'ollama' | 'openai' } | null> {
  const probe = async (url: string, ms = 350): Promise<Response | null> => {
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), ms);
      const r = await fetch(url, { signal: ac.signal });
      clearTimeout(t);
      return r.ok ? r : null;
    } catch {
      return null;
    }
  };
  const [ol, l1, l2] = await Promise.all([
    probe('http://127.0.0.1:11434/api/tags'),
    probe('http://127.0.0.1:11435/v1/models'),
    probe('http://127.0.0.1:8080/v1/models'),
  ]);
  if (ol) {
    try {
      const j = (await ol.json()) as { models?: Array<{ name?: string }> };
      const m = j?.models?.[0]?.name || 'llama3.2';
      return { endpoint: 'http://127.0.0.1:11434/api/chat', model: m, mode: 'ollama' };
    } catch { /* fall through */ }
  }
  for (const [base, r] of [['http://127.0.0.1:11435', l1], ['http://127.0.0.1:8080', l2]] as const) {
    if (r) {
      try {
        const j = (await r.json()) as { data?: Array<{ id?: string }> };
        const m = j?.data?.[0]?.id || 'qwen2.5-1.5b-instruct';
        return { endpoint: `${base}/v1/chat/completions`, model: m, mode: 'openai' };
      } catch { /* fall through */ }
    }
  }
  return null;
}

export async function talkToNpc(
  person: NpcPersonSummary | null,
  npcName: string,
  userPrompt: string,
  cfg: LlmConfig,
  extra?: { thought?: string; heldItem?: string; faction?: string; socialClass?: string; skipRemote?: boolean }
): Promise<{ reply: string; source: 'Local LLM' | 'Offline Cognitive'; spoke: boolean }> {
  const sys = person
    ? `You are ${npcName}, a simulated ${person.species_profile || 'human'} in a living world. Never mention being an AI, assistant, or language model. Always answer in first person, strictly in character as this villager. Stay brief (1-3 sentences), natural, and grounded in your real state: job=${person.job}, faction=${extra?.faction || person.faction || 'none'}, team=${person.team || 'none'}, class=${extra?.socialClass || person.social_class || 'working'}, held=${extra?.heldItem || 'nothing'}, thought=${JSON.stringify(extra?.thought || '')}, backstory=${JSON.stringify(person.backstory || '')}, activity=${person.activity}, health=${Math.round(person.health)}, hunger=${Math.round(person.hunger)}, thirst=${Math.round(person.thirst)}, big5=${JSON.stringify(person.big5)}, morals=${JSON.stringify(person.morals || {})}, emotions=${JSON.stringify(person.emotions)}, recent_memories=${JSON.stringify(person.memories)}, inventory=${JSON.stringify(person.inventory)}.`
    : `You are ${npcName}. Never mention being an AI, assistant, or language model. Always answer in first person, strictly in character in 1-2 sentences.`;

  let reply: string | null = null;
  let source: 'Local LLM' | 'Offline Cognitive' = 'Offline Cognitive';

  if (!extra?.skipRemote) try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 2500);
    if (cfg.mode === 'ollama') {
      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          model: cfg.model,
          stream: false,
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const j = (await res.json()) as { message?: { content?: string } };
        if (j?.message?.content?.trim()) {
          reply = j.message.content.trim();
          source = 'Local LLM';
        }
      }
    } else {
      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: 140,
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const txt = j?.choices?.[0]?.message?.content?.trim();
        if (txt) {
          reply = txt;
          source = 'Local LLM';
        }
      }
    }
  } catch {
    /* local LLM server not running — fall back cleanly to Offline Cognitive */
  }

  if (!reply) {
    reply = synthesizeOfflineCognitiveReply(person, npcName, userPrompt);
  }
  const spoke = cfg.ttsEnabled ? speakNpcLine(reply, person?.id ?? 1, person?.age ?? 2000) : false;
  return { reply, source, spoke };
}
