// Strict server-side content moderation:
// Blocks email addresses, phone numbers (incl. WhatsApp/Telegram/spaced digits),
// and profanity across Spanish (AR/LATAM/ES), English, Portuguese, French, Italian & German.

function normalizeText(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/!/g, 'i');
}

const EMAIL_PATTERNS = [
  /[a-zA-Z0-9._%+-]+\s*@\s*[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i,
  /[a-zA-Z0-9._%+-]+\s*(\[at\]|\(at\)|\barroba\b)\s*[a-zA-Z0-9.-]+\s*(\[dot\]|\(dot\)|\bpunto\b|\.)\s*[a-zA-Z]{2,}/i,
];

const PHONE_PATTERNS = [
  // International or local phone formats with 7+ digits separated by spaces/dashes/dots/parens
  /(?:\+?\d[\d\s().\-/]{6,}\d)/,
  // Direct messaging phone/contact links
  /\b(?:wa\.me|api\.whatsapp\.com|whatsapp\.com\/send|t\.me)\/\S+/i,
];

// Multilingual profanity & slurs (normalized: lowercase, no accents)
const PROFANITY_LIST = [
  // Spanish (AR / LATAM / ES)
  'puta', 'puto', 'putas', 'putos', 'putita', 'putito', 'hijodeputa', 'hdmp', 'hdp', 'lpm', 'lpqtp',
  'concha', 'conchuda', 'conchudo', 'conchetumare', 'ctm', 'pelotudo', 'pelotuda', 'boludo', 'boluda',
  'forro', 'forra', 'garca', 'sorete', 'mierda', 'cagar', 'cagada', 'cagate', 'cagon', 'cagona',
  'verga', 'pija', 'pijas', 'poronga', 'chota', 'choto', 'chupapija', 'chupame', 'ortiva', 'orto',
  'culiado', 'culiada', 'culiao', 'culia', 'culo', 'ojete', 'tarado', 'tarada', 'idiota', 'imbecil',
  'estupido', 'estupida', 'gilipollas', 'cabron', 'cabrona', 'pendejo', 'pendeja', 'chinga', 'chingar',
  'chingada', 'chingado', 'pinche', 'vergas', 'joder', 'jodete', 'cojudo', 'maricon', 'marica',
  'malparido', 'malparida', 'gonorrea', 'carechimba', 'huevon', 'weon', 'weona', 'perra', 'zorra',
  'bastardo', 'bastarda', 'mogolico', 'mogolica', 'retrasado', 'retrasada', 'trolo', 'trola',
  // English
  'fuck', 'fucking', 'fucked', 'fucker', 'motherfucker', 'mf', 'shit', 'bullshit', 'shitty',
  'bitch', 'bitches', 'asshole', 'bastard', 'dick', 'cock', 'pussy', 'cunt', 'whore', 'slut',
  'faggot', 'nigger', 'nigga', 'retard', 'retarded', 'wanker', 'twat', 'prick', 'douchebag', 'crap',
  // Portuguese
  'porra', 'caralho', 'buceta', 'puta', 'putaria', 'foder', 'foda', 'fodase', 'merda', 'viado',
  'arrombado', 'arrombada', 'desgraca', 'cuzao', 'babaca', 'otario', 'otaria', 'corno', 'vagabunda',
  'vagabundo', 'piranha', 'cacete', 'bosta',
  // French
  'putain', 'merde', 'connard', 'connasse', 'salope', 'encule', 'enculer', 'bordel', 'batard',
  'bite', 'chatte', 'couille', 'nique', 'fdp', 'pute', 'salaud',
  // Italian
  'cazzo', 'merda', 'stronzo', 'stronza', 'vaffanculo', 'fanculo', 'troia', 'puttana', 'coglione',
  'coglioni', 'figlio di puttana', 'bastardo', 'porcodio', 'diocane', 'minchia',
  // German
  'scheisse', 'scheise', 'arschloch', 'hurensohn', 'fotze', 'wichser', 'schlampe', 'verdammt', 'ficken', 'fick',
];

const PROFANITY_REGEXES = PROFANITY_LIST.map(
  (word) => new RegExp(`(?<![a-z])${word.replace(/\s+/g, '\\s+')}(?![a-z])`, 'i')
);

function hasPhoneNumber(raw) {
  const text = String(raw || '');
  for (const re of PHONE_PATTERNS) {
    const match = text.match(re);
    if (match) {
      const digitsOnly = match[0].replace(/\D/g, '');
      // Require at least 7 digits to avoid blocking normal years (2026) or issue numbers (#123)
      if (digitsOnly.length >= 7) return true;
      if (/wa\.me|whatsapp|t\.me/i.test(match[0])) return true;
    }
  }
  // Also catch spelled/spaced digit sequences like "1 1 5 5 4 4 3 3 2 2"
  const compressedDigits = text.replace(/[\s().\-_/]/g, '');
  if (/\d{8,}/.test(compressedDigits)) return true;
  return false;
}

function hasEmailAddress(raw) {
  const text = String(raw || '');
  return EMAIL_PATTERNS.some((re) => re.test(text));
}

function hasProfanity(raw) {
  const norm = normalizeText(raw);
  // Also check collapsed repeated letters (e.g., "puuuutaaa" -> "puta")
  const collapsed = norm.replace(/(.)\1{2,}/g, '$1$1');
  const singleCollapsed = norm.replace(/(.)\1+/g, '$1');
  return PROFANITY_REGEXES.some((re) => re.test(norm) || re.test(collapsed) || re.test(singleCollapsed));
}

/**
 * Validates user-submitted text (comments, names, alias tags).
 * Returns { ok: true } or { ok: false, reason: string }.
 */
export function moderateUserContent(text, { allowAtPrefix = false } = {}) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: true };

  // Strip leading @ for alias tags before email check
  const checkEmailText = allowAtPrefix ? raw.replace(/^@+/, '') : raw;

  if (hasEmailAddress(checkEmailText)) {
    return {
      ok: false,
      reason: 'Por privacidad y seguridad, no se permite publicar correos electrónicos.',
    };
  }

  if (hasPhoneNumber(raw)) {
    return {
      ok: false,
      reason: 'Por privacidad y seguridad, no se permite publicar números telefónicos ni enlaces de WhatsApp.',
    };
  }

  if (hasProfanity(raw)) {
    return {
      ok: false,
      reason: 'El texto contiene lenguaje inapropiado. Por favor mantené un trato respetuoso.',
    };
  }

  return { ok: true };
}
