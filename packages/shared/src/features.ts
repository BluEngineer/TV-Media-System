// Features a TV can switch off (Advanced Settings → Features), for people who don't use
// them: a friend who never watches Twitch switches Twitch off, and its tile, rows and
// background checks are gone. Everything is on by default.

export type FeatureId = 'stremio' | 'youtube' | 'twitch' | 'spotify' | 'gaming' | 'decor' | 'moonlight' | 'mirror';

export interface FeatureInfo {
  id: FeatureId;
  name: string;
  /** What switching it off hides, in plain words (shown in Advanced Settings). */
  hint: string;
  /** App tiles that belong to it. */
  apps: string[];
}

export const FEATURES: FeatureInfo[] = [
  { id: 'stremio', name: 'Stremio', hint: 'The Stremio tile, Continue watching, your library, new episodes and the trending rows.', apps: ['stremio'] },
  { id: 'youtube', name: 'YouTube', hint: 'The YouTube tile and the recommendations row.', apps: ['youtube'] },
  { id: 'twitch', name: 'Twitch', hint: 'The Twitch tile and the Live on Twitch row.', apps: ['twitch'] },
  { id: 'spotify', name: 'Spotify', hint: 'The Spotify tile, the Spotify rows and keeping the Spotify app running.', apps: ['spotify'] },
  { id: 'gaming', name: 'Gaming PC', hint: 'The Gaming tab, and the gaming PC on the phone.', apps: [] },
  { id: 'decor', name: 'Decor', hint: 'The Decor tab, Decor Studio, and Decor starting by itself when the TV is idle.', apps: ['studio'] },
  { id: 'moonlight', name: 'Moonlight', hint: 'The Moonlight tile and its games row.', apps: ['moonlight'] },
  { id: 'mirror', name: 'Phone mirror', hint: 'The Mirror tile.', apps: ['mirror'] },
];

export type Features = Record<FeatureId, boolean>;

export function allFeatures(): Features {
  return Object.fromEntries(FEATURES.map((f) => [f.id, true])) as Features;
}

/** On unless explicitly switched off (a feature newer than the saved settings counts as on). */
export function featureOn(features: Partial<Features> | undefined, id: FeatureId): boolean {
  return features?.[id] !== false;
}

/** The feature an app tile belongs to, or null for tiles that are always there. */
export function appFeature(appId: string): FeatureId | null {
  return FEATURES.find((f) => f.apps.includes(appId))?.id ?? null;
}
