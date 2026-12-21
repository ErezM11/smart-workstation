const EMBEDDING_LENGTH = 128;
const ENROLLMENT_SAMPLES = 5;
const MATCH_THRESHOLD = 0.5;
const MATCH_MARGIN = 0.06;

function isEmbedding(value) {
  return Array.isArray(value) && value.length === EMBEDDING_LENGTH && value.every(Number.isFinite)
    && Math.abs(Math.hypot(...value) - 1) < 0.01;
}

function similarity(left, right) {
  return left.reduce((sum, value, index) => sum + value * right[index], 0);
}

function validSamples(samples) {
  return Array.isArray(samples) && samples.length === ENROLLMENT_SAMPLES && samples.every(isEmbedding);
}

function findProfileMatch(embedding, profiles) {
  const scores = profiles.filter((profile) => profile.samples).map((profile) => ({
    id: profile.id, score: Math.max(...profile.samples.map((sample) => similarity(sample, embedding))),
  })).sort((left, right) => right.score - left.score);
  const [best, next] = scores;
  if (!best || best.score < MATCH_THRESHOLD) return { kind: 'unknown' };
  if (next && best.score - next.score < MATCH_MARGIN) return { kind: 'ambiguous' };
  return { kind: 'matching', profileId: best.id };
}

class StableFaceMatch {
  profileId = null;
  matchedSince = null;
  matches = 0;
  lastSample = null;

  observe(profileId, now) {
    if (profileId !== this.profileId || !profileId || (this.lastSample !== null && now - this.lastSample > 1_500)) {
      this.matchedSince = null;
      this.matches = 0;
    }
    this.profileId = profileId;
    this.lastSample = now;
    if (!profileId) return false;
    this.matchedSince ??= now;
    this.matches += 1;
    return this.matches >= 4 && now - this.matchedSince >= 1_000;
  }
}

module.exports = { ENROLLMENT_SAMPLES, MATCH_THRESHOLD, findProfileMatch, isEmbedding, validSamples, similarity, StableFaceMatch };
