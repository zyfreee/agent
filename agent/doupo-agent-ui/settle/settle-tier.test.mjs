/**
 * 四档判定强度（简单 / 普通 / 困难 / 地狱）的规则形状与闸门差异。
 * 口径来自用户 m13556：简单只推进不考核，地狱全严格，中间两档依次递增；
 * 数值不做严格把控（因为账本还没有 hp/douqi/reputation）。
 */
import assert from 'node:assert/strict';
import {
    SETTLE_TIERS, SETTLE_TIER_LABELS, SETTLE_TIER_RULES,
    normalizeSettleTier, settleTierRules,
} from './settle-tier.js';
import { SETTLE_TIER_DC, SETTLE_DIFFICULTY_DC, applySettleDice } from './settle-difficulty.js';
import { buildSettleState, parseSettleResult, reviewSettleEffects } from './settle-adjudicate.js';

let cases = 0;
const test = (name, fn) => { fn(); cases += 1; };

const state = () => ({
    player: { realm: '斗者三星', gold: 120 },
    inventory: [{ id: 'b1', name: '回气丹', category: '丹药', count: 2 }],
});
const gold = (value, extra = {}) => ({ targetId: 'player', field: 'gold', type: 'add', value, allowNegative: value < 0, reason: '明确金币收支', ...extra });
const item = (value, extra = {}) => ({ targetId: 'player', field: 'items', type: 'remove', value, itemId: 'b1', name: '回气丹', category: '丹药', reason: '服用库存中的回气丹', ...extra });
const realm = value => ({ targetId: 'player', field: 'realm', type: 'set', value, reason: '运功修炼' });
const action = (id = 'a1', evidence = '付十金币', extra = {}) => ({ id, category: 'general', evidence, dependsOn: [], status: 'success', outcome: '支付十金币', consequences: [], effects: [gold(-10)], ...extra });
const parsed = actions => parseSettleResult(JSON.stringify({ version: 2, actions, note: '本轮判定' }));
const review = (actions, options = {}) => reviewSettleEffects(
    parsed(actions),
    options.state ?? state(),
    { input: options.input ?? actions.map(entry => entry.evidence).join('，'), ...options },
);

test('four tiers exist with stable ids and Chinese labels', () => {
    assert.deepEqual(SETTLE_TIERS, ['easy', 'normal', 'hard', 'hell']);
    assert.deepEqual(SETTLE_TIER_LABELS, { easy: '简单', normal: '普通', hard: '困难', hell: '地狱' });
    for (const tier of SETTLE_TIERS) {
        const rules = SETTLE_TIER_RULES[tier];
        assert.equal(rules.tier, tier);
        assert.equal(rules.label, SETTLE_TIER_LABELS[tier]);
        assert.equal(typeof rules.summary, 'string');
        assert.ok(rules.summary.length > 0);
    }
});

test('unknown or missing tier falls back to normal', () => {
    for (const value of [undefined, null, '', 'easyy', 0, {}, []]) {
        assert.equal(normalizeSettleTier(value), 'normal', String(value));
        assert.equal(settleTierRules(value).tier, 'normal', String(value));
    }
    for (const tier of SETTLE_TIERS) assert.equal(normalizeSettleTier(tier), tier);
    // 大小写和首尾空格宽容处理（设置面板/手改配置都可能带）。
    assert.equal(normalizeSettleTier(' EASY '), 'easy');
    assert.equal(normalizeSettleTier('Hell'), 'hell');
});

test('easy never rolls dice and never blocks an action', () => {
    const rules = settleTierRules('easy');
    assert.equal(rules.dice, false);
    assert.equal(rules.evidence, 'skip');
    assert.equal(rules.precision, 'ignore');
    for (const gate of ['dependencies', 'category', 'uniqueIds', 'overlap', 'noneWithEffects', 'unexecutedWithEffects', 'narrativeMismatch', 'duplicateEffects', 'magnitude', 'requireCost']) {
        assert.equal(rules[gate], false, gate);
    }
    // 证据对不上、数值乱写、成功文案里塞精确数值——简单档都放行。
    const result = review([action('a1', '原文里没有这句', { category: 'alchemy', outcome: '生命恢复20点', effects: [realm('斗者四星')] })], { tier: 'easy', input: '完全不相干的一行字' });
    assert.equal(result.actions[0].approved, true);
});

test('normal only checks plausibility: no magnitude caps, no precision block', () => {
    const rules = settleTierRules('normal');
    assert.equal(rules.dice, true);
    assert.equal(rules.precision, 'downgrade');
    assert.equal(rules.magnitude, false);
    assert.equal(rules.numeric, 'downgrade');
    // 缺账本的 hp 数值：降级成文字后果，行动通过。
    const result = review([action('a1', '交手', { category: 'combat', outcome: '赢下这一场', effects: [{ targetId: 'player', field: 'hp', type: 'add', value: -10, allowNegative: true, reason: '交手' }] })], { tier: 'normal' });
    assert.equal(result.actions[0].approved, true);
    assert.equal(result.effects.length, 0);
    assert.ok(result.actions[0].consequences.some(text => text.includes('仅作文字后果')));
    // 结构错（未知物品 ID）仍然拦——账本是准的，不能凭空造物品。
    const broken = review([action('a1', '服药', { effects: [item(1, { itemId: 'nope' })] })], { tier: 'normal' });
    assert.equal(broken.actions[0].approved, false);
});

