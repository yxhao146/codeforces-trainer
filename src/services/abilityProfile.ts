import { AbilityProfile, Submission } from '../types';
import { AbilityRatingOptions, buildRatingHistory, calculateRatingProfile } from './abilityRating';

export function calculateAbilityProfile(
  handle: string,
  submissions: Submission[],
  now = Date.now(),
  options: AbilityRatingOptions = {}
): AbilityProfile {
  const history = buildRatingHistory(handle, submissions);
  return calculateRatingProfile(handle, history, now, options);
}

export function abilityMap(profile: AbilityProfile | undefined): Map<string, number> {
  return new Map((profile?.stats ?? []).map(stat => [stat.tag, stat.rating]));
}
