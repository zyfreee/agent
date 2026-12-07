/**
 * 悬浮球：屏幕边上一颗小球，点一下竖直拉长成一根胶囊长条，条上从上到下
 * 排着 Agent 各功能的图标；点图标弹出对应功能的“只读信息窗”。
 *
 * 这个模块只管纯逻辑：图标清单、展开/收起的状态机、以及把各运行时的
 * 现状折成信息窗要显示的行与条目。DOM 结构、动画与挂载在 index.js，
 * 这里不碰 document，全部输入都可能是 undefined——没接上的功能显示“暂无”。
 * 每个栏目同时带预览（items）与全量（all）：信息窗只摆最新几条，右上角
 * 「全部」按同一个栏目弹副窗，副窗里铺 all。
 * 只从纯逻辑模块借几张贴好的标签（季节/立场/氛围/记忆标签），不引宿主层。
 */

import { STANCE_LABELS, TENSION_LABELS, eventIntro } from '../world/world-runtime.js';
import { seasonOf } from '../world/world-ops.js';
import { TAG_LABELS } from '../memory/memory-runtime.js';
import { SETTLE_CATEGORY_LABELS, SETTLE_FIELD_LABELS } from '../settle/settle-adjudicate.js';
import { KIND_LABELS } from '../plot/plot-runtime.js';
import { impactMarkHits } from '../impact/impact-executor.js';

/** 长条上从上到下的图标（球帽下面第一格就是第一项）。 */
export const ORB_ITEMS = Object.freeze([
    Object.freeze({ id: 'overview', icon: '⌂', title: '总控', hint: '模块开关与最近任务' }),
    Object.freeze({ id: 'world', icon: '◌', title: '世界运转', hint: '时间、势力与事件' }),
    Object.freeze({ id: 'map', icon: '⌘', title: '舆图', hint: '斗气大陆全图与所在地' }),
    Object.freeze({ id: 'self', icon: '◉', title: '纳戒', hint: '主角自身与随身之物' }),
    Object.freeze({ id: 'memory', icon: '✧', title: '记忆存储', hint: '大小记忆与本轮注入' }),
    Object.freeze({ id: 'npcledger', icon: '☰', title: '人物簿', hint: '人物档案与好感' }),
    Object.freeze({ id: 'npc', icon: '☯', title: 'NPC 决策', hint: '自由对话与主动联系' }),
    Object.freeze({ id: 'cold', icon: '❄', title: '冷藏推进', hint: '后台人物的推进记录' }),
    Object.freeze({ id: 'impact', icon: '⌁', title: '世界影响', hint: '世界被改成了什么样' }),
    Object.freeze({ id: 'plot', icon: '◇', title: '剧情线', hint: '埋着的钩子与还剩几步' }),
    Object.freeze({ id: 'facts', icon: '▤', title: '原著资料', hint: '设定库与注入通道' }),
    Object.freeze({ id: 'settle', icon: '⚖', title: '行动结算', hint: '本轮行动的判定与注入' }),
    Object.freeze({ id: 'mirror', icon: '⇄', title: '数据镜像', hint: '数据库桥接与 MVU 同步' }),
    Object.freeze({ id: 'journal', icon: '✎', title: '运行日志', hint: 'Agent 的运行流水' }),
    Object.freeze({ id: 'sandbox', icon: '◈', title: '开放世界', hint: '本局的口径与惯性' }),
]);

const ITEM_IDS = new Set(ORB_ITEMS.map(item => item.id));

/**
 * 球的状态机：collapsed（只有球）→ expanded（长条）；长条上可以开一个信息窗。
 * 展开时自动维持上次选中的功能；收起时连信息窗一起关掉。
 */
export function createOrbState({ initial = null } = {}) {
    let collapsed = true;
    let panelId = ITEM_IDS.has(initial) ? initial : null;
    return {
        get collapsed() { return collapsed; },
        get panelId() { return panelId; },
        get expanded() { return !collapsed; },
        expand() { collapsed = false; return this.inspect(); },
        collapse() { collapsed = true; panelId = null; return this.inspect(); },
        toggle() { return collapsed ? this.expand() : this.collapse(); },
        /** 点图标：收起状态先展开；再点同一个图标关信息窗（长条保留）。 */
        select(id) {
            if (!ITEM_IDS.has(id)) return this.inspect();
            if (collapsed) collapsed = false;
            panelId = panelId === id ? null : id;
            return this.inspect();
        },
        inspect() { return { collapsed, panelId }; },
    };
}

const EMPTY = '暂无';
/** 主信息窗每栏只摆最新/最该看的几条，全量收在 list.all 里留给右上角「全部」副窗。 */
const LIST_CAP = 4;
/** 副窗最多铺多少条：运行时本身有条数上限，这里只是兜底，防止异常数据把副窗撑爆。 */
const FULL_CAP = 200;
const ROW_CAP = 10;

function text(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : '';
}

/** 行内简介：没有短标题的长内容截断展示，全文只在详情小卡里出现。 */
function brief(value, cap) {
    const body = text(value);
    return body.length > cap ? `${body.slice(0, cap)}…` : body;
}

function row(label, value, tone) {
    return { label, value: text(value) || EMPTY, ...(tone ? { tone } : {}) };
}

function entry(head, meta, detail, ref, extra) {
    return { head: text(head), ...(text(meta) ? { meta: text(meta) } : {}), ...(text(detail) ? { detail: text(detail) } : {}), ...(ref ? { ref } : {}), ...(extra ?? {}) };
}

/** 条目引用：详情小卡按它回运行时里找活数据；拿不到 id 的条目不给引用（不可点）。 */
function ref(kind, id, extra) {
    if (id === undefined || id === null || id === '') return undefined;
    return { kind, id: String(id), ...(extra ?? {}) };
}

/**
 * 栏目：`items` 是主信息窗铺的预览（最新几条），`all` 是全量条目，`total` 是总条数。
 * 信息窗靠 total > items.length 决定要不要在栏目右上角挂「全部」，副窗直接铺 all。
 * 传进来的是排好序的全量，预览直接切前几条——排序只在调用处做一次。
 */
function list(heading, empty, all, cap = LIST_CAP) {
    const rows = Array.isArray(all) ? all.filter(Boolean) : [];
    const getPage = (offset = 0) => {
        offset = Number.isFinite(Number(offset)) ? Math.max(0, Math.min(Math.floor(Number(offset)), Math.max(0, rows.length - 1))) : 0;
        return { all: rows.slice(offset, offset + FULL_CAP), total: rows.length, offset, hasMore: offset + FULL_CAP < rows.length };
    };
    return { heading, empty, items: rows.slice(0, cap), ...getPage(), truncated: rows.length > FULL_CAP, ...(rows.length > FULL_CAP ? { getPage } : {}) };
}

function capRows(rows, cap = ROW_CAP) {
    return rows.filter(item => item.value !== EMPTY || item.tone).slice(0, cap);
}

/** 世界运转：时钟、五个信息字段、氛围、双栏事件、势力人物与任务，只读。 */
export function buildWorldPanel({ status, snapshot, clockText } = {}) {
    const info = status?.info ?? {};
    const dayNum = Number(snapshot?.clock?.day ?? status?.clock?.day);
    const season = Number.isInteger(dayNum) && dayNum >= 1 ? seasonOf(dayNum) : '';
    const rows = [row('时钟', clockText)];
    if (season) rows.push(row('季节', `${season}季`));
    for (const [field, label] of [['era', '时期'], ['location', '所在地'], ['weather', '天气'], ['reputation', '名声'], ['wanted', '通缉度']]) {
        rows.push(row(label, info[field]));
    }
    if (snapshot?.tension) rows.push(row('世界氛围', TENSION_LABELS[snapshot.tension] ?? ''));
    const today = status?.clock?.day ?? 1;
    const eventItem = (event, scope) => {
        // 标题优先；简介只铺正文里标题没覆盖的部分，标题就是正文第一句时不再抄一遍。
        const title = text(event.title);
        const intro = eventIntro(title, event.text);
        return entry(
            title || brief(event.text, 20),
            [`第 ${event.day} 天`, event.weight === 'rumor' ? '传闻' : event.weight === 'major' ? '大事' : '',
                event.pinned ? '置顶' : '', remainingDays(event.endDay, today)].filter(Boolean).join(' · '),
            intro ? brief(intro, 40) : event.basis,
            ref('event', event?.id, { scope }),
        );
    };
    // 主信息窗摆最新的几条：两栏都按登记日期倒序，新的在上。
    const near = [...(snapshot?.nearEvents ?? [])].filter(event => !event.done).sort(newestFirst);
    const world = [...(snapshot?.worldEvents ?? [])].filter(event => !event.done).sort(newestFirst);
    const factionItem = faction => entry(
        faction.name,
        [text(faction.type), STANCE_LABELS[faction.stance] ?? '中立', text(faction.leader) ? `首领 ${text(faction.leader)}` : '', `第 ${faction.updatedDay ?? faction.day ?? '?'} 天更新`].filter(Boolean).join(' · '),
        brief(faction.dynamics, 30),
        ref('faction', faction?.name),
    );
    const personItem = person => entry(
        person.name,
        brief(person.attitude, 24) || '态度未明',
        '',
        ref('person', person?.name),
    );
    const taskItem = task => {
        const overdue = task.status !== 'done' && task.endDay !== null && task.endDay !== undefined && task.endDay < today;
        return entry(
            brief(task.title, 24),
            [task.status === 'done' ? `已完成${task.doneDay ? `于第 ${task.doneDay} 天` : ''}` : overdue ? '已逾期' : remainingDays(task.endDay, today),
                `第 ${task.day} 天接`].filter(Boolean).join(' · '),
            '',
            ref('task', task?.id),
        );
    };
    const tasks = [...(snapshot?.tasks ?? [])].sort((a, b) => rankTask(a, today) - rankTask(b, today));
    const factions = [...(snapshot?.factions ?? [])].sort((a, b) => rankFaction(a) - rankFaction(b) || (b.updatedDay ?? 0) - (a.updatedDay ?? 0));
    const people = [...(snapshot?.people ?? [])].sort((a, b) => (b.updatedDay ?? 0) - (a.updatedDay ?? 0));
    return {
        title: '世界运转', icon: '◌',
        summary: clockText || EMPTY,
        rows: capRows(rows),
        lists: [
            list('附近事件', '附近没有进行中的事件。', near.map(event => eventItem(event, 'near'))),
            list('世界大事', '暂无进行中的世界大事。', world.map(event => eventItem(event, 'world'))),
            list('势力动向', '还没有剧情接触过的势力。', factions.map(factionItem)),
            list('相关人物', '还没有记过态度的人物。', people.map(personItem)),
            list('任务', '没有立下的任务。', tasks.map(taskItem)),
        ],
    };
}

