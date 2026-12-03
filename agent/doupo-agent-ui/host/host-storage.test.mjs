import assert from 'node:assert/strict';
import { createHostStorage, DEFAULT_SETTINGS } from '../host/host-storage.js';

const context = {
    extensionSettings: {},
    chatMetadata: {},
    saveSettingsDebouncedCalls: 0,
    saveMetadataCalls: 0,
    saveSettingsDebounced() { this.saveSettingsDebouncedCalls++; },
    async saveMetadata() { this.saveMetadataCalls++; },
};
const storage = createHostStorage({ getContext: () => context });
assert.deepEqual(storage.settings().value, DEFAULT_SETTINGS);
context.extensionSettings.doupo_agent_ui.showOrb = false;
assert.equal(storage.settings().value.showOrb, false);
assert.equal(storage.settings().value.llm.apiPreset, '');
assert.equal(storage.updateSettings({ llm: { apiPreset: 'p-test' }, enableWorldProgress: false }).value.llm.apiPreset, 'p-test');
// v1.39 用户口径「死值全删、一切读方案」：手填连接与全局采样字段不再有默认值，
// 连接/温度/上限只认 API设置方案，没绑就跟随酒馆（见 llm-client 的 fromPreset 分支）。
for (const dead of ['provider', 'baseUrl', 'apiKey', 'model', 'temperature', 'maxTokens', 'topP', 'presencePenalty', 'frequencyPenalty']) {
    assert.equal(storage.settings().value.llm[dead], undefined, `llm.${dead} 不该再有默认值`);
}
assert.equal(storage.settings().value.enableWorldProgress, false);
assert.equal((await storage.saveSettings()).status, 'saved');
assert.equal(context.saveSettingsDebouncedCalls, 1);
assert.equal((await storage.saveChatState({ stateVersion: 'v1', state: { hp: 10 } })).status, 'saved');
assert.deepEqual(storage.chatState().value, { stateVersion: 'v1', state: { hp: 10 } });
assert.equal(context.saveMetadataCalls, 1);
// 世界台账：独立于回合快照的聊天级存取；坏值拒绝写入。
assert.equal(storage.worldState().value, undefined);
assert.equal((await storage.saveWorldState({ clock: { day: 5 } })).status, 'saved');
assert.deepEqual(storage.worldState().value, { clock: { day: 5 } });
assert.equal((await storage.saveWorldState('junk')).status, 'rejected');
assert.equal((await storage.saveWorldState(null)).status, 'rejected');
// 世界影响库：和世界台账一样按聊天独立存一份，坏值拒绝写入。
assert.equal(storage.impactState().value, undefined);
assert.equal((await storage.saveImpactState({ day: 3, records: [] })).status, 'saved');
assert.deepEqual(storage.impactState().value, { day: 3, records: [] });
assert.equal((await storage.saveImpactState('junk')).status, 'rejected');
// 纳戒：同样按聊天独立存一份，坏值拒绝写入。
assert.equal(storage.selfState().value, undefined);
assert.equal((await storage.saveSelfState({ day: 5, realm: { realm: '斗者' } })).status, 'saved');
assert.deepEqual(storage.selfState().value, { day: 5, realm: { realm: '斗者' } });
assert.equal((await storage.saveSelfState('junk')).status, 'rejected');
assert.equal(context.saveMetadataCalls, 4);
assert.equal((await storage.clean()).status, 'cleaned');
assert.equal(context.extensionSettings.doupo_agent_ui, undefined);
assert.equal(context.chatMetadata.doupo_agent_state, undefined);
assert.equal(context.chatMetadata.doupo_agent_world, undefined);
assert.equal(context.chatMetadata.doupo_agent_impact, undefined);
assert.equal(context.chatMetadata.doupo_agent_self, undefined);
// Migrate pre-theme settings without discarding the user's existing nested fields.
// v1.39/schemaVersion 17 起手填连接与采样字段退役（llm.model/apiKey 等），
// 所以用仍然有效的 llm.timeoutSec 当“老存档里的用户值没被冲掉”的哨兵。
context.extensionSettings.doupo_agent_ui = {
    schemaVersion: 3, ui: { compact: true }, llm: { timeoutSec: 45 },
};
assert.equal(storage.settings().value.ui.theme, 'gilt');
assert.equal(storage.settings().value.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
assert.equal(storage.settings().value.sandbox.inertia, 'medium');
assert.equal(storage.updateSettings({ sandbox: { inertia: 'nonsense', maxActiveGoals: 6 } }).value.sandbox.inertia, 'medium');
assert.equal(storage.settings().value.sandbox.maxActiveGoals, 6);
assert.equal(DEFAULT_SETTINGS.enableSandboxMode, false);
for (const theme of ['graphite', 'parchment', 'gilt', 'qinglian']) {
    const updated = storage.updateSettings({ ui: { theme } }).value;
    assert.equal(updated.ui.theme, theme);
    assert.equal(updated.ui.compact, true);
    assert.equal(updated.llm.timeoutSec, 45);
    await storage.saveSettings();
    assert.equal(createHostStorage({ getContext: () => context }).settings().value.ui.theme, theme);
}
// 上一版临时主题名（comic-*）与退役主题一样按迁移表就近归一，老存档不读空气。
assert.equal(storage.updateSettings({ ui: { theme: 'comic-xuantie' } }).value.ui.theme, 'xuantie');
assert.equal(storage.updateSettings({ ui: { theme: 'comic-danta' } }).value.ui.theme, 'danta');
assert.equal(storage.updateSettings({ ui: { theme: 'invalid' } }).value.ui.theme, 'gilt');
assert.equal(storage.updateSettings({ llm: { temperature: 0.4 } }).value.llm.timeoutSec, 45, 'v1.39：llm 手填字段已退役，写入也不会复活');
assert.equal(storage.settings().value.llm.apiKey, undefined, 'v1.39：llm.apiKey 已退役');
assert.equal(createHostStorage().settings().status, 'unavailable');
assert.equal(createHostStorage().updateSettings({ ui: { theme: 'white' } }).status, 'unavailable');
assert.equal((await createHostStorage().saveSettings()).status, 'unavailable');
await assert.rejects(createHostStorage({ getContext: () => ({ saveSettingsDebounced() { throw new Error('fixture save failure'); } }) }).saveSettings(), /fixture save failure/);
// 旧配置迁移：只写过 useSillyTavernConnection 的老配置按老开关落到 mode，不被默认 tavern 覆盖；
// 落到 custom 且配齐了地址/模型的，接着被方案迁移搬成方案并绑定（手填字段不再存在，模式落回 tavern）。
const legacyCustom = { extensionSettings: { doupo_agent_ui: { llm: { useSillyTavernConnection: false, baseUrl: 'https://x/v1', model: 'm' } } } };
const legacyCustomMigrated = createHostStorage({ getContext: () => legacyCustom }).settings().value;
assert.equal(legacyCustomMigrated.llm.mode, 'tavern', '老开关迁移成 custom 后，方案迁移接手并落回 tavern');
const legacyLlmPreset = legacyCustomMigrated.api.presets.find(item => item.id === legacyCustomMigrated.llm.apiPreset);
assert.equal(legacyLlmPreset?.baseUrl, 'https://x/v1', '老开关配置搬成方案');
assert.equal(legacyLlmPreset?.model, 'm');
const legacyTavern = { extensionSettings: { doupo_agent_ui: { llm: { useSillyTavernConnection: true } } } };
assert.equal(createHostStorage({ getContext: () => legacyTavern }).settings().value.llm.mode, 'tavern');
// 已显式写过 mode 的配置不被老开关反向覆盖。
const explicitMode = { extensionSettings: { doupo_agent_ui: { llm: { mode: 'tavern', useSillyTavernConnection: false } } } };
assert.equal(createHostStorage({ getContext: () => explicitMode }).settings().value.llm.mode, 'tavern');
// 结算设置：settle 二层嵌套合并——改一个类别提示词不丢其他类别，模型/温度覆盖正常。
const settleContext = { extensionSettings: {} };
const settleStorage = createHostStorage({ getContext: () => settleContext });
assert.equal(settleStorage.settings().value.settle.temperature, undefined, 'v1.39：settle 手填温度已删，只认方案');
assert.deepEqual(settleStorage.settings().value.settle.prompt, {});
settleStorage.updateSettings({ settle: { prompt: { alchemy: '丹药规则A' } } });
assert.equal(settleStorage.settings().value.settle.prompt.alchemy, '丹药规则A');
settleStorage.updateSettings({ settle: { prompt: { cultivation: '修炼规则B' } } });
assert.equal(settleStorage.settings().value.settle.prompt.alchemy, '丹药规则A', '改 cultivation 不丢 alchemy');
assert.equal(settleStorage.settings().value.settle.prompt.cultivation, '修炼规则B');
settleStorage.updateSettings({ settle: { resultPrompt: '改写后的判定提示词' } });
assert.equal(settleStorage.settings().value.settle.resultPrompt, '改写后的判定提示词');
assert.equal(settleStorage.settings().value.settle.prompt.alchemy, '丹药规则A', '改最终判定提示词不丢分类提示词');
// 语义检索（memory.embedding）二层嵌套：四个字段各存各的，改一个不能清掉其余三个。
const embedContext = { extensionSettings: {} };
const embedStorage = createHostStorage({ getContext: () => embedContext });
assert.deepEqual(embedStorage.settings().value.memory.embedding, { enabled: false, baseUrl: '', apiKey: '', model: '' });
embedStorage.updateSettings({ memory: { embedding: { baseUrl: 'https://api.example.com/v1' } } });
assert.equal(embedStorage.settings().value.memory.embedding.baseUrl, 'https://api.example.com/v1');
embedStorage.updateSettings({ memory: { embedding: { apiKey: 'sk-test', model: 'text-embedding-3-small' } } });
assert.equal(embedStorage.settings().value.memory.embedding.baseUrl, 'https://api.example.com/v1', '改密钥不丢地址');
assert.equal(embedStorage.settings().value.memory.embedding.apiKey, 'sk-test');
embedStorage.updateSettings({ memory: { embedding: { enabled: true } } });
assert.deepEqual(embedStorage.settings().value.memory.embedding, { enabled: true, baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'text-embedding-3-small' }, '四个字段齐全，互不覆盖');
assert.equal(embedStorage.settings().value.memory.catalogBudget, 0, 'embedding 深合并不伤 memory 同层其它键（schemaVersion 15 起目录预算默认不限制）');
// 载入愈合：修复前单层合并写出的"缺字段半截对象"，载入时按默认值补齐。
const partialContext = { extensionSettings: { doupo_agent_ui: { memory: { embedding: { baseUrl: 'https://old.example.com/v1' } } } } };
const partial = createHostStorage({ getContext: () => partialContext }).settings().value.memory.embedding;
assert.deepEqual(partial, { enabled: false, baseUrl: 'https://old.example.com/v1', apiKey: '', model: '' });
assert.equal(createHostStorage({ getContext: () => ({ extensionSettings: { doupo_agent_ui: { memory: { embedding: 'junk' } } } }) }).settings().value.memory.embedding.enabled, false, '坏值降级为默认');
// 自定义判定：数组整存整取，和类别提示词互不干扰。
assert.deepEqual(settleStorage.settings().value.settle.customCategories, []);
settleStorage.updateSettings({ settle: { customCategories: [{ id: 'cabc1', name: '炼器判定', prompt: '规则' }] } });
assert.deepEqual(settleStorage.settings().value.settle.customCategories, [{ id: 'cabc1', name: '炼器判定', prompt: '规则' }]);
settleStorage.updateSettings({ settle: { temperature: 0.3 } });
assert.equal(settleStorage.settings().value.settle.customCategories.length, 1, '改温度不丢自定义判定');
settleStorage.updateSettings({ settle: { prompt: { alchemy: '改写' } } });
assert.equal(settleStorage.settings().value.settle.customCategories[0].name, '炼器判定', '改提示词不丢自定义判定');
// 纳戒设置：独立嵌套块合并，注入与决定开关默认齐备；决定连接已并入 memory.decide*，self 侧不再有。
const freshContext = { extensionSettings: {} };
const freshStorage = createHostStorage({ getContext: () => freshContext });
const selfSettings = freshStorage.settings().value.self;
assert.equal(freshStorage.settings().value.enableSelfLedger, true);
assert.equal(selfSettings.inject, true);
assert.equal(selfSettings.injectBudget, 0, '注入预算默认 0＝不限制（schemaVersion 15 口径）');
assert.equal(selfSettings.decideEnabled, true);
assert.equal(selfSettings.decideAuto, true);
assert.equal(selfSettings.decideMode, undefined, '旧的手填决定连接键不该再有（连接走方案）');
assert.equal(selfSettings.decideMerged, undefined, '合并决定已退役，开关键清掉');
assert.equal(selfSettings.decideApiPreset, '', '纳戒决定自己的方案绑定，默认不绑＝跟随酒馆');
assert.equal(selfSettings.decideMaxFloors, 0, '纳戒决定自己的喂楼数默认 0＝跟随角色正则');
assert.equal(selfSettings.decideMaxEntries, undefined, '条目上限已退役（决定改读原著资料注入内容）');
assert.equal(selfSettings.decidePrompt, '');
assert.equal(selfSettings.guide, '');
freshStorage.updateSettings({ self: { injectBudget: 1200, decidePrompt: '' } });
assert.equal(freshStorage.settings().value.self.injectBudget, 1200);
assert.equal(freshStorage.settings().value.self.decideEnabled, true, '改预算不丢决定开关');
// 决定连接并成一套（历史迁移）：老配置纳戒侧单独填过、记忆侧还是默认值 → 纳戒那份搬进 memory.decide*，
// 随后方案迁移把它搬成方案并绑定；纳戒侧死键清掉；纳戒自己的喂楼数留在纳戒侧（v11 起两边各一份）。
const selfCustomLegacy = { extensionSettings: { doupo_agent_ui: { self: { decideMode: 'custom', decideBaseUrl: 'https://ring.example/v1', decideApiKey: 'ring-key', decideModel: 'ring-model', decideTemperature: 0.3, decideMaxFloors: 9 }, memory: {} } } };
const migrated = createHostStorage({ getContext: () => selfCustomLegacy }).settings().value;
// v1.39/schemaVersion 17：手填连接键整体退役，迁移完不留痕（方案已接住，见下面的 ringPreset）。
assert.equal(migrated.memory.decideMode, undefined, '共用键搬完、方案迁移接手后手填模式键已删');
const ringPreset = migrated.api.presets.find(item => item.id === migrated.memory.decideApiPreset);
assert.equal(ringPreset.baseUrl, 'https://ring.example/v1', '纳戒侧手填连接经共用键搬进方案');
assert.equal(ringPreset.temperature, 0.3);
assert.equal(migrated.memory.decideMaxFloors, 0, '喂楼数不再共用：记忆侧旧默认已清成 0＝跟随角色正则');
assert.equal(migrated.self.decideMaxFloors, 9, '纳戒侧自己的喂楼数保留');
assert.equal(migrated.self.decideApiPreset, migrated.memory.decideApiPreset, '拆分起点：纳戒绑定继承共用方案');
assert.equal(migrated.memory.decideMaxEntries, undefined, '条目上限已退役');
assert.equal(migrated.self.decideMode, undefined, '纳戒侧死键清掉');
assert.equal(migrated.self.decideBaseUrl, undefined);
// 迁移后把共用卡改回跟随酒馆，不会被纳戒侧残留旧值再搬回去。
const migratedContext = { extensionSettings: { doupo_agent_ui: {} } };
migratedContext.extensionSettings.doupo_agent_ui = JSON.parse(JSON.stringify(migrated));
migratedContext.extensionSettings.doupo_agent_ui.memory.decideMode = 'tavern';
migratedContext.extensionSettings.doupo_agent_ui.memory.decideBaseUrl = '';
migratedContext.extensionSettings.doupo_agent_ui.memory.decideApiKey = '';
migratedContext.extensionSettings.doupo_agent_ui.memory.decideModel = '';
assert.equal(createHostStorage({ getContext: () => migratedContext }).settings().value.memory.decideApiPreset, migrated.memory.decideApiPreset, '共用卡改回跟随酒馆不被旧值打回（v17 后手填键已删，绑定是唯一事实）');
// 两侧都配过：记忆侧（集中页一直管的那张卡）赢，纳戒侧让位。
const bothCustom = { extensionSettings: { doupo_agent_ui: { self: { decideMode: 'custom', decideBaseUrl: 'https://ring.example/v1' }, memory: { decideMode: 'custom', decideBaseUrl: 'https://memory.example/v1', decideApiKey: 'mem-key', decideModel: 'mem-model' } } } };
const bothMigrated = createHostStorage({ getContext: () => bothCustom }).settings().value;
const bothPreset = bothMigrated.api.presets.find(item => item.id === bothMigrated.memory.decideApiPreset);
assert.equal(bothPreset?.baseUrl, 'https://memory.example/v1', '两侧都配过以记忆侧为准');
assert.equal(bothPreset?.model, 'mem-model');
// 记忆侧配过、纳戒侧没配过：原样保留。
const memoryOnly = { extensionSettings: { doupo_agent_ui: { self: {}, memory: { decideMode: 'custom', decideBaseUrl: 'https://memory.example/v1', decideApiKey: 'mem-key', decideModel: 'mem-model' } } } };
const memoryOnlyMigrated = createHostStorage({ getContext: () => memoryOnly }).settings().value;
const memoryOnlyPreset = memoryOnlyMigrated.api.presets.find(item => item.id === memoryOnlyMigrated.memory.decideApiPreset);
assert.equal(memoryOnlyPreset?.baseUrl, 'https://memory.example/v1', '记忆侧已有配置不被空纳戒覆盖');
// API设置方案：数组整存整取（updateSettings 嵌套合并后 normalize 清洗），绑定键默认空＝手动配置。
const apiContext = { extensionSettings: {} };
const apiStorage = createHostStorage({ getContext: () => apiContext });
assert.deepEqual(apiStorage.settings().value.api.presets, []);
assert.equal(apiStorage.settings().value.llm.apiPreset, '');
assert.equal(apiStorage.settings().value.settle.apiPreset, '');
assert.equal(apiStorage.settings().value.world.decideApiPreset, '');
assert.equal(apiStorage.settings().value.npc.ledgerApiPreset, '');
assert.equal(apiStorage.settings().value.npc.coldApiPreset, '');
assert.equal(apiStorage.settings().value.memory.decideApiPreset, '');
assert.equal(apiStorage.settings().value.impact.decideApiPreset, '');
assert.equal(apiStorage.settings().value.impact.injectApiPreset, '');
apiStorage.updateSettings({ api: { presets: [{ id: 'p1', name: '深修直连', baseUrl: 'https://x/v1', model: 'm', includeBody: 'top_k: 20' }, 'junk', { nope: true }] } });
const storedPresets = apiStorage.settings().value.api.presets;
assert.equal(storedPresets.length, 1, '字符串垃圾与全空对象丢掉，正常方案保留');
assert.equal(storedPresets[0].id, 'p1');
assert.equal(storedPresets[0].includeBody, 'top_k: 20');
apiStorage.updateSettings({ settle: { resultPrompt: '改点别的组' } });
assert.equal(apiStorage.settings().value.api.presets.length, 1, '改别的组不丢方案');
apiStorage.updateSettings({ llm: { apiPreset: 'p1' } });
assert.equal(apiStorage.settings().value.llm.apiPreset, 'p1', '功能绑定方案键往返');
// 旧手填连接 → 方案迁移（schemaVersion 10）：mode=custom 且填了地址的卡整体搬成方案并绑定，
// 字段完全相同的卡去重共用一个方案；搬完该组 mode 落回 tavern（重跑无事可做）；已绑方案的组跳过。
const legacyContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 9,
    llm: { mode: 'custom', baseUrl: 'https://global.example/v1', apiKey: 'gk', model: 'gm', temperature: 0.7, maxTokens: 2048 },
    memory: { decideMode: 'custom', decideBaseUrl: 'https://api.deepseek.com/v1', decideApiKey: 'dk', decideModel: 'dm', decideTemperature: 0.2 },
    world: { decideMode: 'custom', decideBaseUrl: 'https://api.deepseek.com/v1', decideApiKey: 'dk', decideModel: 'dm', decideTemperature: 0.2 },
    npc: { ledgerMode: 'custom', ledgerBaseUrl: 'https://ledger.example/v1', ledgerApiKey: 'lk', ledgerModel: 'lm' },
    impact: { modelMode: 'shared', decideMode: 'custom', decideBaseUrl: 'https://impact.example/v1', decideApiKey: 'ik', decideModel: 'im', injectMode: 'custom', injectBaseUrl: 'https://inject.example/v1', injectApiKey: 'jk', injectModel: 'jm' },
} } };
const legacyMigrated = createHostStorage({ getContext: () => legacyContext }).settings().value;
assert.equal(legacyMigrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion, '迁移后必须落到当前 schema 版本，数字跟着源码走而不是写死');
assert.equal(legacyMigrated.api.presets.length, 4, 'llm / memory+world 共用 / npc / impact.decide = 4 个方案');
const memoryPreset = legacyMigrated.api.presets.find(item => item.id === legacyMigrated.memory.decideApiPreset);
assert.equal(memoryPreset.baseUrl, 'https://api.deepseek.com/v1');
assert.equal(memoryPreset.apiKey, 'dk');
assert.equal(memoryPreset.model, 'dm');
assert.equal(memoryPreset.temperature, 0.2);
assert.equal(legacyMigrated.world.decideApiPreset, legacyMigrated.memory.decideApiPreset, '相同配置去重共用一个方案');
assert.notEqual(legacyMigrated.llm.apiPreset, legacyMigrated.memory.decideApiPreset);
assert.equal(legacyMigrated.impact.decideApiPreset, legacyMigrated.api.presets.find(item => item.baseUrl === 'https://impact.example/v1').id);
assert.equal(legacyMigrated.impact.injectApiPreset, '', 'modelMode=shared 时不给判定官单独迁方案（判定官跟记录员）');
assert.equal(legacyMigrated.memory.decideMode, undefined, 'v17：搬完手填模式键整体删掉（方案是唯一事实）');
assert.equal(legacyMigrated.memory.decideBaseUrl, undefined, 'v17：手填地址也删了，值在方案里');
assert.equal(memoryPreset.baseUrl, 'https://api.deepseek.com/v1', '值确实搬进了方案');
// 已绑了方案的组：以绑定为准，不重复造方案
const boundContext = { extensionSettings: { doupo_agent_ui: {
    memory: { decideMode: 'custom', decideBaseUrl: 'https://x/v1', decideApiKey: 'k', decideModel: 'm' },
    api: { presets: [{ id: 'pmine', name: '我的方案', baseUrl: 'https://mine/v1' }] },
} } };
boundContext.extensionSettings.doupo_agent_ui.memory.decideApiPreset = 'pmine';
const boundMigrated = createHostStorage({ getContext: () => boundContext }).settings().value;
assert.equal(boundMigrated.memory.decideApiPreset, 'pmine', '已绑定的组不被迁移覆盖');
assert.equal(boundMigrated.api.presets.length, 1);
// 迁移已保存过（mode 全部 tavern）：删掉方案后重载不会复生
const reRunContext = { extensionSettings: { doupo_agent_ui: JSON.parse(JSON.stringify(legacyMigrated)) } };
reRunContext.extensionSettings.doupo_agent_ui.memory.decideApiPreset = '';
reRunContext.extensionSettings.doupo_agent_ui.api.presets = [];
const reRun = createHostStorage({ getContext: () => reRunContext }).settings().value;
assert.equal(reRun.api.presets.length, 0, '手填键已删，删掉的迁移方案不会复生');
// schemaVersion 11 拆分：纳戒决定从共用卡拆回独立一路——v10 存档的 memory 绑定与喂料复制给 self 做起点；
// 版本门保证只跑一次：升级后两侧各改各的，互不回写。
const v10Context = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 10,
    memory: { decideApiPreset: 'pA', decideMaxFloors: 8, decideMaxEntries: 20 },
} } };
const v11Migrated = createHostStorage({ getContext: () => v10Context }).settings().value;
assert.equal(v11Migrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
assert.equal(v11Migrated.self.decideApiPreset, 'pA', '纳戒决定继承拆分前的共用绑定');
assert.equal(v11Migrated.self.decideMaxFloors, 8);
assert.equal(v11Migrated.self.decideMaxEntries, undefined, '条目上限随 v13 退役，v10 存档里的旧值也清掉');
const rebindContext = { extensionSettings: { doupo_agent_ui: JSON.parse(JSON.stringify(v11Migrated)) } };
rebindContext.extensionSettings.doupo_agent_ui.memory.decideApiPreset = 'pB';
rebindContext.extensionSettings.doupo_agent_ui.memory.decideMaxFloors = 3;
const rebind = createHostStorage({ getContext: () => rebindContext }).settings().value;
assert.equal(rebind.self.decideApiPreset, 'pA', '拆分后记忆侧改动不回写纳戒');
assert.equal(rebind.self.decideMaxFloors, 8, '拆分后记忆侧喂料改动不回写纳戒');
// schemaVersion 12：读楼数默认语义改成“跟随角色卡正则”（0/留空＝跟随，正整数才钉死）。
// 老存档里与旧默认完全相等的值清成 0，玩家手调过的原样保留；跑过一次（schemaVersion≥12）不再清。
const v11StaleContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 11,
    readFloors: 8,
    world: { decideMaxFloors: 6 },
    npc: { ledgerFloors: 2 },
    self: { decideMaxFloors: 6 },
    memory: { decideMaxFloors: 6 },
    impact: { injectFloors: 6, decideMaxFloors: 10 },
} } };
const v12Migrated = createHostStorage({ getContext: () => v11StaleContext }).settings().value;
assert.equal(v12Migrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
assert.equal(v12Migrated.readFloors, 0, '全局读楼默认清 0＝跟随角色正则');
assert.equal(v12Migrated.world.decideMaxFloors, 0);
assert.equal(v12Migrated.npc.ledgerFloors, 0);
assert.equal(v12Migrated.self.decideMaxFloors, 0);
assert.equal(v12Migrated.memory.decideMaxFloors, 0);
assert.equal(v12Migrated.impact.injectFloors, 0);
assert.equal(v12Migrated.impact.decideMaxFloors, 0);
const v12CustomContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 11,
    readFloors: 5,
    memory: { decideMaxFloors: 9 },
    impact: { decideMaxFloors: 4 },
} } };
const v12Kept = createHostStorage({ getContext: () => v12CustomContext }).settings().value;
assert.equal(v12Kept.readFloors, 5, '玩家手调过的读楼数原样保留');
assert.equal(v12Kept.memory.decideMaxFloors, 9, '玩家手调过的喂楼数原样保留');
assert.equal(v12Kept.impact.decideMaxFloors, 4, '玩家手调过的记录员喂楼数原样保留');
const v12OnceContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 12,
    readFloors: 8,
    memory: { decideMaxFloors: 6 },
} } };
const v12Once = createHostStorage({ getContext: () => v12OnceContext }).settings().value;
assert.equal(v12Once.readFloors, 8, '版本门已过（schemaVersion=12）不再清值');
assert.equal(v12Once.memory.decideMaxFloors, 6, '版本门已过（schemaVersion=12）不再清值');
// schemaVersion 13：决定条目上限退役——决定调用改读原著资料注入内容，四个存量键一律清掉。
const v12EntriesContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 12,
    world: { decideMaxEntries: 6 },
    self: { decideMaxEntries: 7 },
    memory: { decideMaxEntries: 8 },
    impact: { decideMaxEntries: 9 },
} } };
const v13Migrated = createHostStorage({ getContext: () => v12EntriesContext }).settings().value;
assert.equal(v13Migrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
assert.equal(v13Migrated.world.decideMaxEntries, undefined);
assert.equal(v13Migrated.self.decideMaxEntries, undefined);
assert.equal(v13Migrated.memory.decideMaxEntries, undefined);
assert.equal(v13Migrated.impact.decideMaxEntries, undefined);
const v13Once = createHostStorage({ getContext: () => ({ extensionSettings: { doupo_agent_ui: { schemaVersion: 13, memory: { decideMaxEntries: 8 } } } }) }).settings().value;
assert.equal(v13Once.memory.decideMaxEntries, 8, '版本门已过（schemaVersion=13）不再清键');
// schemaVersion 14：进阶版登场。既有非简略版安装自动落进阶版（增强原先默认全开，保行为）；
// 简略版保持简略版；全新安装（无 schemaVersion）按默认留在完整版；跑过版本门的不再翻回去。
const v13FullContext = { extensionSettings: { doupo_agent_ui: { schemaVersion: 13 } } };
assert.equal(createHostStorage({ getContext: () => v13FullContext }).settings().value.apiMode, 'advanced', 'v13 完整版存档升级后自动切进阶版');
const v13LiteContext = { extensionSettings: { doupo_agent_ui: { schemaVersion: 13, apiMode: 'lite' } } };
assert.equal(createHostStorage({ getContext: () => v13LiteContext }).settings().value.apiMode, 'lite', '简略版存档升级后保持简略版');
const freshSettings = createHostStorage({ getContext: () => ({ extensionSettings: {} }) }).settings().value;
assert.equal(freshSettings.apiMode, 'full', '全新安装默认完整版');
assert.equal(freshSettings.settle.diceEnabled, true, '进阶键默认值：难度骰子');
assert.equal(freshSettings.npc.consistencyAuto, true, '进阶键默认值：一致性体检');
assert.equal(freshSettings.npc.relationsInject, true, '进阶键默认值：关系网注入');
const v14FullContext = { extensionSettings: { doupo_agent_ui: { schemaVersion: 14, apiMode: 'full' } } };
assert.equal(createHostStorage({ getContext: () => v14FullContext }).settings().value.apiMode, 'full', '版本门已过，玩家手动选回完整版不再被翻回去');
// 曾短暂把 NPC 决策并成 npc.apiPreset 的存档：拆回原样——收编值回到空的记录员绑定，统一键删掉；
// 记录员已有绑定时统一键直接丢弃（以原绑定为准）；拆完幂等。
const unifiedNpcContext = { extensionSettings: { doupo_agent_ui: { schemaVersion: 14, npc: { apiPreset: 'p1', chatApiPreset: 'p2' } } } };
const foldedNpc = createHostStorage({ getContext: () => unifiedNpcContext }).settings().value.npc;
assert.equal(foldedNpc.ledgerApiPreset, 'p1', '统一键拆回记录员绑定');
assert.equal(foldedNpc.apiPreset, undefined, '统一键删除');
assert.equal(foldedNpc.chatApiPreset, 'p2', '分路键原样保留');
const keptNpc = createHostStorage({ getContext: () => ({ extensionSettings: { doupo_agent_ui: { schemaVersion: 14, npc: { apiPreset: 'p9', ledgerApiPreset: 'p1' } } } }) }).settings().value.npc;
assert.equal(keptNpc.ledgerApiPreset, 'p1', '记录员已有绑定不覆盖');
assert.equal(keptNpc.apiPreset, undefined, '统一键照删');
// schemaVersion 15：注入字数/人数上限默认口径统一成「0 或留空＝不限制」。
// 老存档里与旧默认完全相等的值清成 0，玩家手调过的原样保留；跑过版本门的不再清。
const v14BudgetsContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 14,
    npc: { ledgerBudget: 900, ledgerMaxFull: 6, ledgerMaxBrief: 3 },
    plot: { injectBudget: 500 },
    self: { injectBudget: 900 },
    memory: { injectBudget: 800, catalogBudget: 4000, wakeUpBudget: 500 },
    impact: { injectBudget: 800, injectMaxLines: 8 },
} } };
const v15Migrated = createHostStorage({ getContext: () => v14BudgetsContext }).settings().value;
assert.equal(v15Migrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
assert.equal(v15Migrated.npc.ledgerBudget, 0, '人物簿字数预算旧默认清 0＝不限制');
assert.equal(v15Migrated.npc.ledgerMaxFull, 0, '全字段人数旧默认清 0＝不限制');
assert.equal(v15Migrated.plot.injectBudget, 0);
assert.equal(v15Migrated.self.injectBudget, 0);
assert.equal(v15Migrated.memory.injectBudget, 0);
assert.equal(v15Migrated.memory.catalogBudget, 0);
assert.equal(v15Migrated.memory.wakeUpBudget, 0);
assert.equal(v15Migrated.impact.injectBudget, 0);
assert.equal(v15Migrated.impact.injectMaxLines, 0, '影响条数上限旧默认清 0＝不限制');
assert.equal(v15Migrated.npc.ledgerMaxBrief, 3, '玩家手调过的值原样保留');
const v15Once = createHostStorage({ getContext: () => ({ extensionSettings: { doupo_agent_ui: { schemaVersion: 15, npc: { ledgerBudget: 900 } } } }) }).settings().value;
assert.equal(v15Once.npc.ledgerBudget, 900, '版本门已过（schemaVersion=15）不再清值');
// schemaVersion 16：方案自带的「走酒馆通道」开关退役——tavern 字段从老档里清掉，
// 绑定、地址、密钥一概不动（曾经 tavern: true 又没填地址的方案会因没地址自动回落跟随酒馆）。
const v15TavernContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 15,
    api: { presets: [
        { id: 'p1', name: '旧酒馆方案', tavern: true, baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-a', model: 'deepseek-flash' },
        { id: 'p2', name: '直连方案', baseUrl: 'https://api.example.com/v1', model: 'm' },
    ] },
    impact: { decideApiPreset: 'p1' },
} } };
const v16Migrated = createHostStorage({ getContext: () => v15TavernContext }).settings().value;
assert.equal(v16Migrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
assert.equal(Object.prototype.hasOwnProperty.call(v16Migrated.api.presets[0], 'tavern'), false, '老档的 tavern 字段被清掉');
assert.equal(v16Migrated.api.presets[0].baseUrl, 'https://api.deepseek.com/v1', '地址不动');
assert.equal(v16Migrated.api.presets[0].apiKey, 'sk-a', '密钥不动');
assert.equal(v16Migrated.impact.decideApiPreset, 'p1', '绑定不动——旧 tavern 方案现在按地址直连');
assert.equal(Object.prototype.hasOwnProperty.call(v16Migrated.api.presets[1], 'tavern'), false, '本来就没有 tavern 的方案不受影响');
const v16Once = createHostStorage({ getContext: () => ({ extensionSettings: { doupo_agent_ui: { schemaVersion: 16, api: { presets: [{ id: 'p1', name: 'x', baseUrl: 'https://a/v1' }] } } } }) }).settings().value;
assert.equal(Object.prototype.hasOwnProperty.call(v16Once.api.presets[0], 'tavern'), false);
// schemaVersion 17：手填连接/采样字段全退役——功能只认 API设置方案，没绑＝跟随酒馆。
// 老档里那些“能填能存但没人读”的键一律从存档清掉，绑定与其余设置一概不动。
const v16DeadContext = { extensionSettings: { doupo_agent_ui: {
    schemaVersion: 16,
    llm: { apiPreset: 'p1', timeoutSec: 30, mode: 'custom', baseUrl: 'https://g/v1', apiKey: 'gk', provider: 'openai', model: 'gm', temperature: 0.7, maxTokens: 2048, topP: 0.9, presencePenalty: 0.1, frequencyPenalty: 0.2, governAll: true, masterTavern: true, emptyRetry: 2 },
    settle: { apiPreset: 'p1', mode: 'custom', baseUrl: 'https://s/v1', apiKey: 'sk', provider: 'openai', model: 'sm', temperature: 0.2, maxTokens: 1200, topP: 0.5, presencePenalty: 0, frequencyPenalty: 0 },
    setting: { apiPreset: 'p1', baseUrl: 'https://f/v1', model: 'fm', temperature: 0.3 },
    world: { decideApiPreset: 'p1', decideMode: 'custom', decideBaseUrl: 'https://w/v1', decideApiKey: 'wk', decideProvider: 'openai', decideModel: 'wm', decideTemperature: 0.4, decideMaxTokens: 1600, decideTopP: 0.8, decidePresencePenalty: 0, decideFrequencyPenalty: 0 },
    memory: { decideApiPreset: 'p1', decideMode: 'custom', decideBaseUrl: 'https://m/v1', decideModel: 'mm', decideTemperature: 0.5, decideMaxTokens: 1400 },
    npc: { ledgerApiPreset: 'p1', coldApiPreset: 'p1', ledgerMode: 'custom', ledgerBaseUrl: 'https://l/v1', ledgerModel: 'lm', ledgerTemperature: 0.3, ledgerMaxTokens: 1600, coldMode: 'custom', coldBaseUrl: 'https://c/v1', coldModel: 'cm', coldTemperature: 0.2, coldMaxTokens: 1400 },
    impact: { decideApiPreset: 'p1', injectApiPreset: 'p1', modelMode: 'shared', decideMode: 'custom', decideBaseUrl: 'https://i/v1', decideModel: 'im', decideTemperature: 0.6, decideMaxTokens: 1800, injectMode: 'custom', injectBaseUrl: 'https://j/v1', injectModel: 'jm', injectTemperature: 0.2, injectMaxTokens: 500, injectTopP: 0.7, injectPresencePenalty: 0, injectFrequencyPenalty: 0 },
} } };
const v17Migrated = createHostStorage({ getContext: () => v16DeadContext }).settings().value;
assert.equal(v17Migrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
for (const key of ['baseUrl', 'apiKey', 'provider', 'model', 'temperature', 'maxTokens', 'topP', 'presencePenalty', 'frequencyPenalty', 'governAll', 'masterTavern']) {
    assert.equal(v17Migrated.llm[key], undefined, `v17：llm.${key} 已退役`);
}
// llm.mode 保留，但老档里的 'custom' 一律归回 'tavern'——手填地址/模型已删，
// 留 custom 会让 resolveConnection 返回 null，整个扩展被判成“未配置”。
assert.equal(v17Migrated.llm.mode, 'tavern', 'v17：老档的 custom 模式归回跟随酒馆');
assert.equal(v17Migrated.llm.apiPreset, 'p1', 'v17：方案绑定不动');
assert.equal(v17Migrated.llm.timeoutSec, 30, 'v17：仍然有效的设置不动');
assert.equal(v17Migrated.llm.emptyRetry, 2);
for (const key of ['mode', 'baseUrl', 'apiKey', 'provider', 'model', 'temperature', 'maxTokens', 'topP', 'presencePenalty', 'frequencyPenalty']) {
    assert.equal(v17Migrated.settle[key], undefined, `v17：settle.${key} 已退役`);
    assert.equal(v17Migrated.setting[key], undefined, `v17：setting.${key} 已退役`);
}
assert.equal(v17Migrated.settle.apiPreset, 'p1');
assert.equal(v17Migrated.setting.apiPreset, 'p1');
for (const group of ['world', 'memory']) {
    for (const key of ['Mode', 'BaseUrl', 'ApiKey', 'Provider', 'Model', 'Temperature', 'MaxTokens', 'TopP', 'PresencePenalty', 'FrequencyPenalty']) {
        assert.equal(v17Migrated[group][`decide${key}`], undefined, `v17：${group}.decide${key} 已退役`);
    }
    assert.equal(v17Migrated[group].decideApiPreset, 'p1', `v17：${group} 绑定不动`);
}
for (const role of ['ledger', 'cold']) {
    for (const key of ['Mode', 'BaseUrl', 'ApiKey', 'Provider', 'Model', 'Temperature', 'MaxTokens', 'TopP', 'PresencePenalty', 'FrequencyPenalty']) {
        assert.equal(v17Migrated.npc[`${role}${key}`], undefined, `v17：npc.${role}${key} 已退役`);
    }
}
for (const role of ['decide', 'inject']) {
    for (const key of ['Mode', 'BaseUrl', 'ApiKey', 'Provider', 'Model', 'Temperature', 'MaxTokens', 'TopP', 'PresencePenalty', 'FrequencyPenalty']) {
        assert.equal(v17Migrated.impact[`${role}${key}`], undefined, `v17：impact.${role}${key} 已退役`);
    }
}
assert.equal(v17Migrated.impact.modelMode, undefined, 'v17：impact.modelMode 已退役');
assert.equal(v17Migrated.impact.decideApiPreset, 'p1');
assert.equal(v17Migrated.impact.injectApiPreset, 'p1');
// 版本门：已经写过 schemaVersion 17 的存档不再被清（玩家若手改存档仍能留值，代码不读而已）。
const v17Once = createHostStorage({ getContext: () => ({ extensionSettings: { doupo_agent_ui: { schemaVersion: 17, llm: { temperature: 0.9 } } } }) }).settings().value;
assert.equal(v17Once.llm.temperature, 0.9, 'v17 版本门已过，不再清值');
console.log('host storage tests passed');
