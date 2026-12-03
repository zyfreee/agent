// A read-only view over existing audit metadata. Never inspects prompts or model output.
const MODULES = Object.freeze([
    { id: 'facts', title: '原著设定', setting: 'setting.enabled', stage: 'facts-query' },
    { id: 'action', title: '行动结算', setting: 'enableActionResolution', stage: 'action-resolve' },
    { id: 'memory', title: '记忆', setting: 'enableMemoryLedger' },
    { id: 'world', title: '世界运转', setting: 'world.eventEnabled', stage: 'world-advance' },
    { id: 'plot', title: '剧情账本', setting: 'plot.enabled' },
    { id: 'npc', title: 'NPC 决策', setting: 'enableNpcAutonomy' },
    { id: 'self', title: '纳戒', setting: 'enableSelfLedger' },
    { id: 'impact', title: '世界影响', setting: 'enablePlayerImpact' },
    { id: 'sandbox', title: '开放世界', setting: 'enableSandboxMode', stage: 'sandbox-advance' },
    { id: 'llm', title: '模型与连接' },
]);

const STAGES = Object.freeze({
    stage_start: ['processing', '处理中', '模块已开始运行。'],
    stage_complete: ['completed', '已返回', '模块已返回结果，等待总控统一提交。'],
    stage_failed: ['failed', '失败', '模块未正常返回。'],
    task_cancelled: ['waiting', '已停止', '本次执行已停止，结果不再采用。'],
});
const NPC_EVENTS = Object.freeze({
    npc_plan_reassessment_requested: ['waiting', '等待重新决策', '已发现计划障碍，等待重新决策。'],
    npc_plan_reassessment_duplicate: ['waiting', '已跳过重复请求', '同一障碍的重复决策请求已跳过。'],
    npc_plan_reassessment_blocked: ['failed', '重新决策受阻', '重新决策请求未通过检查。'],
    npc_plan_reassessment_cleared: ['completed', '障碍已解除', '计划障碍已解除，等待下一轮重新评估。'],
    npc_plan_candidates_invalidated: ['waiting', '候选已失效', '聊天历史发生变化，旧计划候选不再采用。'],
});
const FAILURE_REASONS = Object.freeze({
    timeout: '等待超时。', optional_timeout: '可选模块等待超时。',
    error: '执行出现错误，请检查运行反馈。', optional_error: '可选模块执行出现错误。',
    budget_exhausted: '运行预算已用完。',
});
const TASK_LABELS = Object.freeze({
    processing: '处理中', waiting_input: '等待补充', completed_saved: '已完成并保存',
    failed_unapplied: '失败，未生效', save_uncertain: '保存结果待核对',
});

// 三套经典配色 + 四套「新视觉」（一比一移植 ai_ui.html 视觉参考稿）。
// 旧主题 black/white/beige 与上一版临时名 comic-* 已退役：老存档按明暗就近迁移。
const THEMES = Object.freeze([
    'gilt', 'graphite', 'parchment',
    'qinglian', 'xuantie', 'guling', 'danta',
]);
const LEGACY_THEMES = new Map([
    ['black', 'gilt'], ['white', 'parchment'], ['beige', 'parchment'],
    ['comic-qinglian', 'qinglian'], ['comic-xuantie', 'xuantie'],
    ['comic-guling', 'guling'], ['comic-danta', 'danta'],
]);

export function normalizeTheme(theme) {
    if (LEGACY_THEMES.has(theme)) return LEGACY_THEMES.get(theme);
    return THEMES.includes(theme) ? theme : 'gilt';
}

/** Scope filtering is explicit: an unknown scope shows no cross-chat records. */
export function buildControlDashboard({ settings = {}, records = [], tasks = [], scope, injectionNote } = {}) {
    const matches = item => scope && item.sessionId === scope.sessionId && item.branchId === scope.branchId
        && Array.isArray(scope.taskIds) && scope.taskIds.includes(item.taskId);
    const scopedRecords = records.filter(matches);
    const task = tasks.filter(matches).at(-1);
    const readEnabled = module => {
        const keys = [module.setting, module.legacySetting].filter(Boolean);
        if (!keys.length) return null;
        for (const key of keys) {
            const value = key.split('.').reduce((object, part) => object?.[part], settings);
            if (value !== undefined) return value !== false;
        }
        return true;
    };
    // 剧情账本（剧情决定）是进阶版专属：完整版/简略版下运行时已关、设置卡也隐藏，模块行一并隐藏。
    // NPC 决策与其他功能一样挂行：计划重估等事件直接亮在这一行；简略版不开放该功能，行随版本隐藏。
    const advanced = settings.apiMode === 'advanced';
    const lite = settings.apiMode === 'lite';
    // v1.39：模型与连接这一行改成读「llm.apiPreset 绑了哪套方案」——手填连接字段（含
    // useSillyTavernConnection）已经删除，再拿它显示「独立连接」是骗人的。
    const llmPresetId = typeof settings.llm?.apiPreset === 'string' ? settings.llm.apiPreset : '';
    const llmPreset = llmPresetId && Array.isArray(settings.api?.presets)
        ? settings.api.presets.find(item => item?.id === llmPresetId)
        : null;
    const llmConfiguration = llmPreset
        ? `方案 · ${llmPreset.name || '未命名'}`
        : '跟随酒馆';
    const modules = MODULES.filter(module => (module.id !== 'plot' || advanced) && (module.id !== 'npc' || !lite)).map(module => {
        const enabled = readEnabled(module);
        const record = scopedRecords.filter(item => (module.stage && item.stage === module.stage && STAGES[item.event])
            || (module.id === 'npc' && NPC_EVENTS[item.event])).at(-1);
        const state = record && (module.id === 'npc' ? NPC_EVENTS[record.event] : STAGES[record.event]);
        const idleSummary = module.id === 'facts' && typeof injectionNote === 'string' && injectionNote.trim()
            ? injectionNote
            : module.id === 'llm' ? '本轮还没有发出模型请求。' : '当前会话暂无该功能的运行记录。';
        return {
            id: module.id, title: module.title,
            enabled,
            configuration: enabled === null ? llmConfiguration
                : enabled ? (settings.enabled === false ? '已开启 · 总控已暂停' : '已开启') : '已关闭',
            state: state?.[0] ?? 'idle', label: state?.[1] ?? '暂无记录',
            summary: state ? (record.event === 'stage_failed' ? FAILURE_REASONS[record.outcome] ?? state[2] : state[2]) : idleSummary,
            taskId: record?.taskId ?? null,
            timestamp: Number.isFinite(record?.timestamp) ? record.timestamp : null,
        };
    });
    return {
        enabled: settings.enabled !== false,
        taskLabel: task ? TASK_LABELS[task.status] ?? '状态待核对' : '暂无任务',
        taskId: task?.taskId ?? null,
        modules,
    };
}