/**
 * 事件两栏都按“最新登记”排：置顶的排最前（那是明确要留着看的），
 * 其余按日期倒序，同一天按编号倒序（e12 在 e9 前面）。
 */
function newestFirst(a, b) {
    return (b?.pinned === true) - (a?.pinned === true)
        || (Number(b?.day) || 0) - (Number(a?.day) || 0)
        || String(b?.id ?? '').localeCompare(String(a?.id ?? ''), 'zh', { numeric: true });
}

const FACTION_STANCE_RANK = Object.freeze({ hostile: 0, wary: 1, allied: 2, friendly: 3, neutral: 4 });

function rankFaction(faction) {
    return FACTION_STANCE_RANK[faction?.stance] ?? 2;
}

function remainingDays(endDay, today) {
    if (endDay === null || endDay === undefined) return '';
    return endDay < today ? '已逾期' : `剩 ${endDay - today + 1} 天`;
}

function rankTask(task, today) {
    if (task.status === 'done') return 2;
    if (task.endDay !== null && task.endDay !== undefined && task.endDay < today) return 0;
    return 1;
}

/** 主角标签九项：与纳戒账本的 profile 字段一一对应，顺序也照账本来。
 *  纳戒面板页里这些标签空着也显示「—」，悬浮球信息窗同样空着也显示「暂无」，保证两边内容齐全。 */
const SELF_PROFILE_ROWS = Object.freeze([
    Object.freeze(['name', '姓名']),
    Object.freeze(['gender', '性别']),
    Object.freeze(['age', '年龄']),
    Object.freeze(['race', '种族']),
    Object.freeze(['origin', '出身']),
    Object.freeze(['affiliation', '所属']),
    Object.freeze(['attribute', '斗气属性']),
    Object.freeze(['talent', '天赋']),
    Object.freeze(['appearance', '外貌']),
]);

/** 纳戒：主角标签、境界、金币、功法斗技与各清单，只读。 */
export function buildSelfPanel({ status, snapshot } = {}) {
    const profile = status?.profile ?? {};
    const realm = `${text(status?.realm?.realm)}${text(status?.realm?.stage)}`;
    // 各栏都带全量：主信息窗只摆前几条，右上角「全部」按同一个栏目弹副窗。
    const titles = [...(snapshot?.titles ?? [])];
    // 条目带 ref（kind self + 所属清单 + 条目 id）：悬浮球信息窗里点开详情小卡，与其他栏同款。
    // 称号是纯字符串没有 id，用称号文本本身当引用键（账本里称号不重复）。
    /* v1.26：条目正文不能空着——正文（note）没记时，退到「品阶 · 来历」这类已有字段，
       免得功法/斗技卡只剩名字一行，看着像没数据。 */
    const entryDetail = (...parts) => {
        const text = parts.map(part => String(part ?? '').trim()).filter(Boolean).join(' · ');
        return text;
    };
    const martialItem = list => item => entry(
        `${item.name}${item.grade ? `（${item.grade}）` : ''}`,
        item.type,
        String(item.note ?? '').trim() || entryDetail(item.source, item.realm) || '（未记来历）',
        ref('self', item?.id, { list }),
    );
    const techniques = [...(snapshot?.techniques ?? [])];
    const skills = [...(snapshot?.skills ?? [])];
    const equipment = [...(snapshot?.equipment ?? [])];
    const treasures = [...(snapshot?.treasures ?? [])];
    const recipes = [...(snapshot?.recipes ?? [])];
    const items = [...(snapshot?.items ?? [])].sort((a, b) => (b.equipped === true) - (a.equipped === true) || b.count - a.count);
    const goals = [...(snapshot?.goals ?? [])].sort((a, b) => (a.done === true) - (b.done === true) || (a.priority === '主线' ? 0 : 1) - (b.priority === '主线' ? 0 : 1));
    const crafts = (snapshot?.crafts ?? []).filter(job => job.status === 'open');
    // 主角标签照账本九项全列（不过 capRows：空着也显示「暂无」，与纳戒面板对齐）；
    // 境界与各计数行走 capRows，空栏不占位。
    const rows = [
        ...SELF_PROFILE_ROWS.map(([field, label]) => row(label, profile[field])),
        ...capRows([
            row('境界', realm),
            row('金币', status?.gold !== undefined ? String(status.gold) : ''),
            row('称号', status?.titles ? `${status.titles} 个` : ''),
            row('功法 · 斗技', status?.techniques !== undefined ? `${status.techniques} · ${status.skills}` : ''),
            row('装备', status?.equipment !== undefined ? `${status.equipment} 件` : ''),
            row('天材地宝', status?.treasures !== undefined ? `${status.treasures} 件` : ''),
            row('行囊', status?.items !== undefined ? `${status.items} 件` : ''),
            row('炼丹 · 炼制中', status?.recipes !== undefined ? `${status.recipes} · ${status.crafting ?? 0}` : ''),
            row('进行中目标', status?.goals !== undefined ? `${status.goals} 个` : ''),
        ]),
    ];
    return {
        title: '纳戒', icon: '◉',
        summary: [`第 ${status?.day ?? '?'} 天`, text(profile.name) || '（未命名）', realm || '（无境界）'].filter(Boolean).join(' · '),
        rows,
        lists: [
            list('称号', '还没有称号。', titles.map(title => entry(title, '', '', ref('self', title, { list: 'titles' })))),
            list('功法', '还没有修行的功法。', techniques.map(martialItem('techniques'))),
            list('斗技', '还没有学会的斗技。', skills.map(martialItem('skills'))),
            list('装备', '还没有穿戴任何装备。', equipment.map(item => entry(
                `${item.name}${item.grade ? `（${item.grade}）` : ''}`,
                item.type, item.note, ref('self', item?.id, { list: 'equipment' }),
            ))),
            list('天材地宝', '还没有天材地宝。', treasures.map(item => entry(
                `${item.name}${item.grade ? `（${item.grade}）` : ''}`,
                item.type, item.note, ref('self', item?.id, { list: 'treasures' }),
            ))),
            list('行囊', '行囊空空如也。', items.map(item => entry(
                `${item.equipped ? '[装备中] ' : ''}${item.name}${item.grade ? `（${item.grade}）` : ''} ×${item.count}`,
                item.category, item.note, ref('self', item?.id, { list: 'items' }),
            ))),
            list('炼丹', '还没有掌握丹方。', recipes.map(recipe => entry(
                `${recipe.name}${recipe.grade ? `（${recipe.grade}）` : ''}`,
                recipe.craft, recipe.note, ref('self', recipe?.id, { list: 'recipes' }),
            ))),
            list('炼制中', '没有进行中的炼制。', crafts.map(job => {
                const overdue = job.endDay !== null && job.endDay !== undefined && job.endDay < (status?.day ?? 0);
                return entry(
                    `${job.craft || '炼制'}·${job.name}${job.count > 1 ? `×${job.count}` : ''}`,
                    [`第 ${job.startDay ?? '?'} 天开工`, job.endDay !== null && job.endDay !== undefined ? (overdue ? '已超期' : `剩 ${job.endDay - (status?.day ?? 0) + 1} 天`) : ''].filter(Boolean).join(' · '),
                    job.note, ref('self', job?.id, { list: 'crafts' }),
                );
            })),
            list('目标', '还没有立下目标。', goals.map(goal => entry(
                `${goal.done ? '[已达成] ' : goal.priority === '主线' ? '★ ' : '· '}${goal.title || goal.text}`,
                [goal.due, goal.title && goal.text && goal.title !== goal.text ? goal.text : '', goal.source].filter(Boolean).join(' · '),
                '', ref('self', goal?.id, { list: 'goals' }),
            ))),
        ],
    };
}

const FAVOR_SCALE = Object.freeze([
    Object.freeze({ min: -100, max: -60, label: '死敌' }),
    Object.freeze({ min: -59, max: -20, label: '敌意' }),
    Object.freeze({ min: -19, max: 0, label: '冷淡' }),
    Object.freeze({ min: 1, max: 20, label: '眼熟' }),
    Object.freeze({ min: 21, max: 45, label: '友善' }),
    Object.freeze({ min: 46, max: 70, label: '亲近' }),
    Object.freeze({ min: 71, max: 90, label: '信任' }),
    Object.freeze({ min: 91, max: 100, label: '生死之交' }),
]);

function favorLabel(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '';
    for (const band of FAVOR_SCALE) if (number >= band.min && number <= band.max) return band.label;
    return number === 0 ? '冷淡' : '';
}

/** 好感的呈现面：数值、档位、最近一次增减与此刻情绪——球上只看这四样，明细留在小卡里。 */
function favorFace(record) {
    const value = Math.max(-100, Math.min(100, Math.round(Number(record?.favor) || 0)));
    const log = Array.isArray(record?.favorLog) ? record.favorLog : [];
    const lastDelta = Number(log.at(-1)?.delta);
    const mood = (Array.isArray(record?.moods) ? record.moods : [])
        .map(item => text(item?.label))
        .filter(Boolean)
        .slice(0, 2)
        .join('、');
    return {
        value,
        label: favorLabel(value) || '未定',
        delta: Number.isFinite(lastDelta) ? Math.round(lastDelta) : 0,
        ...(mood ? { mood } : {}),
    };
}

