/**
 * 一次性脚本：把从 Notion 搬来的条目写成一段 SQL，在线上库跑一次（Eriq7/suixin#9）。
 * 不是产品功能，网页里没有入口。条目数据是个人内容，不进仓库（仓库是公开的）。
 *
 * 用法：
 *   node scripts/notion-import.mts <数据.json> <账号邮箱> > /tmp/notion-import.sql
 *   supabase db query --linked -f /tmp/notion-import.sql
 * 数据和生成的 SQL 都放在仓库外面，免得误提交进公开仓库。
 *
 * 只放 Notion 上没勾掉的条目。数据格式（list 按 Notion「每日随心目标」原来的顺序，priority 是「动态优先事项」，按先后成为优先 1～3）：
 *   {
 *     "list":     [{ "text": "知道日期的", "addedOn": "2026-11-03" }, { "text": "不知道日期的", "addedOn": null }],
 *     "priority": [{ "text": "…", "addedOn": null }]
 *   }
 * 同一条在 list 和 priority 里都有，只导一次，放进优先页、保留它在清单里的先后。
 *
 * 生成的 SQL 整段一起成功或一起失败。导进来的条目排在账号现有条目的上面（它们比随心里新加的早）。
 * 账号已有优先条目、或者已经有同样文字的条目（比如导过一次），就整段报错，什么都不写。
 */
import { readFileSync } from "node:fs";

/** 跟 lib/todoCore.ts 的 MAX_PRIORITY 一样。不直接 import：node 直接跑 TypeScript 时，import 要写全扩展名，类型检查又不认。 */
const MAX_PRIORITY = 3;

interface Entry {
  text: string;
  /** "YYYY-MM-DD"；null 表示「待定」。 */
  addedOn: string | null;
}

interface ImportData {
  list: Entry[];
  priority: Entry[];
}

interface ImportRow {
  text: string;
  addedOn: string | null;
  place: "list" | "priority";
  priorityRank: number | null;
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function clean(entry: Entry, today: string): Entry {
  const text = entry.text.trim();
  if (!text) throw new Error("有一条文字是空的。");
  if (entry.addedOn !== null && (!isDate(entry.addedOn) || entry.addedOn > today))
    throw new Error(`「${text}」的日期 ${entry.addedOn} 不对。`);
  return { text, addedOn: entry.addedOn };
}

/** 按清单里的先后排好要写入的条目。 */
function buildRows(data: ImportData, today: string): ImportRow[] {
  const list = data.list.map((entry) => clean(entry, today));
  const priority = data.priority.map((entry) => clean(entry, today));
  if (priority.length > MAX_PRIORITY) throw new Error(`优先最多 ${MAX_PRIORITY} 条，这里有 ${priority.length} 条。`);

  const rows: ImportRow[] = list.map((entry) => ({ ...entry, place: "list", priorityRank: null }));
  for (const [name, entries] of [["清单", list], ["优先", priority]] as const) {
    const seen = new Set<string>();
    for (const { text } of entries) {
      if (seen.has(text)) throw new Error(`「${text}」在${name}里出现了两次。`);
      seen.add(text);
    }
  }
  priority.forEach((entry, index) => {
    const inList = rows.find((row) => row.text === entry.text);
    if (inList) {
      if (entry.addedOn !== null && inList.addedOn !== null && entry.addedOn !== inList.addedOn)
        throw new Error(`「${entry.text}」在清单和优先里的日期不一样。`);
      inList.addedOn ??= entry.addedOn;
      inList.place = "priority";
      inList.priorityRank = index + 1;
    } else {
      rows.push({ ...entry, place: "priority", priorityRank: index + 1 });
    }
  });
  return rows;
}

function literal(value: string | number | null): string {
  if (value === null) return "null";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

function buildSql(rows: ImportRow[], email: string): string {
  const n = rows.length;
  const values = rows
    .map(
      (row, index) =>
        `    (${literal(row.text)}, ${row.addedOn === null ? "null" : `${literal(row.addedOn)}::date`}, ${index}, ${literal(row.place)}, ${literal(row.priorityRank)})`,
    )
    .join(",\n");
  const importsPriority = rows.some((row) => row.place === "priority");
  return `-- Notion 一次性导入（Eriq7/suixin#9），共 ${n} 条。整段一起成功或一起失败。
do $notion_import$
declare
  uid uuid;
  base integer;
  clash text;
begin
  select id into uid from auth.users where lower(email) = lower(${literal(email)});
  if uid is null then raise exception '找不到账号 %', ${literal(email)}; end if;

  create temp table notion_import (text text, added_on date, offset_in_list integer, place text, priority_rank smallint) on commit drop;
  insert into notion_import values
${values};

  ${importsPriority ? "if exists (select 1 from public.todos where user_id = uid and place = 'priority') then\n    raise exception '优先页已经有条目了，先清空优先页再导入';\n  end if;" : "-- 这次不导入优先条目。"}

  select string_agg(i.text, '、') into clash
  from notion_import i join public.todos t on t.user_id = uid and t.text = i.text;
  if clash is not null then raise exception '这些条目随心里已经有了（是不是导过一次？）：%', clash; end if;

  -- 排在现有条目上面：最后一条导入的紧挨着现在的第一条。
  select coalesce(min(position), 1) into base from public.todos where user_id = uid;
  insert into public.todos (id, user_id, text, added_on, position, place, priority_rank)
  select gen_random_uuid(), uid, text, added_on, base - ${n} + offset_in_list, place, priority_rank
  from notion_import;

  raise notice '导入了 % 条', ${n};
end $notion_import$;
`;
}

function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const [dataPath, email] = process.argv.slice(2);
if (!dataPath || !email) {
  console.error("用法：node scripts/notion-import.mts <数据.json> <账号邮箱> > /tmp/notion-import.sql");
  process.exit(1);
}
const data = JSON.parse(readFileSync(dataPath, "utf8")) as ImportData;
process.stdout.write(buildSql(buildRows({ list: data.list ?? [], priority: data.priority ?? [] }, today()), email));
