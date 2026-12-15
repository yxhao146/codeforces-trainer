import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRatingOffset, parseRatingOffsets } from '../src/services/ratingRange';

test('推荐面板可解析相对当前 Rating 的范围', () => {
  assert.deepEqual(parseRatingOffsets('-100 ~ +300'), { lowerOffset: -100, upperOffset: 300 });
  assert.deepEqual(parseRatingOffsets('0～200'), { lowerOffset: 0, upperOffset: 200 });
  assert.deepEqual(parseRatingOffsets('-300 至 -50'), { lowerOffset: -300, upperOffset: -50 });
});

test('推荐 Rating 范围拒绝下限高于上限', () => {
  assert.throws(() => parseRatingOffsets('300 ~ -100'), /下限偏移不能大于上限偏移/);
});

test('推荐 Rating 范围拒绝格式错误和越界值', () => {
  assert.throws(() => parseRatingOffsets('1200-1500'), /例如 -100 ~ \+300/);
  assert.throws(() => parseRatingOffsets('-4000 ~ 300'), /-3500 到 \+3500/);
});

test('推荐 Rating 范围明确显示正负号', () => {
  assert.equal(formatRatingOffset(-100), '-100');
  assert.equal(formatRatingOffset(0), '+0');
  assert.equal(formatRatingOffset(300), '+300');
});