test('hard blocks precision prose and caps magnitudes, hell is stricter still', () => {
    const hard = settleTierRules('hard');
    assert.equal(hard.precision, 'block');
    assert.equal(hard.magnitude, true);
    assert.equal(hard.structural, 'block');
    assert.equal(hard.requireCost, false);

    const hell = settleTierRules('hell');
    assert.equal(hell.evidence, 'require-unique');
    assert.equal(hell.requireCost, true);
    assert.equal(hell.maxEffects, 8);
    assert.equal(hell.dc, 'hell');
    assert.ok(hell.maxEffects < hard.maxEffects, '地狱档单行动效果更少');

    // 精确数值文案：普通放行，困难拦。
    const precise = () => [action('a1', '服药', { category: 'alchemy', outcome: '生命恢复20点', effects: [] })];
    assert.equal(review(precise(), { tier: 'normal' }).actions[0].approved, true);
    assert.equal(review(precise(), { tier: 'hard' }).actions[0].approved, false);
    assert.equal(review(precise(), { tier: 'hell' }).actions[0].approved, false);
});

test('hell requires an exclusive evidence span and a written cost', () => {
    // 两个行动共用同一段证据、但结算的是不同字段（不触发「同类效果重复领取」）：
    // 普通档按顺序分配区间，两个都能过；地狱档要求独占，第二个被拦。
    const shared = () => [
        action('a1', '我打工', { effects: [gold(10)], outcome: '拿到十金币' }),
        action('a2', '我打工', { effects: [item(1)], outcome: '顺手取回一颗回气丹' }),
    ];
    const normal = review(shared(), { tier: 'normal', input: '我打工' });
    assert.equal(normal.actions.filter(entry => entry.approved).length, 2, '普通档共用句子放行');
    const hell = review(shared(), { tier: 'hell', input: '我打工' });
    assert.equal(hell.actions.filter(entry => entry.approved).length, 1, '地狱档第二个行动被拦');
    assert.ok(hell.actions[1].blockedReason.includes('独占'), '拒绝理由点明独占要求');

    // 失败 / 部分成功必须写代价。
    const noCost = () => [action('a1', '闯阵', { status: 'failure', outcome: '闯阵失败', consequences: [], effects: [] })];
    assert.equal(review(noCost(), { tier: 'hard' }).actions[0].approved, true);
    assert.equal(review(noCost(), { tier: 'hell' }).actions[0].approved, false);
    const withCost = () => [action('a1', '闯阵', { status: 'failure', outcome: '闯阵失败', consequences: ['左臂被阵纹割伤，气息乱了半刻'], effects: [] })];
    assert.equal(review(withCost(), { tier: 'hell' }).actions[0].approved, true);
});

test('hell raises the difficulty table, easy/normal/hard keep the old one', () => {
    assert.deepEqual(SETTLE_TIER_DC.hard, SETTLE_DIFFICULTY_DC);
    assert.equal(SETTLE_TIER_DC.easy, undefined);
    assert.equal(SETTLE_TIER_DC.normal, undefined);
    for (const key of Object.keys(SETTLE_DIFFICULTY_DC)) {
        assert.ok(SETTLE_TIER_DC.hell[key] > SETTLE_DIFFICULTY_DC[key], `${key} 地狱阈更高`);
    }
    // 掷骰走 hell 表：同一点数在旧表能过、在新表过不去。
    // applySettleDice 返回 { actions, rolled, overridden, oracle }，取 .actions 读。
    const fixed = () => 0.5; // d20 = 11
    const sample = () => [action('a1', '交手', { difficulty: 'desperate', status: 'success', outcome: '赢', effects: [] })];
    const old = applySettleDice(sample(), { rng: fixed });
    const raised = applySettleDice(sample(), { rng: fixed, dcTable: SETTLE_TIER_DC.hell });
    assert.equal(old.actions[0].dice.dc, SETTLE_DIFFICULTY_DC.desperate, '旧表 DC 15');
    assert.equal(raised.actions[0].dice.dc, SETTLE_TIER_DC.hell.desperate, '地狱表 DC 17');
    assert.notEqual(old.actions[0].dice.status, 'failure', '旧表 11+0 对 15 是 partial');
    assert.equal(raised.actions[0].dice.status, 'failure', '地狱表 11+0 对 17 直接失败');
});

test('tier defaults to normal when the caller omits it', () => {
    const precise = [action('a1', '服药', { category: 'alchemy', outcome: '生命恢复20点', effects: [] })];
    assert.equal(review(precise).actions[0].approved, true, '不传 tier 走普通档');
});

console.log(`settle tier tests passed (${cases} cases)`);
