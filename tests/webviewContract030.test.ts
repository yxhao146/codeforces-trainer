import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const main = readFileSync('media/main.js', 'utf8');
const styles = readFileSync('media/main.css', 'utf8');
const panel = readFileSync('src/views/mainPanel.ts', 'utf8');
const problem = readFileSync('media/problem.js', 'utf8');
const problemStyles = readFileSync('media/problem.css', 'utf8');
const commands = readFileSync('src/commands/index.ts', 'utf8');
const submission = readFileSync('src/services/submissionService.ts', 'utf8');
test('主页面未完成、换题与虚拟比赛消息均有命令层接收者', () => {
  for (const command of ['markIncomplete', 'replaceRecommendation', 'startVirtualContest', 'virtualAction', 'runRatingBacktest']) {
    assert.match(commands, new RegExp(`command\\('${command}'`));
  }
  for (const message of ['markIncomplete', 'replaceRecommendation', 'virtualAction']) {
    assert.match(main, new RegExp(message));
    if (message !== 'virtualAction') assert.match(panel, new RegExp(message));
  }
});
test('训练卡旧完成、跳过和间隔复习契约已移除', () => {
  assert.doesNotMatch(main, /trainingStatus|trainingReview|trainingId|恢复待训练|已复习 · 安排下次/);
  assert.doesNotMatch(commands, /command\('trainingStatus'|command\('trainingReview'/);
  assert.match(main, /未完成/);
  assert.match(main, /wrong-list/);
});
test('题面提交和本地运行都有开始、结束及错误恢复消息', () => {
  for (const message of ['submissionStarted', 'submissionFinished', 'runStarted', 'runResults', 'operationStopped', 'saveReview']) assert.match(problem, new RegExp(message));
});
test('私密复盘字段不会进入主页面 AI 状态', () => {
  assert.doesNotMatch(main, /review-notes|private-notes/);
});

test('比赛搜索、官网虚拟赛和真实比赛消息均有命令层接收者', () => {
  for (const command of ['registerContest', 'startOfficialVirtualContest', 'enterLiveContest']) {
    assert.match(commands, new RegExp(`command\\('${command}'`));
  }
  for (const message of ['searchContests', 'contestAction', 'contestSearchResults', 'contestSearchError']) {
    assert.match(main, new RegExp(message)); assert.match(panel, new RegExp(message));
  }
  assert.match(main, /真实比赛 · 可能影响 Rating/);
  assert.match(main, /item\.verified/);
  assert.match(commands, /item\.mode === 'virtual' && item\.verified/);
  assert.match(main, /官网虚拟赛 · 不影响 Rating/);
  assert.match(panel, /contest-search-form/);
});

test('虚拟赛得分、排名与 Rating 估算有命令和明确非官方提示', () => {
  assert.match(commands, /command\('refreshVirtualPerformance'/);
  assert.match(commands, /command\('refreshContestSubmissions'/);
  assert.match(panel, /refreshContestSubmissions/);
  assert.match(main, /同步提交结果/);
  assert.match(panel, /refreshVirtualPerformance/);
  assert.match(main, /假如这是真实比赛/);
  assert.match(main, /预计 Rating 变化/);
  assert.match(main, /不是 Codeforces 官方排名或 Rating/);
  assert.match(main, /得分包含时间衰减估算/);
});

test('真实比赛提供计分和打星入口并同步官网报名状态', () => {
  assert.match(commands, /'计分报名', '打星报名（不影响 Rating）'/);
  assert.match(commands, /registrationSync\.sync\(config\.handle\)/);
  assert.match(panel, /this\.syncRegistrations\(\)/);
  assert.match(main, /已打星报名/);
});

test('比赛中心显示正式比赛题目并保持真实比赛提交上下文', () => {
  assert.match(panel, /registeredOfficialContests/);
  assert.match(panel, /officialContests:/);
  assert.match(panel, /getContestProblems\(contest\.id, force \|\| contest\.phase === 'CODING'\)/);
  assert.match(main, /renderOfficialContests/);
  assert.match(main, /dataset\.officialLive/);
  assert.match(commands, /submissionContext\.area/);
  assert.match(submission, /context\.area \?\? contestAreaForProblem/);
  assert.match(submission, /context\.live \|\| activeContest\?\.mode === 'live'/);
  assert.match(panel, /officialProblemStatuses/);
  assert.match(main, /official-problem-result/);
  assert.match(main, /status === 'solved' \? 'AC' : '未通过'/);
});

test('虚拟比赛题目复用 AC 绿色和未通过红色状态', () => {
  assert.match(main, /const row = element\('div', `virtual-problem\$\{submissionStatus/);
  assert.match(main, /virtual-problem-result/);
  assert.match(main, /submissionStatus === 'solved' \? 'AC' : submissionStatus === 'failed' \? '未通过'/);
  assert.match(styles, /\.virtual-problem\.solved/);
  assert.match(styles, /\.virtual-problem\.failed/);
});

test('正式比赛实时赛况展示排名和 Rating 预测且打星不估算增减', () => {
  assert.match(panel, /loadOfficialPerformances/);
  assert.match(panel, /estimateOfficialPerformance/);
  assert.match(panel, /getUsers\(handles\)/);
  assert.match(panel, /performance\.ratingDelta = 0/);
  assert.match(main, /officialPerformancePanel/);
  assert.match(main, /实时排名/);
  assert.match(main, /正式榜单 · 不含 unofficial/);
  assert.match(main, /预测 Rating 变化/);
  assert.match(main, /refreshOfficialPerformance/);
});

test('开赛自动刷新定时器会释放，进行中题单允许自动重试', () => {
  assert.match(panel, /const contestTimer = setInterval\(\(\) => void this\.refreshOfficialContestState\(\), 15_000\)/);
  assert.match(panel, /clearInterval\(contestTimer\)/);
  assert.match(panel, /await this\.loadOfficialProblems\(false, true\)/);
});

test('公式默认直立显示，不再强制整块斜体', () => {
  const rule = problemStyles.match(/\.statement-card-content \.tex-span\s*\{[^}]*\}/)?.[0];
  assert.ok(rule);
  assert.match(rule, /font-style:\s*normal/);
  assert.doesNotMatch(rule, /font-style:\s*italic/);
});
