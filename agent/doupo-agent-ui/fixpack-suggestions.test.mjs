import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// 修复包自述的三条「未包含在补丁里」的可选建议（2026-12-06 落地）。
// 这些测试只钉住行为约定，不依赖浏览器：源码切片后在新上下文里跑。
// 注意：切片边界全部用 ASCII 字面量，避免中文在 PowerShell 里被转码写坏。
const source = readFileSync(new URL('./index.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const extract = (start, end) => {
    const from = source.indexOf(start);
    assert.ok(from >= 0, `extract ${start}`);
    const to = end === undefined ? source.length : source.indexOf(end, from);
    assert.ok(to > from, `extract ${start}`);
    // 切片里可能带 `export ` 前缀，vm 上下文里不能有 ESM 语法，统一去掉。
    return source.slice(from, to).replace(/^export /gm, '');
};

const MVU_DECLARATION_COMMENTS = ['[mvu_update]\u53d8\u91cf\u8f93\u51fa\u683c\u5f0f', '[mvu_update]\u53d8\u91cf\u66f4\u65b0\u89c4\u5219'];
const MVU_RULE = '[mvu_update]\u53d8\u91cf\u66f4\u65b0\u89c4\u5219';
const MVU_FORMAT = '[mvu_update]\u53d8\u91cf\u8f93\u51fa\u683c\u5f0f';
const BOOK_A = '\u7532';
const BOOK_B = '\u4e59';
const BOOK_C = '\u4e19';
const BOOK_BAD = '\u574f\u4e66';
const BOOK_GOOD = '\u597d\u4e66';

test('\u5efa\u8bae 1\uff1aMVU \u7533\u62a5\u6761\u76ee\u5bf9\u9f50\u4f1a\u626b\u5b8c\u6240\u6709\u4e16\u754c\u4e66\uff0c\u4e0d\u518d\u547d\u4e2d\u7b2c\u4e00\u672c\u5c31\u6536\u5de5', async () => {
    const code = extract('async function setMvuDeclarationEntries(', '\n/** \u624b\u52a8\u767b\u8bb0\u6e05\u5355\u6761\u76ee');
    const books = {
        [BOOK_A]: [{ name: MVU_RULE, enabled: true }, { name: '\u666e\u901a\u6761\u76ee', enabled: true }],
        [BOOK_B]: [{ name: MVU_FORMAT, enabled: true }],
        [BOOK_C]: [{ name: '\u8ddf MVU \u65e0\u5173', enabled: true }],
    };
    const writes = [];
    const run = runInNewContext(`${code}; setMvuDeclarationEntries`, {
        MVU_DECLARATION_COMMENTS,
        tavernWorldbookApi: () => ({
            getWorldbookNames: () => Object.keys(books),
            getWorldbook: async name => books[name],
            updateWorldbookWith: async (name, updater) => { writes.push([name, updater(books[name])]); },
        }),
    });
    const result = await run(false);
    assert.equal(result.status, 'ok');
    assert.deepEqual([...result.worlds], [BOOK_A, BOOK_B]);
    assert.equal(writes.length, 2);
    const [firstWorld, firstEntries] = writes[0];
    assert.equal(firstWorld, BOOK_A);
    assert.equal(firstEntries.find(e => e.name === MVU_RULE).enabled, false);
    assert.equal(firstEntries.find(e => e.name === '\u666e\u901a\u6761\u76ee').enabled, true);
    assert.equal(writes[1][1][0].enabled, false);
});

test('\u5efa\u8bae 1\uff1a\u5355\u672c\u4e16\u754c\u4e66\u62a5\u9519\u4e0d\u5f71\u54cd\u5176\u4ed6\u672c\u5bf9\u9f50\uff0c\u5931\u8d25\u9879\u5355\u72ec\u56de\u62a5', async () => {
    const code = extract('async function setMvuDeclarationEntries(', '\n/** \u624b\u52a8\u767b\u8bb0\u6e05\u5355\u6761\u76ee');
    const writes = [];
    const run = runInNewContext(`${code}; setMvuDeclarationEntries`, {
        MVU_DECLARATION_COMMENTS,
        tavernWorldbookApi: () => ({
            getWorldbookNames: () => [BOOK_BAD, BOOK_GOOD],
            getWorldbook: async name => {
                if (name === BOOK_BAD) throw new Error('unreadable');
                return [{ name: MVU_RULE, enabled: true }];
            },
            updateWorldbookWith: async (name, updater) => { writes.push(name); updater([{ name: MVU_RULE }]); },
        }),
    });
    const result = await run(false);
    assert.equal(result.status, 'ok');
    assert.deepEqual([...result.worlds], [BOOK_GOOD]);
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].world, BOOK_BAD);
    assert.deepEqual([...writes], [BOOK_GOOD]);
});

