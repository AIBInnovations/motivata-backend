import FeatureAccess from '../../schema/FeatureAccess.schema.js';

export const PAYWALL_GATES = [
  {
    featureKey: 'GATE_DOERS_APPLY',
    featureName: 'Doers: Apply Now',
    description: 'Applying to opportunities in the Doers tab.',
  },
  {
    featureKey: 'GATE_MEMBERS',
    featureName: 'Connect: Members tab',
    description: 'Member search, follow, connection requests, feed posts and the brands directory.',
  },
  {
    featureKey: 'GATE_COMMUNITY',
    featureName: 'Connect: Community tab',
    description: 'Community help requests and replies.',
  },
  {
    featureKey: 'GATE_CHALLENGE_STORY',
    featureName: 'Challenges: add a story',
    description: 'Uploading photo or video stories on a challenge.',
  },
  {
    featureKey: 'GATE_CHALLENGE_NUDGE',
    featureName: 'Challenges: notify friends',
    description: 'Nudging friends on a challenge.',
  },
  {
    featureKey: 'GATE_CHALLENGE_REWARD',
    featureName: 'Challenges: claim rewards',
    description: 'Claiming challenge rewards.',
  },
  {
    featureKey: 'GATE_GROUP_SESSIONS',
    featureName: 'Group sessions',
    description: 'Booking group (one-to-many) sessions and getting their access link.',
  },
];

export const PAYWALL_GATE_KEYS = PAYWALL_GATES.map((g) => g.featureKey);

const CACHE_MS = 30 * 1000;
let cache = null;
let cacheAt = 0;

const loadLocks = async () => {
  if (cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const docs = await FeatureAccess.find({ featureKey: { $in: [...PAYWALL_GATE_KEYS, 'SOS_INTENSIVE'] } })
    .select('featureKey requiresMembership isActive')
    .lean();
  const byKey = new Map(docs.map((d) => [d.featureKey, d]));
  const locks = {};
  for (const key of PAYWALL_GATE_KEYS) {
    locks[key] = byKey.get(key)?.requiresMembership !== false;
  }
  const intensive = byKey.get('SOS_INTENSIVE');
  locks.SOS_INTENSIVE = !(intensive && intensive.isActive !== false && intensive.requiresMembership === false);
  cache = locks;
  cacheAt = Date.now();
  return locks;
};

export const clearPaywallGateCache = () => {
  cache = null;
  cacheAt = 0;
};

export const getPaywallLocks = async () => {
  try {
    return { ...(await loadLocks()) };
  } catch (error) {
    console.error('[PAYWALL-GATES] Failed to load locks:', error.message);
    return Object.fromEntries([...PAYWALL_GATE_KEYS, 'SOS_INTENSIVE'].map((k) => [k, true]));
  }
};

export const isGateLocked = async (featureKey) => {
  if (!featureKey) return true;
  const locks = await getPaywallLocks();
  return locks[featureKey] !== false;
};

export default { PAYWALL_GATES, PAYWALL_GATE_KEYS, getPaywallLocks, isGateLocked, clearPaywallGateCache };