/** 人物簿：档案计数、亲近/生分两人、主动联系队列与人物一览，只读。 */
export function buildNpcPanel({ status, records, reachout = [] } = {}) {
    // 人物簿的 list() 已经把“重要 / 最近活动”排前面，主窗取前几条就是最该看的几个人。
    const people = [...(records ?? [])];
    const pending = Array.isArray(reachout) ? reachout : [];
    // 好感排行只在这里算一次：谁最亲近、谁最生分，是玩家最想知道的两头。
    const ranked = people
        .map(record => ({ name: text(record?.name), favor: Math.round(Number(record?.favor) || 0) }))
        .filter(item => item.name)
        .sort((left, right) => right.favor - left.favor);
    const closest = ranked[0];
    const coldest = ranked.length > 1 ? ranked[ranked.length - 1] : null;
    const rows = capRows([
        row('档案总数', status?.total !== undefined ? `${status.total} 人` : ''),
        row('在场', status?.present !== undefined ? `${status.present} 人` : ''),
        row('重要', status?.important !== undefined ? `${status.important} 人` : ''),
        row('想找你', pending.length ? `${pending.length} 人` : '—', pending.length ? '有人排队等着来找你' : ''),
        closest ? row('最亲近', `${closest.name} ${closest.favor > 0 ? '+' : ''}${closest.favor}`) : null,
        coldest ? row('最生分', `${coldest.name} ${coldest.favor > 0 ? '+' : ''}${coldest.favor}`) : null,
    ].filter(Boolean));
    // 最近谁变了：把各人 favorLog 的最后一笔并起来按世界天倒排——好感是累计值，
    // 只有这种“谁刚对你怎么改了看法”的横切面才能看出这局的关系在往哪走。
    const moves = people
        .map(record => {
            const last = Array.isArray(record?.favorLog) ? record.favorLog.at(-1) : null;
            const delta = Math.round(Number(last?.delta) || 0);
            if (!last || !delta) return null;
            return { name: text(record?.name), delta, day: Number(last.day), reason: text(last.reason) };
        })
        .filter(Boolean)
        .sort((left, right) => (Number.isFinite(right.day) ? right.day : -1) - (Number.isFinite(left.day) ? left.day : -1))
        .slice(0, 6)
        .map(item => entry(
            item.name,
            `${item.delta > 0 ? '+' : ''}${item.delta}${item.reason ? ` · ${item.reason}` : ''}`,
            Number.isFinite(item.day) ? `第 ${item.day} 天` : '',
            ref('npc', item.name),
        ));
    // 主动联系队列：条目带 { kind: 'reachout' } 引用，点击应约在 index.js 的条目卡点击里特判。
    const reachoutEntries = pending.map(item => entry(
        item?.npcId ?? '（未知名）',
        [item?.reason || '', item?.opening ? `「${String(item.opening).slice(0, 36)}${String(item.opening).length > 36 ? '…' : ''}」` : ''].filter(Boolean).join(' · '),
        '有人想主动来找你，点开应约',
        { kind: 'reachout', id: item?.id },
    ));
    return {
        title: '人物簿', icon: '☰',
        summary: status?.total ? `记了 ${status.total} 人，在场 ${status.present} 人` : '还没有人物档案。',
        rows,
        lists: [
            ...(reachoutEntries.length ? [list('待他来找你', '', reachoutEntries)] : []),
            // 最近谁改了对你的看法：好感是慢变量，这里只给最近几笔增减，看的是方向。
            ...(moves.length ? [list('最近的态度', '', moves)] : []),
            list('人物一览', '还没有人物档案。正文里出现的人会记在这里。', people.map(record => entry(
                record.name,
                [record.presence, record.importance, record.location ? `@${record.location}` : ''].filter(Boolean).join(' · '),
                record.identity,
                ref('npc', record?.name),
                { favor: favorFace(record) },
            ))),
        ],
    };
}

/** 冷藏推进：勾选名单（带自行活动标签与近况）与待确认草稿，只读。 */
export function buildColdPanel({ status, records, lastFloor } = {}) {
    const selected = Array.isArray(status?.selected) ? status.selected : [];
    const pending = (status?.previews ?? []).filter(item => item.status === 'pending');
    const byName = new Map((Array.isArray(records) ? records : []).filter(record => record?.name).map(record => [record.name, record]));
    const rows = capRows([
        row('冷藏中', `${selected.length} 人`),
        row('待确认草稿', `${pending.length} 份`),
    ]);
    return {
        title: '冷藏推进', icon: '❄',
        summary: selected.length ? `${selected.length} 人在后台生活，${pending.length} 份草稿待确认。` : '还没有勾选冷藏人物。',
        rows,
        lists: [
            // 主栏目一行只放：名字＋标签（自行/新）＋@位置＋第N天；活动长内容点行弹小卡看「近况」。
            list('冷藏名单', '没有勾选冷藏人物。', selected.map(name => {
                const record = byName.get(name);
                const logEntries = Array.isArray(record?.log) ? record.log : [];
                const coldEntry = [...logEntries].reverse().find(item => item?.src === '冷藏') ?? null;
                const coldTouched = Array.isArray(record?.coldTouch?.fields) && record.coldTouch.fields.length;
                const latest = logEntries.at(-1) ?? null;
                const isNew = Boolean(coldEntry && Number.isInteger(coldEntry.floor) && Number.isInteger(lastFloor) && lastFloor - coldEntry.floor <= 1);
                const when = coldEntry?.day ?? latest?.day ?? null;
                return entry(
                    name,
                    [
                        coldEntry || coldTouched ? '自行' : '',
                        isNew ? '新' : '',
                        record?.location ? `@${record.location}` : '',
                        when !== null && when !== undefined ? `第${when}天` : '',
                    ].filter(Boolean).join(' · '),
                    undefined,
                    ref('npc', name),
                );
            })),
            list('待确认草稿', '没有待确认的草稿。', pending.map(item => entry(
                item.name, item.id, '', ref('cold', item?.id, { name: item?.name }),
            ))),
        ],
    };
}

const IMPACT_WEIGHT = Object.freeze({ world: '世界级', major: '大事', minor: '小事' });

/** 证据链驳回的理由：给玩家看的是“为什么没站住”，不是机器码。键与 impact-select 的 judgeImpactHits 对齐。 */
const DROP_REASON = Object.freeze({
    no_such_record: '账本里没这条',
    duplicate: '同一条报了两遍',
    not_sunk: '已经不是埋着的了',
    no_seed_or_trigger: '没写因或没写等什么',
    why_incomplete: '理由没同时说到因和场面',
    evidence_not_found: '原文里找不到这句',
});

/**
 * 回响：一条影响落成之后，它在世界上留下的所有痕迹。
 *
 * 五个来源分开算、合成一张单子，因为它们是五种不同的“留下了什么”：
 * - 余波：落成时派生出来的子影响（「余波：X」），parent 指回这条；
 * - 世界事件：世界台账里 basis 带「影响#编号」的那条；
 * - 剧情线：落成时推进的线索（结构化存在 record.echoes 里，不再靠读 detail 反推）；
 * - 人物：人物簿里 impactRefs 含这条编号的人；
 * - 正文：这条影响被写进过提示词（注入历史里有）。
 * 一条影响还没落成时也有回响可看：被谁记着、有没有真进过正文。
 * 纯函数，不碰运行时，数据由调用方灌进来（测试直接喂）。
 */
