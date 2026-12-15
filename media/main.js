const vscode = acquireVsCodeApi();
let dashboardState = null;
let searchSequence = 0;
let contestSearchSequence = 0;
let performanceLoading = false;
const problemRegistry = new Map();
const byId = id => document.getElementById(id);
const text = value => value === undefined || value === null || value === '' ? '—' : String(value);
function element(tag, className, content) { const node = document.createElement(tag); if (className) node.className = className; if (content !== undefined) node.textContent = content; return node; }
function actionButton(label, command, className = 'secondary compact') { const node = element('button', className, label); node.dataset.command = command; return node; }
function registerProblem(problem) { const key = `${problem.contestId}/${problem.index}`; problemRegistry.set(key, problem); return key; }
function formatDate(timestamp) { return timestamp ? new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp)) : '未知时间'; }
function formatContestTime(seconds) { return seconds ? new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(seconds * 1000)) : '时间待定'; }
function countdown(seconds) {
  if (!seconds) return '待定';
  const difference = seconds * 1000 - Date.now(); if (difference <= 0) return '即将开始';
  const days = Math.floor(difference / 86400000), hours = Math.floor(difference / 3600000), minutes = Math.floor(difference / 60000);
  if (days > 0) return `${days} 天后`; if (hours > 0) return `${hours} 小时后`; return `${Math.max(1, minutes)} 分钟后`;
}
function emptyState(title, description, command, actionLabel) {
  const node = element('div', 'empty-state'); node.append(element('span', 'empty-icon', '◇'), element('strong', '', title), element('p', '', description));
  if (command) node.append(actionButton(actionLabel, command)); return node;
}
function planCard(item, wrongProblemIds) {
  const problem = item.problem, key = registerProblem(problem);
  const card = element('article', 'plan-card');
  const open = element('button', 'problem-card'); open.type = 'button'; open.dataset.problem = key;
  const top = element('span', 'problem-topline'); top.append(element('span', 'problem-id', `${problem.contestId}${problem.index}`), element('span', 'rating-pill', `Rating ${text(problem.rating)}`));
  open.append(top, element('strong', 'problem-name', problem.name), element('span', 'problem-reason', item.reason || '适合当前训练计划'));
  const tags = element('span', 'tag-row'); (item.weakTags?.length ? item.weakTags : problem.tags).slice(0, 4).forEach(tag => tags.append(element('span', 'tag', tag))); open.append(tags);
  const meta = element('div', 'plan-meta', `${item.scheduledDate || '今天'} · 待训练`);
  const actions = element('div', 'plan-actions');
  const alreadyWrong = wrongProblemIds.has(key);
  const incomplete = element('button', 'text-button', alreadyWrong ? '已在错题单' : '未完成');
  incomplete.dataset.markIncomplete = key; incomplete.disabled = alreadyWrong;
  const replace = element('button', 'text-button', '换一题'); replace.dataset.replaceRecommendation = key;
  actions.append(incomplete, replace);
  card.append(open, meta, actions); return card;
}
function renderRecommendations() {
  const container = byId('recommendation-list'), recommendations = dashboardState?.recommendations, plan = dashboardState?.plan;
  container.replaceChildren(); byId('rating-range').textContent = dashboardState ? `当前 Rating ${dashboardState.ratingRange}` : '—';
  byId('ai-recommendation').checked = Boolean(dashboardState?.aiRecommendationEnabled);
  const goalInput = byId('recommendation-goal'); if (document.activeElement !== goalInput) goalInput.value = dashboardState?.recommendationGoal || '';
  const source = recommendations?.mode === 'ai' ? `DeepSeek AI · ${recommendations.aiModel || '已校验重排'}` : '基础算法';
  byId('recommendation-meta').textContent = recommendations ? `生成于 ${formatDate(recommendations.generatedAt)} · ${recommendations.handle} · CF Rating ${recommendations.rating} · ${source}${recommendations.goal ? ` · 目标：${recommendations.goal}` : ''}` : '先分层召回，再进行多样性选择与可选 AI 重排';
  const fallback = byId('recommendation-fallback'); fallback.hidden = !recommendations?.fallbackReason; fallback.textContent = recommendations?.fallbackReason ? `AI 未完成，本次使用基础算法：${recommendations.fallbackReason}` : '';
  if (!plan?.items?.length) { container.append(emptyState('还没有训练计划', '生成后分配到七天；无法写出 AC 时可加入错题单，也可单题替换。')); return; }
  const wrongProblemIds = new Set((dashboardState?.wrongProblems || []).map(item => `${item.problem.contestId}/${item.problem.index}`));
  plan.items.forEach(item => container.append(planCard(item, wrongProblemIds)));
}
function formatDay(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function renderWrongProblems() {
  const container = byId('wrong-list'), items = dashboardState?.wrongProblems || [];
  container.replaceChildren();
  byId('wrong-count').textContent = `${items.length} 题`;
  byId('stat-wrong-count').textContent = String(items.length);
  if (!items.length) { container.append(emptyState('错题单为空', '提交未 AC 或点击训练卡“未完成”后，题目会出现在这里。')); return; }
  const sourceLabels = { submission: '提交未 AC', manual: '手动未完成' };
  items.forEach(item => {
    const problem = item.problem, key = registerProblem(problem);
    const card = element('article', 'wrong-card');
    const open = element('button', 'problem-card'); open.type = 'button'; open.dataset.problem = key;
    const top = element('span', 'problem-topline'); top.append(element('span', 'problem-id', `${problem.contestId}${problem.index}`), element('span', 'rating-pill', `Rating ${text(problem.rating)}`));
    const sources = item.sources.map(source => sourceLabels[source]).join(' + ');
    const attempts = item.failedAttempts ? ` · ${item.failedAttempts} 次未 AC` : '';
    open.append(top, element('strong', 'problem-name', problem.name), element('span', 'problem-reason', `${sources}${attempts} · 进入错题单 ${formatDay(item.addedAt)}`));
    const tags = element('span', 'tag-row'); problem.tags.slice(0, 4).forEach(tag => tags.append(element('span', 'tag', tag))); open.append(tags);
    const cooling = item.availableAt > Date.now();
    const status = cooling ? `推荐冷却至 ${formatDay(item.availableAt)}` : '冷却已结束 · 可参与推荐';
    card.append(open, element('div', `wrong-status ${cooling ? 'cooling' : 'ready'}`, status));
    container.append(card);
  });
}
const contestPhaseLabels = { BEFORE: '未开赛', CODING: '进行中', PENDING_SYSTEM_TEST: '等待系统评测', SYSTEM_TEST: '系统评测中', FINISHED: '已结束' };
function contestActionButton(label, action, contestId, disabled = false) {
  const button = element('button', 'secondary compact', label); button.dataset.contestAction = action; button.dataset.contestId = String(contestId); button.disabled = disabled; if (disabled) button.dataset.permanentDisabled = 'true'; return button;
}
function contestCard(contest) {
  const card = element('article', 'contest-card');
  const open = element('button', 'contest-open'); open.type = 'button'; open.dataset.contest = String(contest.id);
  const heading = element('span', 'contest-heading'); heading.append(element('span', 'contest-date', formatContestTime(contest.startTimeSeconds)), element('span', 'countdown', contest.phase === 'BEFORE' ? countdown(contest.startTimeSeconds) : contestPhaseLabels[contest.phase] || contest.phase));
  open.append(heading, element('strong', 'contest-name', `#${contest.id} · ${contest.name}`), element('span', 'contest-duration', `${Math.round(contest.durationSeconds / 60)} 分钟 · ${contest.type}`));
  const actions = element('div', 'contest-actions');
  const registrations = dashboardState?.contestRegistrations || [];
  const registration = mode => registrations.find(item => item.contestId === contest.id && item.handle === dashboardState.handle && item.mode === mode && (mode !== 'virtual' || item.verified));
  const registered = mode => Boolean(registration(mode));
  const regularLabel = registration('regular')?.rated === false ? '已打星报名' : registration('regular')?.rated === true ? '已计分报名' : '已正式报名';
  if (contest.phase === 'BEFORE') actions.append(contestActionButton(registered('regular') ? regularLabel : '报名真实比赛', 'register', contest.id, registered('regular')));
  if (contest.phase === 'CODING') actions.append(contestActionButton('进入真实比赛', 'live', contest.id));
  if (contest.phase === 'FINISHED') actions.append(contestActionButton(registered('virtual') ? '已参加官网虚拟赛' : '开始官网虚拟赛', 'virtual', contest.id, registered('virtual')));
  card.append(open, actions); return card;
}
function renderContests() {
  const container = byId('contest-list'); container.replaceChildren();
  if (!dashboardState?.contests?.length) { container.append(emptyState(dashboardState?.contestsError ? '比赛加载失败' : '暂无比赛', dashboardState?.contestsError || '可稍后手动刷新。', 'refreshContests', '重新加载')); return; }
  dashboardState.contests.forEach(contest => container.append(contestCard(contest)));
}
function signedRating(value) { const rounded = Math.round((value || 0) * 10) / 10; return `${rounded > 0 ? '+' : ''}${rounded}`; }
function abilityTier(rating) { return rating < 1200 ? 'newbie' : rating < 1400 ? 'pupil' : rating < 1600 ? 'specialist' : rating < 1900 ? 'expert' : rating < 2100 ? 'candidate-master' : rating < 2400 ? 'master' : 'grandmaster'; }
function renderRatingEvents(events) {
  const details = byId('rating-history'), container = byId('rating-event-list'); container.replaceChildren(); details.hidden = !events.length;
  events.forEach(event => {
    const row = element('article', 'rating-event'), problem = event.problem, key = registerProblem(problem);
    const link = element('button', 'rating-event-problem', `${problem.contestId}${problem.index} · ${problem.name}`); link.dataset.problem = key;
    const outcome = element('span', `rating-event-outcome ${event.accepted ? 'accepted' : 'failed'}`, `${event.accepted ? 'AC' : `未 AC · ${event.failureCategory || 'wrong'}`} · WA ${event.wrong} · Rating ${problem.rating}`);
    const changes = element('div', 'rating-event-changes');
    event.changes.forEach(change => { const item = element('span', `rating-change ${change.delta > 0 ? 'positive' : change.delta < 0 ? 'negative' : ''}`, `${change.tag} ${signedRating(change.delta)}`); item.title = `${Math.round(change.before)} → ${Math.round(change.after)}`; changes.append(item); });
    row.append(link, outcome, changes, element('time', 'rating-event-time', formatDate(event.eventTime * 1000))); container.append(row);
  });
}
function renderAbilities() {
  const container = byId('ability-list'), profile = dashboardState?.profile, stats = profile?.stats || []; container.replaceChildren();
  byId('ability-total').textContent = `总评 ${profile?.rating == null ? '—' : Math.round(profile.rating)}`;
  byId('ability-summary').textContent = profile ? `v${profile.version} · ${profile.problemCount} 题 · 半衰期 ${profile.halfLifeDays || '关闭'} 天 · CE ${profile.quality?.compilationErrors || 0} · TLE/MLE ${profile.quality?.resourceFailures || 0} · RE ${profile.quality?.runtimeFailures || 0}` : '刷新后按完整评测结果计算';
  renderRatingEvents(profile?.recentEvents || []);
  if (!stats.length) { container.append(emptyState('暂无能力画像', '刷新后生成。', 'refreshAbilities', '分析提交记录')); return; }
  stats.forEach(stat => {
    const card = element('article', 'ability-card'), header = element('div', 'ability-header'); header.append(element('strong', 'ability-tag', stat.tag), element('span', `ability-score tier-${abilityTier(stat.rating)}`, Math.round(stat.rating)));
    const progress = element('progress', 'ability-progress'); progress.max = 3500; progress.value = stat.rating;
    const impact = element('div', 'ability-impact'); impact.append(element('span', '', `权重 ${(stat.weight * 100).toFixed(1)}%`), element('span', 'ability-contribution', `组成 ${Math.round(stat.contribution)}`), element('span', `ability-last-change ${stat.lastChange < 0 ? 'negative' : 'positive'}`, `最近 ${signedRating(stat.lastChange)}`));
    const details = element('div', 'ability-details'); details.append(element('span', '', `有效题量 ${stat.effectiveProblems.toFixed(1)}`), element('span', '', `AC ${stat.accepted}`), element('span', '', `尝试 ${stat.attempted}`), element('span', '', `WA ${stat.wrong}`));
    card.append(header, progress, impact, details); container.append(card);
  });
}
function heatmapDate(date, full = true) { return new Intl.DateTimeFormat('zh-CN', full ? { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' } : { month: '2-digit', day: '2-digit' }).format(new Date(`${date}T12:00:00`)); }
function heatmapPlaceholder(title, description, retry = false) { const node = element('div', 'heatmap-message'); node.append(element('strong', '', title), element('p', '', description)); if (retry) { const button = element('button', 'secondary compact', '重新加载'); button.dataset.refreshHeatmaps = ''; node.append(button); } return node; }
function appendCalendarHeader(container, firstWeekday) { ['一', '二', '三', '四', '五', '六', '日'].forEach(day => container.append(element('span', 'heatmap-weekday', day))); for (let i = 0; i < firstWeekday; i++) container.append(element('span', 'heat-cell heat-blank')); }
function renderActivityCalendar(container, days) { appendCalendarHeader(container, days[0].weekday); days.forEach(day => { const cell = element('div', `heat-cell activity-cell level-${day.activityLevel}`, day.dayOfMonth); cell.title = `${heatmapDate(day.date)} · AC ${day.count}`; container.append(cell); }); }
function renderRatingCalendar(container, days) { appendCalendarHeader(container, days[0].weekday); days.forEach(day => { const tier = day.ratingTier && /^[a-z-]+$/.test(day.ratingTier) ? ` rating-${day.ratingTier}` : ''; const clickable = day.maxProblem && Number.isInteger(day.maxProblem.contestId); const cell = element(clickable ? 'button' : 'div', `heat-cell rating-cell${tier}${day.count > 0 && day.maxRating === null ? ' rating-unrated' : ''}`, day.dayOfMonth); if (clickable) cell.dataset.problem = registerProblem(day.maxProblem); cell.title = `${heatmapDate(day.date)} · AC ${day.count} · 最高 ${text(day.maxRating)}`; container.append(cell); }); }
function renderHeatmaps() {
  const stats = dashboardState?.heatmaps, loading = Boolean(dashboardState?.heatmapsLoading), error = dashboardState?.heatmapsError;
  byId('heatmap-refresh').disabled = loading; const activity = byId('activity-heatmap'), rating = byId('rating-heatmap'); activity.replaceChildren(); rating.replaceChildren();
  byId('activity-range').textContent = stats ? `${heatmapDate(stats.from, false)} – ${heatmapDate(stats.to, false)}` : ''; byId('rating-range-dates').textContent = stats ? `${heatmapDate(stats.from, false)} – ${heatmapDate(stats.to, false)}` : '';
  if (!stats) { const message = loading ? '正在统计…' : error || '等待加载'; activity.append(heatmapPlaceholder(loading ? '正在加载' : '暂无热力图', message, Boolean(error))); rating.append(heatmapPlaceholder(loading ? '正在加载' : '暂无热力图', message, Boolean(error))); return; }
  byId('heatmap-summary').textContent = `${heatmapDate(stats.from, false)} – ${heatmapDate(stats.to, false)} · 去重 AC ${stats.totalSolved} · 活跃 ${stats.activeDays} 天`; renderActivityCalendar(activity, stats.days); renderRatingCalendar(rating, stats.days);
}
function virtualRemaining(contest) { const seconds = Math.max(0, Math.floor((contest.endsAt - Date.now()) / 1000)); return `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`; }
function virtualPerformancePanel(contest) {
  const panel = element('section', 'performance-panel');
  const header = element('div', 'performance-header'); header.append(element('strong', '', '假如这是真实比赛'));
  const refresh = actionButton(performanceLoading ? '正在估算…' : '刷新赛况估算', 'refreshVirtualPerformance'); refresh.disabled = performanceLoading; header.append(refresh); panel.append(header);
  const performance = contest.performance;
  if (!performance) { panel.append(element('p', 'section-description', '读取虚拟赛提交、当场正式榜单和 Rating 变化，估算得分、排名与 Rating。')); return panel; }
  const grid = element('div', 'performance-grid');
  const add = (label, value, note) => { const item = element('div', 'performance-stat'); item.append(element('span', 'performance-label', label), element('strong', '', value)); if (note) item.append(element('span', 'performance-note', note)); grid.append(item); };
  add(performance.scoring === 'ICPC' ? '解题 / 罚时' : '估算得分', performance.scoring === 'ICPC' ? `${performance.solved} / ${performance.penalty}` : String(performance.score), `${performance.submissionCount} 次虚拟赛提交`);
  add('估算排名', `#${performance.rank} / ${performance.totalParticipants}`, performance.ratedRank ? `Rated 排名 #${performance.ratedRank}` : '对比当场正式选手');
  if (performance.ratingDelta !== undefined) add('预计 Rating 变化', `${performance.ratingDelta >= 0 ? '+' : ''}${performance.ratingDelta}`, `${performance.ratingBefore} → ${performance.ratingAfter} · 期望名次 ${performance.expectedRank}`);
  else add('预计 Rating 变化', '—', performance.ratingNote || '该场无 Rating 数据');
  panel.append(grid);
  const notes = ['按该场正式选手最终榜单与公开 Rating 算法估算，不是 Codeforces 官方排名或 Rating。'];
  if (performance.scoreEstimated) notes.push('部分题目缺少实际积分，得分包含时间衰减估算。');
  notes.push(`计算于 ${formatDate(performance.calculatedAt)}。`); panel.append(element('p', 'performance-disclaimer', notes.join(' ')));
  return panel;
}
function officialPerformancePanel(contestId, performance, loading, error) {
  const panel = element('section', 'performance-panel official-performance');
  const header = element('div', 'performance-header'); header.append(element('strong', '', '实时赛况'));
  const refresh = element('button', 'secondary compact', loading ? '正在更新…' : '刷新赛况'); refresh.dataset.refreshOfficialPerformance = String(contestId); refresh.disabled = loading; header.append(refresh); panel.append(header);
  if (!performance) {
    panel.append(element('p', 'section-description', loading ? '正在读取实时榜单和参赛者 Rating…' : error || '读取实时榜单后显示得分、排名和 Rating 预测。'));
    return panel;
  }
  const grid = element('div', 'performance-grid');
  const add = (label, value, note) => { const item = element('div', 'performance-stat'); item.append(element('span', 'performance-label', label), element('strong', '', value)); if (note) item.append(element('span', 'performance-note', note)); grid.append(item); };
  add(performance.scoring === 'ICPC' ? '当前解题 / 罚时' : '当前得分', performance.scoring === 'ICPC' ? `${performance.solved} / ${performance.penalty}` : String(performance.score), `${performance.submissionCount} 次正式比赛提交`);
  add('实时排名', `#${performance.rank} / ${performance.totalParticipants}`, performance.ratedRank ? `Rated 估算 #${performance.ratedRank}` : '正式榜单 · 不含 unofficial');
  add('预测 Rating 变化', performance.ratingDelta === undefined ? '—' : `${performance.ratingDelta >= 0 ? '+' : ''}${performance.ratingDelta}`, performance.ratingDelta === undefined ? performance.ratingNote : `${performance.ratingBefore} → ${performance.ratingAfter} · 期望名次 ${performance.expectedRank ?? '—'}`);
  panel.append(grid);
  const notes = [performance.ratingNote || '实时预测不是 Codeforces 官方结果。'];
  if (performance.scoreEstimated) notes.push('部分题目得分包含估算。');
  if (error) notes.push(`本次更新失败，保留旧结果：${error}`);
  notes.push(`更新于 ${formatDate(performance.calculatedAt)}。`);
  panel.append(element('p', 'performance-disclaimer', notes.join(' ')));
  return panel;
}
function renderOfficialContests() {
  const container = byId('official-contests'), items = dashboardState?.officialContests || [], statuses = dashboardState?.officialProblemStatuses || {};
  container.replaceChildren();
  if (!items.length) return;
  const heading = element('div', 'official-contests-heading');
  heading.append(element('strong', '', '我的正式比赛'), element('span', '', `${items.length} 场`));
  container.append(heading);
  items.forEach(({ contest, rated, problems = [], error = '', loading = false, performance }) => {
    const card = element('article', 'official-contest');
    const header = element('div', 'official-contest-header');
    const registrationLabel = rated === false ? '打星报名' : rated === true ? '计分报名' : '正式报名';
    const status = contest.phase === 'BEFORE' ? `${registrationLabel} · ${formatContestTime(contest.startTimeSeconds)}` : `${contestPhaseLabels[contest.phase] || contest.phase} · ${registrationLabel}`;
    header.append(element('strong', '', `#${contest.id} · ${contest.name}`), element('span', 'official-contest-status', status));
    card.append(header);
    if (contest.phase === 'CODING') card.append(officialPerformancePanel(contest.id, performance, loading, error));
    if (contest.phase === 'BEFORE') card.append(element('p', 'section-description', '已报名，开赛后题面解锁时自动显示题目。'));
    else if (loading && !problems.length) card.append(element('p', 'section-description', '正在加载比赛题目…'));
    else if (error && !problems.length) card.append(element('p', 'official-contest-error', `题目加载失败：${error} 可刷新近期比赛后重试。`));
    if (problems.length) {
      const list = element('div', 'official-problem-list');
      problems.forEach(problem => {
        const id = registerProblem(problem), status = statuses[id], button = element('button', `official-problem${status ? ` ${status}` : ''}`);
        button.dataset.problem = id;
        if (contest.phase === 'CODING') button.dataset.officialLive = 'true';
        button.append(element('strong', '', `${problem.contestId}${problem.index}`), element('span', '', problem.name));
        if (status) button.append(element('span', 'official-problem-result', status === 'solved' ? 'AC' : '未通过'));
        list.append(button);
      });
      card.append(list);
    }
    if (error && problems.length) card.append(element('p', 'official-contest-error', `题目可能不是最新：${error}`));
    container.append(card);
  });
}
function renderVirtualContest() {
  const container = byId('virtual-content'), contest = dashboardState?.virtualContest, statuses = dashboardState?.officialProblemStatuses || {}; container.replaceChildren();
  if (!contest) { container.append(element('p', 'section-description active-contest-empty', '搜索并选择比赛，或用当前训练题创建 30～360 分钟的本地模拟赛。')); return; }
  const mode = contest.mode || 'custom', running = contest.status === 'running' && Date.now() < contest.endsAt;
  const modeLabel = mode === 'live' ? '真实比赛 · 可能影响 Rating' : mode === 'virtual' ? 'Codeforces 官网虚拟赛 · 不影响 Rating' : '本地训练题模拟赛';
  const summary = element('div', 'virtual-summary');
  const status = element('div', 'active-contest-status'); status.append(element('span', 'contest-mode', `${modeLabel}${contest.contestName ? ` · ${contest.contestName}` : ''}`), element('strong', '', running ? `剩余 ${virtualRemaining(contest)}` : '比赛已结束'));
  summary.append(status, element('span', '', `已完成 ${contest.completedIds.length}/${contest.problems.length}`), actionButton('同步提交结果', 'refreshContestSubmissions')); container.append(summary);
  if (mode === 'virtual') container.append(virtualPerformancePanel(contest));
  contest.problems.forEach(problem => {
    const id = registerProblem(problem), unlocked = contest.unlockedIds.includes(id), completed = contest.completedIds.includes(id), submissionStatus = statuses[id];
    const row = element('div', `virtual-problem${submissionStatus ? ` ${submissionStatus}` : ''}`); const open = element('button', 'text-button', `${problem.contestId}${problem.index} · ${problem.name}`); open.dataset.problem = id; open.disabled = !unlocked;
    row.append(open, element('span', 'virtual-problem-result', submissionStatus === 'solved' ? 'AC' : submissionStatus === 'failed' ? '未通过' : completed ? '已完成' : unlocked ? '已解锁' : '未解锁'));
    if (running && unlocked && !completed) { const done = element('button', 'text-button', '标记完成'); done.dataset.virtualAction = 'complete'; done.dataset.virtualId = id; row.append(done); } container.append(row);
  });
  if (running && mode === 'custom') { const actions = element('div', 'button-row'); const next = element('button', 'secondary compact', '解锁下一题'); next.dataset.virtualAction = 'next'; const finish = element('button', 'text-button danger', '结束并生成补题清单'); finish.dataset.virtualAction = 'finish'; actions.append(next, finish); container.append(actions); }
  else if (!running) container.append(element('p', 'section-description', '未完成的题目可继续打开训练；官网比赛计时不受本地状态影响。'));
}
function renderState() {
  if (!dashboardState) return; const recommendations = dashboardState.recommendations, profile = dashboardState.profile, nextContest = dashboardState.contests?.[0];
  byId('handle-label').textContent = dashboardState.handle || '设置 Handle'; byId('connection-label').textContent = dashboardState.browserConnected ? '浏览器已连接' : '浏览器未连接'; byId('connection-dot').classList.toggle('connected', dashboardState.browserConnected);
  byId('stat-rating').textContent = profile?.rating == null ? '—' : Math.round(profile.rating); byId('stat-handle').textContent = profile?.handle || dashboardState.handle || '刷新能力画像后生成';
  byId('stat-tags').textContent = String(profile?.stats?.length || 0);
  byId('stat-contest').textContent = nextContest ? countdown(nextContest.startTimeSeconds) : '—'; byId('stat-contest-name').textContent = nextContest?.name || '暂无比赛信息';
  const offline = byId('offline-notice'); offline.hidden = !dashboardState.offlineNotice; offline.textContent = dashboardState.offlineNotice || '';
  renderRecommendations(); renderWrongProblems(); renderContests(); renderAbilities(); renderHeatmaps(); renderOfficialContests(); renderVirtualContest();
}
function renderSearchResults(message) {
  if (message.requestId !== searchSequence) return; const container = byId('search-results'); container.hidden = false; container.replaceChildren();
  container.append(element('strong', '', `找到 ${message.total} 道题，显示前 ${message.items.length} 道`)); if (!message.items.length) { container.append(emptyState('没有匹配题目', '尝试减少关键词。')); return; }
  const grid = element('div', 'search-result-grid'); message.items.forEach(problem => { const key = registerProblem(problem), button = element('button', 'search-result'); button.dataset.problem = key; button.append(element('strong', '', `${problem.contestId}${problem.index} · ${problem.name}`), element('span', 'rating-pill', `Rating ${text(problem.rating)}`)); grid.append(button); }); container.append(grid);
}
function renderContestSearchResults(message) {
  if (message.requestId !== contestSearchSequence) return;
  const container = byId('contest-search-results'); container.hidden = false; container.replaceChildren();
  container.append(element('strong', '', `找到 ${message.total} 场比赛，显示前 ${message.items.length} 场`));
  if (!message.items.length) { container.append(emptyState('没有匹配比赛', '尝试比赛 ID、Div. 1、Div. 2 或切换阶段。')); return; }
  const grid = element('div', 'contest-search-grid'); message.items.forEach(contest => grid.append(contestCard(contest))); container.append(grid);
}
byId('search-form').addEventListener('submit', event => { event.preventDefault(); searchSequence += 1; byId('search-results').hidden = false; vscode.postMessage({ type: 'search', requestId: searchSequence, query: byId('search-query').value, minRating: byId('min-rating').value, maxRating: byId('max-rating').value }); });
byId('contest-search-form').addEventListener('submit', event => { event.preventDefault(); contestSearchSequence += 1; byId('contest-search-results').hidden = false; vscode.postMessage({ type: 'searchContests', requestId: contestSearchSequence, query: byId('contest-search-query').value, phase: byId('contest-search-phase').value }); });
document.addEventListener('click', event => {
  const target = event.target.closest('button'); if (!target) return;
  if (target.dataset.command) { target.disabled = true; if (target.dataset.command === 'refreshVirtualPerformance') performanceLoading = true; vscode.postMessage({ type: 'command', command: target.dataset.command }); return; }
  if (target.hasAttribute('data-refresh-recommendations')) { document.querySelectorAll('[data-refresh-recommendations]').forEach(button => button.disabled = true); vscode.postMessage({ type: 'refreshRecommendations', goal: byId('recommendation-goal').value, useAI: byId('ai-recommendation').checked }); return; }
  if (target.hasAttribute('data-refresh-heatmaps')) { target.disabled = true; vscode.postMessage({ type: 'refreshHeatmaps' }); return; }
  if (target.dataset.markIncomplete) { target.disabled = true; vscode.postMessage({ type: 'markIncomplete', id: target.dataset.markIncomplete }); return; }
  if (target.dataset.replaceRecommendation) { target.disabled = true; vscode.postMessage({ type: 'replaceRecommendation', id: target.dataset.replaceRecommendation }); return; }
  if (target.dataset.virtualAction) { vscode.postMessage({ type: 'virtualAction', action: target.dataset.virtualAction, id: target.dataset.virtualId }); return; }
  if (target.dataset.refreshOfficialPerformance) { target.disabled = true; vscode.postMessage({ type: 'refreshOfficialPerformance', contestId: Number(target.dataset.refreshOfficialPerformance) }); return; }
  if (target.dataset.contestAction) { target.disabled = true; vscode.postMessage({ type: 'contestAction', action: target.dataset.contestAction, contestId: Number(target.dataset.contestId) }); return; }
  if (target.dataset.problem) { const problem = problemRegistry.get(target.dataset.problem); if (problem) vscode.postMessage({ type: 'openProblem', problem, officialLive: target.dataset.officialLive === 'true' }); return; }
  if (target.dataset.contest) vscode.postMessage({ type: 'openContest', contestId: Number(target.dataset.contest) });
});
window.addEventListener('message', event => {
  const message = event.data;
  if (message.type === 'state') { dashboardState = message.state; document.querySelectorAll('[data-command], [data-refresh-recommendations]').forEach(button => { button.disabled = false; button.classList.remove('is-busy'); }); renderState(); }
  if (message.type === 'commandFinished') { if (message.command === 'refreshVirtualPerformance') performanceLoading = false; document.querySelectorAll('[data-command], [data-refresh-recommendations], [data-contest-action]').forEach(button => { if (!button.dataset.permanentDisabled) button.disabled = false; }); }
  if (message.type === 'searchResults') renderSearchResults(message);
  if (message.type === 'contestSearchResults') renderContestSearchResults(message);
  if (message.type === 'searchError' && message.requestId === searchSequence) { const container = byId('search-results'); container.replaceChildren(emptyState('搜索失败', message.message)); }
  if (message.type === 'contestSearchError' && message.requestId === contestSearchSequence) { const container = byId('contest-search-results'); container.replaceChildren(emptyState('比赛搜索失败', message.message)); }
});
setInterval(() => { if (dashboardState) { renderContests(); renderVirtualContest(); } }, 1000);
vscode.postMessage({ type: 'ready' });
