export interface RatingOffsets {
  lowerOffset: number;
  upperOffset: number;
}

export function parseRatingOffsets(input: string): RatingOffsets {
  const match = input.trim().match(/^([+-]?\d+)\s*(?:~|～|至)\s*([+-]?\d+)$/);
  if (!match) throw new Error('请输入相对当前 Rating 的范围，例如 -100 ~ +300。');
  const lowerOffset = Number(match[1]);
  const upperOffset = Number(match[2]);
  if (lowerOffset < -3500 || lowerOffset > 3500 || upperOffset < -3500 || upperOffset > 3500) {
    throw new Error('Rating 偏移必须在 -3500 到 +3500 之间。');
  }
  if (lowerOffset > upperOffset) throw new Error('Rating 下限偏移不能大于上限偏移。');
  return { lowerOffset, upperOffset };
}

export function formatRatingOffset(offset: number): string {
  return offset >= 0 ? `+${offset}` : String(offset);
}
