// 行动结算判定强度四档（用户 m13556 口径）：
//   简单 = 只做行动推进，不做考核和阻拦；
//   普通 = 只做合理性考核，数值不较真（账本里还没有 hp/斗气/名声这些可核对的数）；
//   困难 = 结构、证据、数值全查；
//   地狱 = 在困难之上再加严（证据必须独占、文字宣称精确值必须对上、失败必须有代价）。
// 四档是「判定强度」这一个维度，和 API 档位（简略/完整/进阶）正交：档位决定查多严，
// API 档位决定调几次模型。
//
// 数值口径（用户原话「对数值等等不做严格的把控，因为还没有数值支持考核」）：
//   self-runtime 的账本只有 realm / gold / items / 功法 / 技能 / 物品，
//   hp / douqi / reputation 根本没有当前值。所以任何档位都不许因为它们拒掉整个行动——
//   最多降级成「仅作文字后果」。gold / items / realm 有真账本，才谈得上核对。

export const SETTLE_TIERS = Object.freeze(['easy', 'normal', 'hard', 'hell']);
export const SETTLE_TIER_LABELS = Object.freeze({ easy: '简单', normal: '普通', hard: '困难', hell: '地狱' });

/**
 * 每档的闸门开关。字段含义：
 *   dice         是否掷骰裁定（简单档不掷，成败照模型报的）
 *   dc           用哪套难度阈：'hard' = SETTLE_DIFFICULTY_DC，'hell' = 各档 +2
 *   evidence     'skip' 不查 / 'require' 必须逐字在输入里 / 'require-unique' 还要独占区间
 *   dependencies 依赖只能引用前面已成功的行动
 *   category     类别必须合法
 *   uniqueIds    行动 id 必须唯一
 *   overlap      同一段原文不能重复领同一类效果
 *   noneWithEffects      无可结算类别不能带效果
 *   unexecutedWithEffects 未执行/条件不足不能带效果
 *   precision    文字里的精确数值：'ignore' 不查 / 'downgrade' 降成文字后果 / 'block' 拦行动
 *   narrativeMismatch 失败文案不能宣称成功
 *   duplicateEffects  同一行动不能有重复效果
 *   magnitude    单行动累计变化限幅
 *   numeric      hp/斗气/名声这类无账本数值：'downgrade' 降级 / 'strict' 也不许出现
 *   structural   物品 ID 不存在、境界非法这类结构错：'downgrade' 降级 / 'block' 拦
 *   requireCost  部分成功/失败必须带代价
 *   maxEffects   单行动效果条数上限
 */
export const SETTLE_TIER_RULES = Object.freeze({
    easy: Object.freeze({
        tier: 'easy', label: '简单', dc: 'hard', dice: false,
        evidence: 'skip', dependencies: false, category: false, uniqueIds: false,
        overlap: false, noneWithEffects: false, unexecutedWithEffects: false,
        precision: 'ignore', narrativeMismatch: false, duplicateEffects: false, magnitude: false,
        numeric: 'downgrade', structural: 'downgrade', requireCost: false, maxEffects: 12,
        summary: '只推进剧情：照模型给的结果走，不掷骰、不拦行动、不做数值入账。',
    }),
    normal: Object.freeze({
        tier: 'normal', label: '普通', dc: 'hard', dice: true,
        evidence: 'require', dependencies: true, category: true, uniqueIds: true,
        overlap: true, noneWithEffects: true, unexecutedWithEffects: true,
        precision: 'downgrade', narrativeMismatch: true, duplicateEffects: true, magnitude: false,
        numeric: 'downgrade', structural: 'block', requireCost: false, maxEffects: 12,
        summary: '只查合理性：证据、依赖、类别、成败文案是否自相矛盾；数值不较真，缺账本就记成文字后果。',
    }),
    hard: Object.freeze({
        tier: 'hard', label: '困难', dc: 'hard', dice: true,
        evidence: 'require', dependencies: true, category: true, uniqueIds: true,
        overlap: true, noneWithEffects: true, unexecutedWithEffects: true,
        precision: 'block', narrativeMismatch: true, duplicateEffects: true, magnitude: true,
        numeric: 'downgrade', structural: 'block', requireCost: false, maxEffects: 12,
        summary: '结构、证据、成败文案全查，账本有的金币物品境界按真实余额核对；无账本数值仍只作文字后果。',
    }),
    hell: Object.freeze({
        tier: 'hell', label: '地狱', dc: 'hell', dice: true,
        evidence: 'require-unique', dependencies: true, category: true, uniqueIds: true,
        overlap: true, noneWithEffects: true, unexecutedWithEffects: true,
        precision: 'block', narrativeMismatch: true, duplicateEffects: true, magnitude: true,
        numeric: 'downgrade', structural: 'block', requireCost: true, maxEffects: 8,
        summary: '在困难之上再加严：证据必须独占、部分成功与失败必须写代价、难度阈整体抬高、单行动效果更少。',
    }),
});

/** 只认四档枚举；缺省/写错按「普通」——用户要的默认口径是只查合理性。 */
export function normalizeSettleTier(value) {
    if (typeof value !== 'string') return 'normal';
    const key = value.trim().toLowerCase();
    return SETTLE_TIERS.includes(key) ? key : 'normal';
}

export function settleTierRules(value) {
    return SETTLE_TIER_RULES[normalizeSettleTier(value)];
}