const CONTEXT_SLICE_START = 'let npcPlayerContextProvider = null;';
const CONTEXT_SLICE_END = 'function npcLedgerBookEntries(';

test('\u5efa\u8bae 3\uff1a\u6ca1\u6ce8\u518c provider \u65f6 npcPlayerContext \u4ece\u7eb3\u6212\u8d26\u672c + \u4e16\u754c\u5feb\u7167\u515c\u5e95', () => {
    const code = extract(CONTEXT_SLICE_START, CONTEXT_SLICE_END);
    const run = runInNewContext(`${code}; ({ npcPlayerContext, npcPlayerContextFallback })`, {
        agentSelfRuntime: {
            snapshot: () => ({
                profile: { name: '\u8427\u708e', attribute: '\u706b', race: '\u4eba\u65cf', affiliation: '\u8427\u5bb6' },
                realm: { realm: '\u6597\u8005', stage: '\u4e09\u661f' },
            }),
        },
        agentWorldRuntime: { snapshot: () => ({ info: { location: '\u4e4c\u5766\u57ce' } }) },
        text: value => (typeof value === 'string' ? value.trim() : ''),
    });
    const context = run.npcPlayerContext();
    assert.ok(context, 'should fall back to ledger');
    assert.equal(context.name, '\u8427\u708e');
    assert.equal(context.realm, '\u6597\u8005\u4e09\u661f');
    assert.equal(context.location, '\u4e4c\u5766\u57ce');
    assert.equal(context.status, '\u706b\u5c5e\u6027\u00b7\u4eba\u65cf\u00b7\u8427\u5bb6');
});

test('\u5efa\u8bae 3\uff1aprovider \u6709\u503c\u65f6\u4f18\u5148\u7528 provider\uff0c\u4e0d\u88ab\u515c\u5e95\u8986\u76d6', () => {
    const code = extract(CONTEXT_SLICE_START, CONTEXT_SLICE_END);
    const run = runInNewContext(`${code}; ({ npcPlayerContext, setNpcPlayerContextProvider })`, {
        agentSelfRuntime: { snapshot: () => ({ profile: { name: '\u8d26\u672c\u91cc\u7684\u540d\u5b57' } }) },
        agentWorldRuntime: { snapshot: () => ({ info: { location: '\u8d26\u672c\u91cc\u7684\u5730\u70b9' } }) },
        text: value => (typeof value === 'string' ? value.trim() : ''),
    });
    run.setNpcPlayerContextProvider(() => ({ name: 'from-bridge', location: 'from-bridge-loc' }));
    const context = run.npcPlayerContext();
    assert.equal(context.name, 'from-bridge');
    assert.equal(context.location, 'from-bridge-loc');
});

test('\u5efa\u8bae 3\uff1a\u8d26\u672c\u4e0e\u4e16\u754c\u5feb\u7167\u90fd\u7a7a\u65f6\u4ecd\u7136\u8fd4\u56de null', () => {
    const code = extract(CONTEXT_SLICE_START, CONTEXT_SLICE_END);
    const run = runInNewContext(`${code}; npcPlayerContext`, {
        agentSelfRuntime: { snapshot: () => ({ profile: {}, realm: {} }) },
        agentWorldRuntime: { snapshot: () => ({ info: {} }) },
        text: value => (typeof value === 'string' ? value.trim() : ''),
    });
    assert.equal(run(), null);
});
