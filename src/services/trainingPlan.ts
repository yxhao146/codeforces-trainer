import { Recommendation, RecommendationSet, TrainingItem, TrainingPlan, problemId } from '../types';

function localDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00`); value.setDate(value.getDate() + days); return localDate(value.getTime());
}
function trainingItem(item: Recommendation, scheduledDate: string, now: number): TrainingItem {
  return { ...item, scheduledDate, addedAt: now };
}
export function createTrainingPlan(recommendations: RecommendationSet, now = Date.now()): TrainingPlan {
  const start = localDate(now);
  return { version: 1, handle: recommendations.handle, updatedAt: now,
    items: recommendations.items.map((item, index) => trainingItem(item, addDays(start, Math.min(6, index)), now)) };
}
export function replaceTrainingItem(plan: TrainingPlan, id: string, replacement: Recommendation, now = Date.now()): TrainingPlan {
  const items = plan.items.map(item => problemId(item.problem as { contestId: number; index: string }) === id
    ? trainingItem(replacement, item.scheduledDate, now) : item);
  return { ...plan, items, updatedAt: now };
}