export function buildImpactEchoes({ record = null, records = [], events = [], threads = [], npcs = [], injected = [], history = [] } = {}) {
    const id = text(record?.id);
    if (!id) return { count: 0, rows: [], items: [] };
    const marked = String(id).replace(/^#/, '');
    // 编号比对走带边界的统一匹配器（impact-executor 导出）：裸 includes 会让 i1 认领
    // i12/i100 的痕迹（'影响#i12'.includes('影响#i1') 为真），一局超过 10 条影响后回响虚报。
    const sameImpact = value => impactMarkHits(value, marked) || impactMarkHits(value, id);
    const items = [];
    // 1) 余波子影响：只在直接子代，孙辈算在那条余波自己头上，免得一棵树全挂在祖宗下。
    const ripples = (Array.isArray(records) ? records : [])
        .filter(item => String(item?.parent ?? '') === id && item?.id !== id)
        .map(item => ({ kind: 'ripple', id: item.id, title: item.title || item.id, day: item.day, note: item.materialized ? '已落成' : '还没落成' }));
    // 2) 世界事件：basis 上的短标记是脚本写死的，认它比认标题可靠。
    const eventHits = (Array.isArray(events) ? events : [])
        .filter(item => sameImpact(item?.basis))
        .map(item => ({ kind: 'event', id: item.id, title: item.title || item.id, day: item.day, note: item.done ? '已了结' : '还在演' }));
    // 3) 剧情线：优先读落成时存下的结构化痕迹；读不到就退回扫描 detail 里的「受「标题」推动」。
    const stored = Array.isArray(record?.echoes) ? record.echoes : [];
    const threadEchoes = stored.filter(item => item?.kind === 'thread').map(item => ({
        kind: 'thread', id: item.id || '', title: item.title || item.id || '剧情线', day: item.day, note: item.note || '',
    }));
    if (!threadEchoes.length && record?.title) {
        const needle = `受「${text(record.title)}」推动`;
        for (const thread of Array.isArray(threads) ? threads : []) {
            if (String(thread?.detail ?? '').includes(needle)) {
                threadEchoes.push({ kind: 'thread', id: thread.id || '', title: thread.title || thread.id || '剧情线', day: thread.day, note: '被这条推动过' });
            }
        }
    }
    // 4) 人物：落成时波及的 + 人物簿里自己记下被这条影响动过的（两边都收，去重）。
    const npcEchoes = [];
    for (const item of stored.filter(row => row?.kind === 'npc')) {
        if (item?.id || item?.title) npcEchoes.push({ kind: 'npc', id: item.id || item.title, title: item.title || item.id, day: item.day, note: item.note || '' });
    }
    for (const person of Array.isArray(npcs) ? npcs : []) {
        const refs = Array.isArray(person?.impactRefs) ? person.impactRefs : [];
        const hit = refs.find(ref => String(ref?.id ?? '').replace(/^#/, '') === marked);
        if (!hit) continue;
        const name = person?.name || hit.name || '某人';
        if (npcEchoes.some(item => item.id === name)) continue;
        npcEchoes.push({ kind: 'npc', id: name, title: name, day: hit.day, note: hit.note || '被这条影响动过' });
    }
    // 5) 正文：注入历史里有编号就算“真进过正文”，只有最近一轮时也算。
    const injectedNow = (Array.isArray(injected) ? injected : []).some(value => String(value ?? '').replace(/^#/, '') === marked);
    const rounds = (Array.isArray(history) ? history : []).filter(round => (round?.ids ?? []).some(value => String(value ?? '').replace(/^#/, '') === marked)).length;
    items.push(...ripples, ...eventHits, ...threadEchoes, ...npcEchoes);
    const rows = [];
    if (ripples.length) rows.push(row('余波', `${ripples.length} 条`));
    if (eventHits.length) rows.push(row('世界事件', eventHits.map(item => item.id).join('、')));
    if (threadEchoes.length) rows.push(row('剧情线', threadEchoes.map(item => (item.note ? `${item.title}（${item.note}）` : item.title)).join('、')));
    if (npcEchoes.length) rows.push(row('人物', npcEchoes.map(item => (item.note && item.note !== '被这条影响动过' ? `${item.title}（${item.note}）` : item.title)).join('、')));
    rows.push(row('正文', injectedNow ? '这一轮写进去了' : rounds ? `写过 ${rounds} 轮` : '还没写过'));
    return {
        count: items.length,
        // 悬浮球清单行用的短标签：「回响 3」之外再给一句人话，说明动静落在哪。
        summary: [
            eventHits.length ? `世界 ${eventHits.length}` : '',
            threadEchoes.length ? `剧情线 ${threadEchoes.length}` : '',
            npcEchoes.length ? `人物 ${npcEchoes.length}` : '',
            ripples.length ? `余波 ${ripples.length}` : '',
        ].filter(Boolean).join(' · '),
        rows,
        items,
    };
}

/** 世界影响：账本计数、进行中、待发酵与已落成的后果，只读；数据都来自影响页同一套运行时。 */
/**
 * 落成之后到底落在哪儿：有世界事件就报事件号；没有世界事件的影响（只动了人/身家的那些）
 * 要说清落在人物簿还是纳戒，别一律写成「世界事件」——玩家会去世界台账里找一个不存在的号。
 */
function impactSeat(record) {
    const types = new Set((Array.isArray(record?.effects) ? record.effects : []).map(effect => effect?.type));
    if (types.has('self') && types.has('npc')) return '人物簿与纳戒';
    if (types.has('self')) return '纳戒';
    if (types.has('npc')) return '人物簿';
    return '世界事件';
}

export function buildImpactPanel({ status, records, pending = [], materialized = [], last = null, injection = null, materialize = null, all = [], answers = null, echoSource = null, dropped = [] } = {}) {
    const active = [...(records ?? [])];
    // 回响：每条影响落成后留下的痕迹，按编号现算；没有 echoSource 时退回空表（老调用方不受影响）。
    const echoOf = (record) => {
        if (!echoSource || !record) return null;
        try {
            return buildImpactEchoes({ ...echoSource, record });
        } catch { return null; }
    };
    const echoMeta = (record) => {
        const echoes = echoOf(record);
        if (!echoes || !echoes.items.length) return '';
        return `回响 ${echoes.count}${echoes.summary ? `（${echoes.summary}）` : ''}`;
    };
    // 传闻口径的单子单独露一行：哪些事只是风声、落成时不会点名，玩家要能一眼看出来。
    const rumorsAll = (Array.isArray(all) ? all : []).filter(record => record?.certainty === 'rumor');
    const pendingRows = Array.isArray(pending) ? pending : [];
    const doneRows = Array.isArray(materialized) ? materialized : [];
    const today = Number(status?.day) || 0;
    const lastValue = last
        ? `第 ${last.day} 天 · 记 ${last.applied?.length ?? 0} 条${last.rejected?.length ? ` · 拒 ${last.rejected.length} 条` : ''}${last.materializeError ? ' · 落成失败' : ''}`
        : '还没跑过';
    const materializeValue = materialize?.error
        ? `失败：${brief(materialize.error, 18)}`
        : materialize
            ? `落成 ${(materialize.rows ?? []).filter(item => item.status === 'materialized').length} 条${materialize.threads?.length ? ` · 剧情线 ${materialize.threads.length} 条` : ''}${materialize.chain?.length ? ` · 余波 ${materialize.chain.length} 条` : ''}`
            : '还没跑过';
    // 从存档读回来的注入一定已经随生成结束清空了，别再说「已写进去」——加一句「已随生成清空」。
    const injectionValue = injection
        ? (injection.status === 'injected'
            ? `已写 ${injection.usedIds?.length ?? 0} 条（${injection.via === 'llm' ? '模型挑选' : '按分量'}）${injection.cleared ? ' · 已随生成清空' : ''}`
            : injection.status === 'skipped' ? '这一幕用不上旧账' : '没有可写的影响')
        : '还没挑过';
    // 埋着的因在 pendingRows 里已经有自己那一栏，这里把它从「进行中」的计数里摘出去，
    // 否则同一批记录在两行里重复计数，玩家会以为记了两笔。
    const actingRows = active.filter(record => record.state !== 'sunk');
    const rumorRows = (rumorsAll.length ? rumorsAll : [...active, ...pendingRows]).filter(record => record.certainty === 'rumor');
    // 被驳回的命中：只留最近几条，且必须真带编号（没有编号的行说不出是哪一条）。
    const droppedRows = (Array.isArray(dropped) ? dropped : [])
        .filter(item => item && item.ref)
        .slice(0, 6);
    // 三问是每条影响自己的属性：悬浮球列表里的每一行也带「对原著 / 以后」两截，
    // 玩家不点详情就能看到“这条动了原著没有、以后什么时候发作”。
    const answerOf = (record) => {
        if (!answers || typeof answers !== 'object') return { canon: '', future: '' };
        const item = answers[record?.id];
        return item && typeof item === 'object' ? item : { canon: '', future: '' };
    };
    const canonLine = (record) => {
        const answer = answerOf(record);
        if (!answer.canon) return '';
        return `原著：${brief(answer.canon, 40)}`;
    };
    const futureLine = (record) => {
        const answer = answerOf(record);
        return answer.future ? `以后：${brief(answer.future, 60)}` : '';
    };
    // 回响总账：所有影响留下的痕迹条数之和（同一条影响只算一次）。只为给玩家一个“这局到底动没动世界”的量。
    const echoTotal = echoSource
        ? [...new Map([...active, ...doneRows].map(record => [record?.id ?? record?.title, record])).values()]
            .reduce((sum, record) => sum + (echoOf(record)?.count ?? 0), 0)
        : 0;
    const rows = capRows([
        row('记账日', status?.day !== undefined ? `第 ${status.day} 天` : ''),
        row('已对账到', status?.decidedFloor !== undefined ? `第 ${status.decidedFloor} 楼` : ''),
        row('进行中', `${actingRows.length} 条`),
        row('埋着的因', `${pendingRows.length} 条`, pendingRows.length ? 'warn' : undefined),
        row('已落成', `${doneRows.length} 条`),
        // 回响总账：这局所有影响在世界里留下的痕迹加起来有多少，静悄悄的一局这个数就是 0。
        ...(echoTotal ? [row('回响', `${echoTotal} 处`)] : []),
        row('传闻', rumorRows.length ? `${rumorRows.length} 条（落成不点名）` : ''),
        row('上次记录', lastValue),
        row('落成', materializeValue),
        row('本幕注入', injectionValue),
        row('已了结', status?.closed !== undefined ? `${status.closed} 条` : ''),
        row('档案', status?.archived !== undefined ? `${status.archived} 条` : ''),
    ]);
    return {
        title: '世界影响', icon: '⌁',
        summary: `第 ${status?.day ?? 1} 天 · 进行中 ${actingRows.length} · 埋着 ${pendingRows.length}${doneRows.length ? ` · 已落成 ${doneRows.length}` : ''}${materialize?.error ? ' · 落成失败' : ''}`,
        rows,
        lists: [
            // 埋着的因在下面「待发酵」单独有一栏，这里只列明面上已经在演的那些，
            // 否则同一条会同时出现在两栏里，玩家会以为记了两笔。
            list('进行中的影响', '没有进行中的影响。', active.filter(record => record.state !== 'sunk').map(record => entry(
                brief(record.title, 24),
                [`第 ${record.day} 天`, IMPACT_WEIGHT[record.weight] ?? '小事', record.target, record.materialized ? `已落成 ${record.outcomeEventId || '世界事件'}` : '', echoMeta(record)].filter(Boolean).join(' · '),
                [canonLine(record), futureLine(record)].filter(Boolean).join('\n') || '',
                ref('impact', record?.id ?? record?.title),
            ))),
            // 待发酵按天数排，最近的先露出来；点行进详情小卡可以看全文。
            // 埋着的因没有排期（时间不再驱动它），所以第一格写「埋着等场面」而不是「第 null 天」。
            // 埋着的因：时间不再驱动它们，所以标题不再叫「待发酵」，只说“埋着、等场面”。
            // 埋着的因不再有排期：时间不驱动它，所以第一格只写「埋着等场面」，不写天数也不用「随时」。
            list('埋着的因（等着撞上场面）', '没有埋着的因。', pendingRows
                .slice()
                .sort((a, b) => (Number(a.ripenDay) || 0) - (Number(b.ripenDay) || 0))
                .map(record => entry(
                    brief(record.title, 24),
                    ['埋着等场面', IMPACT_WEIGHT[record.weight] ?? '小事', record.target].filter(Boolean).join(' · '),
                    [canonLine(record), futureLine(record)].filter(Boolean).join('\n') || '',
                    ref('impact', record?.id ?? record?.title),
                ))),
            list('传闻（落成不点名）', '没有压成传闻的影响。', rumorRows.map(record => entry(
                brief(record.title, 24),
                [`第 ${record.ripenDay ?? record.day} 天`, record.state === 'ripened' ? '已应验' : '未应验', IMPACT_WEIGHT[record.weight] ?? '小事'].filter(Boolean).join(' · '),
                [canonLine(record), futureLine(record), record.detail || ''].filter(Boolean).join('\n'),
                ref('impact', record?.id ?? record?.title),
            ))),
            list('已落成的后果', '还没有落成世界事件的影响。', doneRows.map(record => entry(
                brief(record.title, 24),
                // 只动人和身家的影响不落世界事件，别把它写成「→ 世界事件」骗人。
                [`→ ${record.outcomeEventId || impactSeat(record)}`, `第 ${record.materializedDay ?? record.day} 天`, echoMeta(record)].filter(Boolean).join(' · '),
                [canonLine(record), record.resolution || ''].filter(Boolean).join('\n'),
                ref('impact', record?.id ?? record?.title),
            ))),
            // 判定官报了、证据链没让过的：留在这儿是为了让玩家看见“模型想认领哪条、凭什么没认”。
            // 不写这一栏，玩家只会看到“这一轮什么都没发生”，根本不知道判定官试过。
            ...(droppedRows.length ? [list('判定官报了、证据链没让过', '', droppedRows.map(item => entry(
                brief(item.title, 24),
                [`#${item.ref}`, DROP_REASON[item.reason] ?? brief(item.reason, 12)].filter(Boolean).join(' · '),
                '',
                undefined,
            )))] : []),
        ],
    };
}

/** 剧情线：本幕要往哪走 + 每条还开着的线埋了什么、被什么推着、还剩几天、有没有被世界影响动过。 */
export function buildPlotPanel({ status, snapshot } = {}) {
    const threads = Array.isArray(snapshot?.threads) ? snapshot.threads : [];
    const today = Number(status?.day) || Number(snapshot?.day) || 0;
    const open = threads.filter(thread => thread?.status === 'open');
    // 超期没回收的排最前：这些才是“该给个交代了”的线，玩家比谁都该先看见。
    const hungDays = thread => {
        const day = Number(thread?.day);
        return Number.isFinite(day) && today > day ? today - day : 0;
    };
    const overdue = thread => thread?.dueDay !== null && thread?.dueDay !== undefined && Number(thread.dueDay) < today;
    const sorted = open.slice().sort((left, right) => {
        const gap = Number(overdue(right)) - Number(overdue(left));
        if (gap) return gap;
        return hungDays(right) - hungDays(left);
    });
    // 「还剩几步」：有到期日的算天数，没排期的就明说“看场合，不按日子”——和 /impact why 同一口径。
    const remainText = thread => {
        if (thread?.dueDay === null || thread?.dueDay === undefined) return '没排期，看场合';
        const due = Number(thread.dueDay);
        if (!Number.isFinite(due)) return '';
        if (due < today) return `已超 ${today - due} 天`;
        return `还剩 ${due - today} 天`;
    };
    const touchedCount = open.filter(thread => text(thread?.fromImpact)).length;
    const rows = capRows([
        row('开放线索', `${open.length} 条`),
        row('超期未收', status?.overdue !== undefined ? `${status.overdue} 条` : ''),
        row('本幕目标', brief(status?.plan?.goal, 18)),
        row('下一步', brief(status?.plan?.next, 18)),
        row('被影响推动', touchedCount ? `${touchedCount} 条` : ''),
        row('已回收', status?.threads?.resolved !== undefined ? `${status.threads.resolved} 条` : ''),
    ]);
    const main = list('还开着的线', '没有开着的线索。正文里埋的钩子、没解开的谜、没算完的恩怨会记在这里。', sorted.map(thread => {
        const kind = KIND_LABELS[thread?.kind] ?? '';
        const pushed = text(thread?.fromImpact) ? '影响推动' : '';
        const hung = hungDays(thread) > 0 ? `已悬 ${hungDays(thread)} 天` : '';
        return entry(
            `${thread?.id ?? ''}「${brief(thread?.title, 20)}」`.trim(),
            [kind, remainText(thread), pushed, hung].filter(Boolean).join(' · '),
            brief(thread?.detail || thread?.basis, 60),
            ref('plot', thread?.id, { title: thread?.title }),
            // 走了多少天／有没有到期日单独带出去：小卡里要写清楚“为什么是这个天数”。
            { plotDue: thread?.dueDay ?? null, plotDay: thread?.day ?? null },
        );
    }));
    // 第二栏只放被世界影响推过的线：这是“世界影响真的动了故事线”的直证，别的窗看不到。
    const pushedAll = open.filter(thread => text(thread?.fromImpact));
    const lists = [main];
    if (pushedAll.length) {
        lists.push(list('被世界影响推动过', '', pushedAll.map(thread => entry(
            brief(thread?.title, 20),
            [`影响 ${String(thread.fromImpact).trim()}`, remainText(thread)].filter(Boolean).join(' · '),
            brief(thread?.detail, 60),
            ref('plot', thread?.id, { title: thread?.title }),
            { plotDue: thread?.dueDay ?? null, plotDay: thread?.day ?? null },
        ))));
    }
    return {
        title: '剧情线', icon: '◇',
        summary: open.length
            ? `${open.length} 条还没收${status?.overdue ? `，其中 ${status.overdue} 条已超期` : ''}${touchedCount ? `；${touchedCount} 条被世界影响推过` : ''}。`
            : '这一局还没埋下没回收的线。',
        rows,
        lists,
    };
}

/** 原著资料：检索库与注入通道现状 + 最近一轮注入的条目，只读。 */
export function buildFactsPanel({ stats, worldbook, volume, lastInjection, entryName } = {}) {
    const inj = lastInjection && typeof lastInjection === 'object' ? lastInjection : null;
    const injTime = inj && Number.isFinite(inj.at) ? new Date(inj.at).toLocaleTimeString('zh-CN', { hour12: false }) : '';
    const injState = !inj ? ''
        : inj.status === 'failed' ? '注入失败'
        : inj.status === 'empty' ? '本轮未命中'
        : inj.status === 'injected' ? (inj.cleared ? '已清理' : '仍在提示词里')
        : '';
    const rows = capRows([
        row('世界书', worldbook, worldbook ? undefined : 'warn'),
        row('索引', stats?.total ? `${stats.total} 条` : '', stats?.total ? undefined : 'warn'),
        row('当前卷', volume?.label, volume?.label ? undefined : 'warn'),
        row('卷数', stats?.volumes ? `${Object.keys(stats.volumes).length} 卷` : ''),
        row('缺卷号', stats?.missingVolume !== undefined ? `${stats.missingVolume} 条` : ''),
    ]);
    const injRows = capRows([
        row('上次注入', inj ? `${inj.usedIds?.length ?? 0} 条 · ${inj.chars ?? 0} 字${injTime ? ` · ${injTime}` : ''}` : '', inj?.status === 'failed' ? 'warn' : undefined),
        row('状态', injState, inj?.status === 'failed' ? 'warn' : undefined),
    ]);
    const usedIds = Array.isArray(inj?.usedIds) ? inj.usedIds : [];
    return {
        title: '原著资料', icon: '▤',
        summary: inj?.status === 'injected'
            ? `上一轮注入了 ${usedIds.length} 条原著设定（${inj.chars ?? 0} 字）${inj.cleared ? '，已随生成结束清理。' : '。'}`
            : inj?.status === 'failed' ? '上一轮注入失败，详情见设置页。'
            : inj ? '上一轮没有挑中可注入的原著条目。'
            : stats?.total ? `索引 ${stats.total} 条，当前${volume?.label ?? '未定卷'}。` : '检索库是空的，先在设置里导入世界书。',
        rows: [...rows, ...injRows],
        lists: [list('注入的原著条目', '最近一轮没有注入原著条目。', usedIds.map(uid => entry(
            `#${uid} ${typeof entryName === 'function' ? (entryName(uid) || `#${uid}`) : `#${uid}`}`,
            '本轮进入正文提示词',
            '',
            ref('fact', uid),
        )))],
    };
}

/** 记忆存储：两层计数、记忆清单与「本轮已注入」区（仿原著资料的注入记录），只读。 */
export function buildMemoryPanel({ status, snapshot, lastInjection } = {}) {
    const byTier = status?.byTier ?? {};
    const all = [...(snapshot?.entries ?? [])];
    const rank = (a, b) => (b.weight === 'major') - (a.weight === 'major') || (b.day ?? 0) - (a.day ?? 0);
    const memoryItem = item => entry(
        // 主页面只放短标题（老数据没有 title 才回退截断正文）；全文在详情弹卡里。
        `${item.supersededBy ? '◇ ' : ''}${item.weight === 'major' ? '★ ' : ''}${item.title ? brief(item.title, 18) : brief(item.text, 24)}`,
        [`第 ${item.day ?? '?'} 天`, TAG_LABELS[item.tag] ?? '', item.supersededBy ? `已替代→${item.supersededBy}` : ''].filter(Boolean).join(' · '),
        '',
        ref('memory', item?.id, { tier: item?.tier }),
    );
    const inj = lastInjection && typeof lastInjection === 'object' ? lastInjection : null;
    const injIds = Array.isArray(inj?.ids) ? inj.ids : [];
    const injTime = inj && Number.isFinite(inj.at) ? new Date(inj.at).toLocaleTimeString('zh-CN', { hour12: false }) : '';
    const injSource = inj?.source === 'recall' ? '召回决定' : inj?.source === 'keyword' ? '关键词兜底' : '';
    const injState = !inj ? ''
        : inj.status === 'empty' ? '本轮未注入'
        : inj.status === 'injected' ? (inj.cleared ? '已清理' : '仍在提示词里')
        : '';
    const rows = capRows([
        row('记忆总数', status?.total !== undefined ? `${status.total} 条` : ''),
        row('大记忆', byTier.big?.total !== undefined ? `${byTier.big.total} 条` : ''),
        row('小记忆', byTier.small?.total !== undefined ? `${byTier.small.total} 条` : ''),
        status?.superseded ? row('已被覆盖', `${status.superseded} 条（默认不召回，账仍在）`) : null,
        inj ? row('上次注入', `${injSource}${injSource ? ' · ' : ''}${injIds.length} 条 · ${inj.chars ?? 0} 字${injTime ? ` · ${injTime}` : ''}`) : null,
        injState ? row('注入状态', injState) : null,
    ].filter(Boolean));
    const injectedItems = (Array.isArray(inj?.entries) ? inj.entries : []).map(item => entry(
        `${item.weight === 'major' ? '★ ' : ''}${item.title ? brief(item.title, 18) : brief(item.text, 24)}`,
        [`第 ${item.day ?? '?'} 天`, '本轮已注入'].filter(Boolean).join(' · '),
        '',
        ref('memory', item?.id, { tier: item?.tier }),
    ));
    return {
        title: '记忆存储', icon: '✧',
        summary: inj?.status === 'injected'
            ? `本轮注入了 ${injIds.length} 条记忆（${injSource || '按需召回'}），${inj.cleared ? '已随生成结束清理。' : '仍在提示词里。'}`
            : inj?.status === 'empty' ? '本轮没有记忆进入正文提示词。'
            : status?.total ? `记着 ${status.total} 条记忆，大记忆 ${byTier.big?.total ?? 0} 条、小记忆 ${byTier.small?.total ?? 0} 条。` : '还没有记下任何记忆。',
        rows,
        lists: [
            list('已注入的记忆', '本轮没有记忆进入正文提示词。', injectedItems),
            list('大记忆', '还没有大记忆。', all.filter(entry => entry.tier === 'big').sort(rank).map(memoryItem)),
            list('小记忆', '还没有小记忆。', all.filter(entry => entry.tier === 'small').sort(rank).map(memoryItem)),
        ],
    };
}

const BRIDGE_LABELS = Object.freeze({ ready: '已连接', missing: '未检测到脚本', off: '已关闭', error: '异常' });

function shortTime(value) {
    if (typeof value !== 'string' || !value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** 数据镜像：数据库桥接与 MVU 同步的现状，只读。 */
export function buildMirrorPanel({ bridge, mvu } = {}) {
    const bridgeState = bridge?.status ? (BRIDGE_LABELS[bridge.status] ?? bridge.status) : '';
    const rows = capRows([
        row('数据库桥接', bridgeState, bridge?.status === 'error' || bridge?.status === 'missing' ? 'warn' : undefined),
        row('桥接表', bridge?.tables !== undefined && bridge?.enabled ? `${bridge.tables} 张` : ''),
        row('桥接说明', bridge?.message, bridge?.status === 'error' ? 'warn' : undefined),
        row('MVU 同步', mvu ? (mvu.present ? `已写入 ${mvu.namespace}` : '未检测到 MVU 主脚本') : ''),
        row('上次同步', shortTime(mvu?.lastSyncAt)),
        row('同步异常', mvu?.lastError, mvu?.lastError ? 'warn' : undefined),
    ]);
    return {
        title: '数据镜像', icon: '⇄',
        summary: bridgeState === '已连接' ? '纳戒与世界台账正在镜像到数据库表格。'
            : bridgeState === '已关闭' ? '数据库桥接已关闭，只走聊天存档。'
            : bridgeState === '未检测到脚本' ? '没找到数据库脚本，数据只走聊天存档。'
            : bridgeState === '异常' ? '数据库桥接出错了，数据仍在聊天存档里。'
            : '镜像状态还没有载入。',
        rows,
        lists: [],
    };
}

const JOURNAL_EVENTS = Object.freeze({
    task_start: '任务开始', stage_start: '阶段开始', stage_complete: '阶段完成', stage_failed: '阶段失败',
    task_cancelled: '任务取消', candidate_ready: '候选就绪', quality_rejected: '质量门拦截', narrative_rejected: '叙述门拦截',
    awaiting_message_evidence: '等消息确认', commit_complete: '提交完成', commit_uncertain: '提交存疑',
    npc_plan_reassessment_requested: 'NPC 计划重估', npc_plan_reassessment_duplicate: '重估重复', npc_plan_reassessment_blocked: '重估受阻',
    npc_plan_reassessment_cleared: '重估解除', npc_plan_candidates_invalidated: 'NPC 候选作废',
    narrative_candidates_invalidated: '正文候选作废', history_changed_after_commit: '提交后历史变动', history_candidate_invalidated: '历史候选作废',
    turn_self_decide: '纳戒决定', turn_memory_decide: '记忆总结', turn_npc_record: '人物记账', turn_world_decision: '世界推进',
    turn_impact_decide: '影响记录', turn_settle_adjudicate: '行动结算', turn_facts_inject: '原著注入', turn_lite_settle: '总结算',
    turn_fact_check: '正文核验', turn_plot_decision: '剧情决定', npc_consistency: '一致性体检', npc_unbacked_change: '无依据变动', npc_exp_auto_condense: '经历精简',
});
const JOURNAL_OUTCOMES = Object.freeze({
    completed: '完成', processing: '进行中', aborted: '中止', aborted_before_stage: '未开始就中止',
    achieved: '达成', not_achieved: '未达成', budget_exhausted: '预算耗尽', candidate_ready_not_committed: '候选未提交',
    awaiting_message_evidence: '等消息确认', quality_rejected: '被拦截', narrative_rejected: '被拦截',
    npc_plan_changed: '计划已变', npc_plan_changed_after_message: '计划已变', unapproved_setting_use: '未授权设定',
    skipped: '快筛跳过', already_decided: '本楼已核验',
});

/** 运行日志：审计流水倒序看最近几条，只读。 */
export function buildJournalPanel({ records } = {}) {
    const recent = [...(Array.isArray(records) ? records : [])].reverse();
    const journalItem = record => entry(
        JOURNAL_EVENTS[record.event] ?? record.event,
        [JOURNAL_OUTCOMES[record.outcome] ?? record.outcome,
            record.stage ?? '',
            record.taskId ? `任务 ${record.taskId}` : '',
            shortTime(Number.isFinite(record.timestamp) ? new Date(record.timestamp).toISOString() : '')].filter(Boolean).join(' · '),
    );
    return {
        title: '运行日志', icon: '✎',
        summary: records?.length ? `审计流水记到 ${records.length} 条，最近的最上面。` : '还没有运行流水。跑过回合后这里会有记录。',
        rows: [],
        lists: [list('最近流水', '还没有运行流水。跑过回合后这里会有记录。', recent.map(journalItem))],
    };
}

/** 开放世界：本局口径，只读。开关关＝功能不存在（图标已隐藏），这是兜底文案。 */
export function buildSandboxPanel({ enabled, read } = {}) {
    if (enabled === false) {
        return {
            title: '开放世界', icon: '◈',
            summary: '开放世界已关闭：本局按主线口径运行，原著节点到点发生。',
            rows: [], lists: [],
        };
    }
    if (!read || read.status !== 'ready') {
        return {
            title: '开放世界', icon: '◈',
            summary: '本局还没有口径记录，进入对话后建立。',
            rows: [], lists: [],
        };
    }
    const last = Array.isArray(read.history) ? read.history.at(-1) : null;
    const inertiaLabel = { strong: '强 · 世界推着走', medium: '中 · 有人介入才偏离', weak: '弱 · 不再自动发生' }[read.inertia] ?? read.inertia;
    const rows = capRows([
        row('本局口径', read.mode === 'sandbox' ? '开放世界' : read.mode === 'mainline' ? '主线' : ''),
        row('惯性', inertiaLabel),
        row('原著角色自主', read.canonCharactersAutonomous === false ? '否' : '是'),
        row('口径切换', last ? `共 ${read.history.length} 次，最近 ${last.from === 'sandbox' ? '开放世界' : '主线'} → ${last.to === 'sandbox' ? '开放世界' : '主线'}` : '本局没切过'),
    ]);
    return {
        title: '开放世界', icon: '◈',
        summary: read.mode === 'sandbox' ? '本局按开放世界口径运行。' : '本局按主线口径运行。',
        rows,
        lists: [],
    };
}

/** 总控窗常驻的调用渠道：每轮生成前后基本都会跑的模型调用，按一轮里的发生顺序排。 */
/** 每个仪表盘模块自己名下的调用渠道：标记直接标在模块行尾，一眼看清哪路没调/在调。 */
/** 每个仪表盘模块自己名下的调用渠道：标记直接标在模块行尾，一眼看清哪路没调/在调。
 *  key 是调用流水里的登记标签（markOf 靠它对号）；short 是行尾多个记号并排时的短名（常显，列才对得齐），
 *  悬停标题里始终是全名。
 *  advanced: true 的渠道是进阶版专属调用（正文核验、剧情决定），完整版/简略版不挂标记。
 *  reroll: 该渠道的重roll 圆圈箭头（id 对应 index.js 侧 ORB_OVERVIEW_REROLLS）——箭头挂在
 *  自己的渠道标记上，一行两路请求就有两枚箭头，点了算哪路一目了然。 */
const MODULE_CHANNELS = Object.freeze({
    // 原著设定每轮的真实调用是选条员，登记标签是「事实检索」（facts-select 调 complete 时不报标签，
    // 由 index.js 兜底命名）；「世界判定官」是世界影响生成前那次判定，挂在影响行。
    facts: [{ key: '事实检索', short: '选条', reroll: { id: 'factsselect', hint: '重roll 选条' } }, { key: '正文核验', short: '核验', advanced: true, reroll: { id: 'facts', hint: '重roll 核验' } }],
    action: [{ key: '行动结算', short: '判定', reroll: { id: 'action', hint: '重roll 判定（预览，不注入）' } }],
    memory: [{ key: '记忆召回', short: '召回', reroll: { id: 'recall', hint: '重roll 召回' } }, { key: '记忆决定', short: '决定', reroll: { id: 'memory', hint: '重roll 决定' } }],
    world: [{ key: '世界决定', short: '决定', reroll: { id: 'world', hint: '重roll 决定' } }],
    plot: [{ key: '剧情决定', short: '决定', advanced: true, reroll: { id: 'plot', hint: '重roll 决定' } }],
    npc: [{ key: '人物记录', short: '记录', reroll: { id: 'npc', hint: '重记这一楼' } }],
    self: [{ key: '纳戒决定', short: '决定', reroll: { id: 'self', hint: '重roll 决定' } }],
    impact: [{ key: '世界判定官', short: '判定', reroll: { id: 'impactpick', hint: '重roll 判定（这一轮撞没撞上埋下的因）' } }, { key: '影响决定', short: '决定', reroll: { id: 'impact', hint: '重记这一楼' } }],
});

/** 简略版总控不按模块拼行：直接铺两条合并调用；行内说明随各功能开关动态增减分路。 */
const LITE_OVERVIEW_ROWS = Object.freeze([
    Object.freeze({ label: '素材总挑选', kind: 'pick', all: '原著／影响／记忆', emptyText: '生成前 · 三路全关，本轮不挑' }),
    Object.freeze({ label: '行动结算', kind: 'action', all: '生成前 · 行动判定独立调用', emptyText: '已关闭，本轮不判定' }),
    Object.freeze({ label: '总结算', kind: 'settle', all: '人物／世界／影响／纳戒／记忆', emptyText: '生成后 · 五账全关，本轮不记' }),
]);

/**
 * 总控行尾「重roll 圆圈箭头」：挂在各渠道标记上（reroll 字段），箭头即它重跑的那一路。
 * 模块行的渠道重roll 定义就写在 MODULE_CHANNELS 各渠道上；简略版三行没有渠道表，按行类对号这里。
 */
const LITE_REROLL_ACTIONS = Object.freeze({
    pick: Object.freeze({ id: 'litepick', hint: '重roll 挑选' }),
    action: Object.freeze({ id: 'action', hint: '重roll 判定（预览，不注入）' }),
    settle: Object.freeze({ id: 'litesettle', hint: '重roll 结算' }),
});
// 简略版标记的短名：行标签已是全名，芯片用两字短名让各路芯片等宽、箭头列对得齐。
const LITE_MARK_SHORTS = Object.freeze({ pick: '挑选', action: '判定', settle: '结算' });

/** 渠道标记的重roll 投影：busy 直接看标记自己的 running 态（同一份在途数据），在途即箭头禁用自转。 */
function markRerollAction(reroll, mark) {
    if (!reroll) return undefined;
    return { id: reroll.id, hint: reroll.hint, busy: mark.status === 'running' };
}

/**
 * 调用标记的数据面：在途转圈、最近一次 ✓ / ✗、没调过「无」。
 * 渠道之外的调用（档案抄录/记忆总结/冷藏推进/经历精简…）不进行列展示——在途的由
 * 摘要行「正在调用」播报，完结的结果在各自面板的状态行里看。
 */
function buildMarkOf({ calls, active }) {
    const log = Array.isArray(calls) ? calls : [];
    const inFlight = Array.isArray(active) ? active.filter(item => typeof item === 'string' && item) : [];
    const byLabel = new Map();
    for (const item of log) {
        const key = typeof item?.label === 'string' && item.label ? item.label : '未标注调用';
        if (!byLabel.has(key)) byLabel.set(key, []);
        byLabel.get(key).push(item);
    }
    return label => {
        if (inFlight.includes(label)) return { label, status: 'running', detail: '调用中' };
        const list = byLabel.get(label);
        if (!list?.length) return { label, status: 'none', detail: '未调用' };
        const last = list.at(-1);
        const time = typeof last?.at === 'string' ? new Date(last.at).toLocaleTimeString() : '';
        if (last?.ok === true) return { label, status: 'ok', detail: time };
        // 失败标记带齐详情字段：点击可弹详情小卡（手机没有悬停，点击是唯一入口）。
        return {
            label, status: 'failed',
            detail: `${last?.error || '失败'}（${time}）`,
            at: typeof last?.at === 'string' ? last.at : '',
            error: String(last?.error ?? '失败'),
            model: typeof last?.model === 'string' ? last.model : '',
            endpoint: typeof last?.endpoint === 'string' ? last.endpoint : '',
            body: typeof last?.body === 'string' ? last.body : '',
        };
    };
}

function buildModuleMarks({ modules, calls, active, mode }) {
    const markOf = buildMarkOf({ calls, active });
    const advanced = mode === 'advanced';
    const marks = new Map();
    for (const module of modules) {
        // 进阶版专属渠道（advanced: true）在完整版/简略版下不占标记位：那路调用运行时已关，
        // 留着只会永远显示「无」。
        const channels = (Array.isArray(MODULE_CHANNELS[module?.id]) ? MODULE_CHANNELS[module.id] : [])
            .filter(channel => !channel?.advanced || advanced);
        if (channels.length) {
            marks.set(module.id, channels.map(channel => {
                // 渠道兼容两种写法：旧式纯标签字符串，或 { key, short, reroll }（短名常显、箭头挂渠道）。
                const key = typeof channel === 'string' ? channel : channel?.key;
                const mark = markOf(key);
                const short = typeof channel === 'object' && channel?.short ? channel.short : undefined;
                const reroll = typeof channel === 'object' ? markRerollAction(channel.reroll, mark) : undefined;
                return { ...mark, ...(short ? { short } : {}), ...(reroll ? { reroll } : {}) };
            }));
        }
    }
    return marks;
}

/** 最近一次失败调用折成总控首行：置顶一眼看到，行内只留一句短话（哪路 · 状态码 · 时间）——
 *  长文本全收进详情小卡（ref，点击弹卡，手机没有悬停），完整原因也在行的悬停提示上。
 *  失败之后同一路再成功过（重roll恢复）：行降为 muted 灰并缀「· 已恢复」，不再拉着警报的脸。 */
function lastFailureRow(calls) {
    const log = Array.isArray(calls) ? calls : [];
    for (let index = log.length - 1; index >= 0; index -= 1) {
        const item = log[index];
        if (item?.ok !== false) continue;
        const time = typeof item.at === 'string' ? new Date(item.at).toLocaleTimeString() : '';
        const error = String(item.error ?? '').trim() || '失败';
        const statusPart = Number.isFinite(item.status) ? ` · HTTP ${item.status}` : '';
        const label = item.label ?? '未标注调用';
        // 失败之后这一路有没有成功过：有＝已被重roll（或自动重试）修复，行降调。
        const recovered = log.slice(index + 1).some(entry => entry?.label === label && entry?.ok === true);
        return {
            label: '上次失败',
            value: `${label}${statusPart}（${time}）${recovered ? ' · 已恢复' : ''}`,
            tone: recovered ? 'muted' : 'warn',
            // 不带 marks：不占 9rem 定宽槽位，值列占满整行（详情在弹卡与悬停里）。
            hint: `${label}：${error}${typeof item.body === 'string' && item.body ? `　响应体：${item.body}` : ''}（${time}）${recovered ? '　已由后续调用恢复' : ''}`,
            ref: {
                kind: 'callfail',
                id: `${label}@${item.at ?? index}`,
                label,
                time, model: typeof item.model === 'string' ? item.model : '',
                status: Number.isFinite(item.status) ? item.status : null,
                endpoint: typeof item.endpoint === 'string' ? item.endpoint : '',
                error, body: typeof item.body === 'string' ? item.body : '',
                recovered,
            },
        };
    }
    return null;
}

/** 总控：完整版按各模块开关铺行、行尾挂自己渠道的实时标记；简略版固定三行，行的分路清单跟着各功能开关变。
 *  重roll 箭头挂在渠道标记的 reroll 字段上（模块行来自 MODULE_CHANNELS，简略版来自 LITE_REROLL_ACTIONS）。
 *  最近一次失败调用折成「上次失败」行置顶（没有失败就不加行）。 */
export function buildOverviewPanel({ dashboard, calls, active, mode, litePickParts, liteSettleParts } = {}) {
    const inFlight = Array.isArray(active) ? active.filter(item => typeof item === 'string' && item) : [];
    const running = inFlight.length ? ` · 正在调用：${inFlight.join('、')}` : '';
    const failure = lastFailureRow(calls);
    const withFailure = rows => capRows(failure ? [failure, ...rows] : rows, 24);
    if (mode === 'lite') {
        const markOf = buildMarkOf({ calls, active });
        const pickParts = Array.isArray(litePickParts) ? litePickParts : null;
        const settleParts = Array.isArray(liteSettleParts) ? liteSettleParts : null;
        const actionOn = (Array.isArray(dashboard?.modules) ? dashboard.modules : []).find(module => module?.id === 'action')?.enabled === true;
        const liteMark = (label, kind, alive) => {
            const mark = markOf(label);
            return alive ? [{ ...mark, short: LITE_MARK_SHORTS[kind], reroll: markRerollAction(LITE_REROLL_ACTIONS[kind], mark) }] : [];
        };
        const rows = LITE_OVERVIEW_ROWS.map(row => {
            if (row.kind === 'action') {
                return { label: row.label, value: actionOn ? row.all : row.emptyText, marks: liteMark(row.label, 'action', actionOn) };
            }
            const parts = row.kind === 'pick' ? pickParts : settleParts;
            const alive = parts === null || parts.length > 0;
            const shown = parts === null ? row.all : parts.join('／');
            return {
                label: row.label,
                value: alive ? `生成${row.kind === 'pick' ? '前' : '后'} · ${shown}${row.kind === 'pick' ? '一次挑完' : '一次记完'}` : row.emptyText,
                marks: liteMark(row.label, row.kind, alive),
            };
        });
        return {
            title: '总控', icon: '⌂', apiMode: 'lite',
            summary: dashboard
                ? `总控已开启 · 简略版${running} · 最近任务：${dashboard.taskLabel ?? '暂无任务'}`
                : '总控状态还没有载入。',
            rows: withFailure(rows),
            lists: [],
        };
    }
    const advanced = mode === 'advanced';
    const modules = Array.isArray(dashboard?.modules) ? dashboard.modules : [];
    const marks = buildModuleMarks({ modules, calls, active, mode });
    const rows = modules.map(module => ({
        label: module.title,
        // 「暂无记录」这类旧管线状态不死不活，没跑过就只报开关状态。
        value: module.state === 'idle' ? module.configuration : `${module.configuration} · ${module.label}`,
        // 已关闭的模块标记为空数组：不显示记号，但槽位占着，「已开启」列才能对齐。
        marks: module.enabled === false ? [] : (marks.get(module.id) ?? []),
    }));
    return {
        title: '总控', icon: '⌂', apiMode: advanced ? 'advanced' : 'full',
        summary: dashboard
            ? `总控${dashboard.enabled ? '已开启' : '已暂停'}${advanced ? ' · 进阶版' : ''}${running} · 最近任务：${dashboard.taskLabel ?? '暂无任务'}`
            : '总控状态还没有载入。',
        rows: withFailure(rows),
        lists: [],
    };
}

const SETTLE_STATUS_LABELS = Object.freeze({
    pending: '等待判定', injected: '判定已注入', preview: '仅预览，未注入',
    write_failed: '注入写入失败', error: '判定失败', stale: '判定已过期',
    disabled: '行动结算已关闭', none: '本轮没有可结算的行动',
    no_input: '没有行动输入', busy: '判定忙碌中', unsupported: '当前环境不支持结算',
});
const SETTLE_ACTION_LABELS = Object.freeze({
    success: '成功', partial: '部分成功', failure: '失败',
    insufficient: '依据不足', not_executed: '未执行',
});
const SETTLE_RECONCILIATION_LABELS = Object.freeze({
    pending: '待对账，未确认落账', matched: '对账一致',
    mismatch: '对账不一致', not_applicable: '无需对账',
});
const settleArray = value => Array.isArray(value) ? value.filter(Boolean) : [];

/** 候选变化与对账差异共用的纯文本值；不把物品对象折成 [object Object]。 */
function settleValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string') return text(value);
    if (!value || typeof value !== 'object') return '';
    return [text(value.name), text(value.category), text(value.itemId),
        typeof value.count === 'number' ? `数量 ${value.count}` : '',
        typeof value.value === 'number' ? String(value.value) : text(value.value)].filter(Boolean).join(' · ');
}

function settleField(item) {
    const key = text(item?.field).replace(/^player\./, '');
    const inventory = /^inventory\..+\.(count|name|category)$/.exec(key);
    const field = SETTLE_FIELD_LABELS[key] ?? (inventory ? `物品${{ count: '数量', name: '名称', category: '类别' }[inventory[1]]}` : key === 'items' ? '物品' : key || '变化');
    return [field, text(item?.name), text(item?.category), text(item?.itemId)].filter(Boolean).join(' · ');
}

function settleEffectItems(effects) {
    return settleArray(effects).map(item => {
        const value = settleValue(item.value) || '未提供';
        const change = item.type === 'set' ? `→ ${value}` : item.type === 'remove' ? `移除 ${value}`
            : `${typeof item.value === 'number' && item.value >= 0 ? '+' : ''}${value}`;
        return entry(`${settleField(item)} ${change}`, '可比对变化 · 判定候选，未确认落账', text(item.reason));
    });
}

function settleRejectedItems(rejected) {
    return settleArray(rejected).map(item => {
        const reason = typeof item === 'string' ? text(item) : text(item.reason);
        return entry(`拒收 · ${brief(reason, 30) || '未提供原因'}`, '', reason);
    });
}

function settleDifference(item) {
    if (typeof item === 'string') return text(item);
    const expected = item?.expected === null ? '未知' : settleValue(item?.expected);
    const actual = item?.actual === null ? '未知' : settleValue(item?.actual);
    return [settleField(item), expected ? `预期 ${expected}` : '', actual ? `实际 ${actual}` : '',
        text(item?.label), text(item?.reason) || text(item?.message)].filter(Boolean).join(' · ');
}

/** 行动结算只读：v2 只取审核后的 actions，绝不回退到顶层模型原文或把注入当落账。 */
export function buildSettlePanel({ lastAdjudication } = {}) {
    const record = lastAdjudication && typeof lastAdjudication === 'object' && !Array.isArray(lastAdjudication) ? lastAdjudication : null;
    if (!record) return {
        title: '行动结算', icon: '⚖',
        summary: '还没有判定过。生成前判定员会直判这一轮的行动结果并注入正文提示词。',
        rows: [], lists: [list('本轮变化', '没有数值变化。', [])],
    };
    const multi = Array.isArray(record.actions);
    const actions = settleArray(record.actions);
    const label = SETTLE_CATEGORY_LABELS[record.category] ?? '行动判定';
    const state = SETTLE_STATUS_LABELS[record.status] ?? '判定状态未明';
    const warning = ['write_failed', 'error', 'stale', 'unsupported'].includes(record.status);
    // cleared 只说明提示词通道清理，不覆盖失败、过期、预览等判定状态。
    const channel = record.cleared ? '已随生成结束清理'
        : record.status === 'injected' ? '仍在提示词里' : '未确认有有效注入';
    const reconciliation = SETTLE_RECONCILIATION_LABELS[record.reconciliation?.status] ?? '未记录对账，未确认落账';
    const effects = multi ? actions.flatMap(action => settleArray(action.effects)) : settleArray(record.effects);
    const rejected = multi ? actions.flatMap(action => settleArray(action.rejected)) : settleArray(record.rejected);
    const time = Number.isFinite(record.at) ? new Date(record.at).toLocaleTimeString('zh-CN', { hour12: false }) : '';
    const rows = capRows([
        row('状态', state, warning ? 'warn' : undefined),
        multi ? row('行动', `${actions.length} 项`) : row('判定类别', label),
        ...(!multi ? [row('结果', brief(record.outcome, 30) || '（无）'), row('判定理由', brief(record.note, 30))] : []),
        row('数值变化', `${effects.length} 条判定候选${rejected.length ? `（另有 ${rejected.length} 条被脚本拦下）` : ''}，未确认落账`),
        row('对账', reconciliation, record.reconciliation?.status === 'mismatch' ? 'warn' : undefined),
        row('注入通道', channel), row('时间', time),
    ]);
    const lists = multi ? actions.map((action, index) => {
        const actionState = SETTLE_ACTION_LABELS[action.status] ?? '行动状态未明';
        const review = action.approved === true ? '审核通过' : action.approved === false ? '审核拒收' : '未记录审核状态';
        const blocked = text(action.blockedReason);
        const title = action.approved === false ? `${SETTLE_CATEGORY_LABELS[action.category] ?? '行动判定'} · 未通过复核`
            : text(action.label) || SETTLE_CATEGORY_LABELS[action.category] || '行动判定';
        return list(`${index + 1}. ${title}`, '暂无行动详情。', [
            entry('行动状态', [actionState, review, SETTLE_CATEGORY_LABELS[action.category] ?? '行动判定'].join(' · '), action.approved === false ? '' : text(action.evidence)),
            entry('结果', '', text(action.outcome) || '（无）'),
            ...settleArray(action.consequences).map(consequence => entry('文字后果', '', text(consequence))),
            ...settleEffectItems(action.effects),
            ...settleRejectedItems(action.rejected),
            ...(blocked ? [entry('拒收原因', '', blocked)] : []),
        ]);
    }) : [
        list('本轮变化', '没有数值变化。', settleEffectItems(effects)),
        ...(rejected.length ? [list('被脚本拦下', '', settleRejectedItems(rejected))] : []),
    ];
    if (multi && !actions.length) lists.push(list('本轮行动', '没有审核后的行动记录。', []));
    const differences = settleArray(record.reconciliation?.differences);
    if (differences.length) lists.push(list('对账差异', '', differences.map(item => entry('差异', '', settleDifference(item)))));
    return {
        title: '行动结算', icon: '⚖',
        summary: record.status === 'unsupported' ? `当前环境不支持结算：${brief(record.summary, 40) || '沙盒口径下行动结算不参与，切回正式口径后恢复'}`
            : multi ? `${state} · ${actions.length} 项行动 · ${channel}。`
            : record.status === 'error' ? `上次判定失败：${brief(record.summary, 40)}`
            : record.status === 'none' ? '本轮没有可结算的行动。'
            : `${state}（${label}）：${brief(record.outcome, 40)} · ${channel}。`,
        rows, lists,
    };
}

/** NPC 决策：待处理的主动联系（点条目应约开聊）与可对话的人物（点条目直接找他聊）。 */
export function buildNpcDecisionPanel({ reachout = [], reachoutStatus = null, chatEnabled = true, reachoutEnabled = false, records = [] } = {}) {
    const pending = Array.isArray(reachout) ? reachout : [];
    const people = (Array.isArray(records) ? records : []).filter(record => record?.name);
    const chatty = people.filter(record => record.presence === '在场' || (record.reachable === true || (typeof record.reachable === 'string' && record.reachable.trim() && record.reachable.trim() !== '不可')));
    const reachoutEntries = pending.map(item => entry(
        item?.npcId ?? '（未知名）',
        [item?.reason || '', item?.opening ? `「${String(item.opening).slice(0, 36)}${String(item.opening).length > 36 ? '…' : ''}」` : ''].filter(Boolean).join(' · '),
        '有人想主动来找你，点开应约',
        { kind: 'reachout', id: item?.id },
    ));
    const chatEntries = chatty.slice(0, 8).map(record => entry(
        record.name,
        [`${favorLabel(record.favor)}（${Number(record.favor) || 0}）`, record.presence === '在场' ? '当面' : '传讯'].filter(Boolean).join(' · '),
        record.identity,
        { kind: 'npc-chat', id: record.name },
    ));
    const rows = capRows([
        row('待他来找你', pending.length ? `${pending.length} 人` : '—', pending.length ? '有人排队等着来找你' : ''),
        row('可对话的人', `${chatty.length} 人`),
        row('自由对话', chatEnabled ? '开' : '关'),
        row('主动联系', reachoutEnabled ? (reachoutStatus?.quiet?.active ? '开·勿扰中' : '开') : '关'),
        row('本轮额度', reachoutStatus ? `剩 ${reachoutStatus.quotaLeft}/${reachoutStatus.quota}` : '—'),
    ]);
    return {
        title: 'NPC 决策', icon: '☯',
        summary: pending.length
            ? `${pending.length} 个人想来找你；可对话 ${chatty.length} 人。`
            : chatEnabled ? `没有待处理联系；可对话 ${chatty.length} 人。` : 'NPC 对话已关闭；在 NPC 决策页打开后这里列出可聊的人。',
        rows,
        lists: [
            ...(reachoutEntries.length ? [list('待他来找你', '', reachoutEntries)] : []),
            list('可对话的人', '人物簿里还没有能联系上的人。正文里出现人物并记账后，这里就能直接找他聊。', chatEntries),
        ],
    };
}

/** 舆图：不在这里画图（图是全屏浮层，要 DOM），这里只报位置与家底。 */
export function buildMapPanel(snap) {
    const s = snap && typeof snap === 'object' ? snap : null;
    if (!s || !s.totalMains) {
        return { title: '舆图', icon: '⌘', summary: '舆图数据还没接上，重开一次信息窗即可。', rows: [], lists: [] };
    }
    const here = [s.main, s.sub].filter(Boolean).join(' · ') || '斗气大陆';
    const rows = capRows([
        row('此刻所在', s.hereName || EMPTY),
        row('所属地界', here),
        row('主域', `${s.totalMains} 块`),
        row('子域', `${s.totalSubs} 块`),
        row('地标', `${s.totalPois} 处`),
    ]);
    const near = (s.near || []).slice(0, 6).map(p => entry(p.n, [p.s, p.m].filter(Boolean).join(' · '), '', { kind: 'map-poi', id: String(p.i) }));
    const mains = (s.mains || []).map(m => entry(m.n, `${m.subs} 子域 · ${m.pois} 地标`, `约 ${m.a} 平方里`));
    return {
        title: '舆图', icon: '⌘',
        summary: `身在${s.hereName || '斗气大陆'}（${here}），近旁 ${(s.near || []).length} 处地标。点「开图」看全图。`,
        rows,
        lists: [
            ...(near.length ? [list('近旁地标', '', near)] : []),
            list('主域', '暂无', mains),
        ],
    };
}

/** 一次折好十五个信息窗；输入缺哪块，哪个窗就是“暂无”状态。每个功能各吃各的输入包，互不撞字段。 */
export function buildOrbPanels(input = {}) {
    return {
        overview: buildOverviewPanel(input),
        world: buildWorldPanel(input.world),
        map: buildMapPanel(input.map),
        self: buildSelfPanel(input.self),
        memory: buildMemoryPanel(input.memory),
        npc: buildNpcDecisionPanel(input.npc ?? {}),
        npcledger: buildNpcPanel(input.npcledger),
        cold: buildColdPanel(input.cold),
        impact: buildImpactPanel(input.impact),
        plot: buildPlotPanel(input.plot),
        facts: buildFactsPanel(input.facts),
        settle: buildSettlePanel(input.settle),
        mirror: buildMirrorPanel(input.mirror),
        journal: buildJournalPanel(input.journal),
        sandbox: buildSandboxPanel(input.sandbox),
    };
}
