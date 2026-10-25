// A short description for each game on the Gaming tab. Steam's store blurb first: exact for
// Steam games, by name for the others (most GOG, Epic and Battle.net games are on Steam too).
// Else the first sentences of the game's English Wikipedia article. No keys needed.

const UA = 'TVOS/0.1 (home TV front end)';

/** Store text without tags or HTML entities. */
export function cleanText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

/** At most `max` characters, cut after a whole sentence where possible. */
export function shortSummary(text: string, max = 300): string {
  const t = cleanText(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > max * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** Name without trademarks, edition words in brackets and punctuation, for matching. */
export function plainName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The name to look up: "World of Warcraft (forever)" → "World of Warcraft". */
export function searchName(name: string): string {
  return name.replace(/\(.*?\)|\[.*?\]/g, '').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
}

async function json<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12_000) });
  return res.ok ? ((await res.json()) as T) : null;
}

async function steamBlurb(appId: number): Promise<string | null> {
  const j = await json<Record<string, { success: boolean; data?: { short_description?: string } }>>(
    `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english&filters=basic`,
  );
  const text = j?.[String(appId)]?.data?.short_description;
  return text ? shortSummary(text) : null;
}

async function steamByName(name: string): Promise<number | null> {
  const want = plainName(name);
  if (!want) return null;
  const j = await json<{ items?: { type: string; id: number; name: string }[] }>(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(searchName(name))}&l=english&cc=US`);
  // The game itself, not its DLC or soundtrack: the same name.
  return j?.items?.find((i) => i.type === 'app' && plainName(i.name) === want)?.id ?? null;
}

async function wikipedia(name: string): Promise<string | null> {
  const q = encodeURIComponent(`${searchName(name)} video game`);
  const s = await json<{ query?: { search?: { title: string }[] } }>(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=1&format=json`);
  const title = s?.query?.search?.[0]?.title;
  if (!title) return null;
  const page = await json<{ type?: string; extract?: string }>(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
  return page?.type === 'standard' && page.extract ? shortSummary(page.extract, 280) : null;
}

export async function findDescription(opts: { name: string; steamAppId?: number }): Promise<{ text: string; source: 'steam' | 'wikipedia' } | null> {
  const appId = opts.steamAppId ?? (await steamByName(opts.name).catch(() => null));
  const steam = appId ? await steamBlurb(appId).catch(() => null) : null;
  if (steam) return { text: steam, source: 'steam' };
  const wiki = await wikipedia(opts.name).catch(() => null);
  return wiki ? { text: wiki, source: 'wikipedia' } : null;
}
