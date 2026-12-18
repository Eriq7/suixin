import { describe, expect, test } from "vitest";
import { apply, applyChange, backlogView, diff, doneAtLabel, listView, localDate, revert, TodoError, type Todo } from "./todoCore";

const TODAY = "2026-12-18";

function todo(overrides: Partial<Todo> & Pick<Todo, "id">): Todo {
  return { text: "写周报", addedOn: TODAY, position: 1, place: "list", priorityRank: null, doneAt: null, ...overrides };
}

describe("新增", () => {
  test("新条目放在清单最下面，加入日期是今天", () => {
    const before = [todo({ id: "a", text: "买菜", position: 1 }), todo({ id: "b", text: "跑步", position: 2 })];
    const after = apply(before, { type: "add", id: "c", text: "读书" }, TODAY);
    expect(listView(after, TODAY).map((row) => row.todo.text)).toEqual(["买菜", "跑步", "读书"]);
    expect(after.find((t) => t.id === "c")?.addedOn).toBe(TODAY);
  });

  test("空清单也能新增", () => {
    const after = apply([], { type: "add", id: "a", text: "买菜" }, TODAY);
    expect(listView(after, TODAY).map((row) => row.todo.text)).toEqual(["买菜"]);
  });

  test("去掉首尾空格", () => {
    const after = apply([], { type: "add", id: "a", text: "  买菜 " }, TODAY);
    expect(after[0].text).toBe("买菜");
  });

  test("空白文字被拒绝", () => {
    expect(() => apply([], { type: "add", id: "a", text: "   " }, TODAY)).toThrow(TodoError);
  });
});

describe("修改文字", () => {
  test("只改这一条的文字", () => {
    const before = [todo({ id: "a", text: "买菜" }), todo({ id: "b", text: "跑步", position: 2 })];
    const after = apply(before, { type: "editText", id: "a", text: "买水果" }, TODAY);
    expect(listView(after, TODAY).map((row) => row.todo.text)).toEqual(["买水果", "跑步"]);
  });

  test("不存在的条目被拒绝", () => {
    expect(() => apply([todo({ id: "a" })], { type: "editText", id: "x", text: "买菜" }, TODAY)).toThrow(TodoError);
  });

  test("改成空白被拒绝", () => {
    expect(() => apply([todo({ id: "a" })], { type: "editText", id: "a", text: " " }, TODAY)).toThrow(TodoError);
  });
});

describe("放了几天", () => {
  test("按日期差算天数，当天是 0 天", () => {
    const rows = listView([todo({ id: "a", addedOn: "2026-12-15" }), todo({ id: "b", addedOn: TODAY, position: 2 })], TODAY);
    expect(rows.map((row) => row.age)).toEqual([
      { kind: "days", days: 3, stale: false },
      { kind: "days", days: 0, stale: false },
    ]);
  });

  test("跨月、跨年也按日历天数算", () => {
    const rows = listView([todo({ id: "a", addedOn: "2025-12-31" })], "2026-03-01");
    expect(rows[0].age).toEqual({ kind: "days", days: 60, stale: true });
  });

  test("满 30 天标成放太久，29 天不标", () => {
    const rows = listView(
      [todo({ id: "a", addedOn: "2026-11-18" }), todo({ id: "b", addedOn: "2026-11-19", position: 2 })],
      TODAY,
    );
    expect(rows.map((row) => row.age)).toEqual([
      { kind: "days", days: 30, stale: true },
      { kind: "days", days: 29, stale: false },
    ]);
  });

  test("加入日期为空显示待定，不算天数也不标", () => {
    expect(listView([todo({ id: "a", addedOn: null })], TODAY)[0].age).toEqual({ kind: "pending" });
  });

  test("别的设备时钟快了一天，不显示负数", () => {
    expect(listView([todo({ id: "a", addedOn: "2026-12-19" })], TODAY)[0].age).toEqual({ kind: "days", days: 0, stale: false });
  });
});

describe("清单视图", () => {
  test("只列在清单里的条目，按先后排", () => {
    const rows = listView(
      [
        todo({ id: "a", text: "后加的", position: 5 }),
        todo({ id: "b", text: "先加的", position: 2 }),
        todo({ id: "c", text: "已完成", position: 3, place: "done", doneAt: "2026-12-17T10:00:00Z" }),
      ],
      TODAY,
    );
    expect(rows.map((row) => row.todo.text)).toEqual(["先加的", "后加的"]);
  });
});

describe("本地日期", () => {
  test("用本地时区的年月日", () => {
    expect(localDate(new Date(2026, 11, 18, 23, 30))).toBe("2026-12-18");
    expect(localDate(new Date(2026, 0, 5, 0, 1))).toBe("2026-01-05");
  });
});

describe("别的设备推来的改动", () => {
  test("新条目加进来，已有的条目整条换成新的，删掉的去掉", () => {
    const before = [todo({ id: "a", text: "买菜" }), todo({ id: "b", text: "跑步", position: 2 })];
    let after = applyChange(before, { type: "upsert", todo: todo({ id: "c", text: "读书", position: 3 }) });
    after = applyChange(after, { type: "upsert", todo: todo({ id: "a", text: "买水果" }) });
    after = applyChange(after, { type: "remove", id: "b" });
    expect(listView(after, TODAY).map((row) => row.todo.text)).toEqual(["买水果", "读书"]);
  });
});

describe("一次操作改了什么", () => {
  test("新增算 added，改文字算 updated，没动的不算", () => {
    const before = [todo({ id: "a", text: "买菜" }), todo({ id: "b", text: "跑步", position: 2 })];
    const edited = apply(before, { type: "editText", id: "a", text: "买水果" }, TODAY);
    const after = apply(edited, { type: "add", id: "c", text: "读书" }, TODAY);
    const changes = diff(before, after);
    expect(changes.added.map((t) => t.text)).toEqual(["读书"]);
    expect(changes.updated.map(({ before, after }) => [before.text, after.text])).toEqual([["买菜", "买水果"]]);
    expect(changes.removed).toEqual([]);
  });

  test("内容一样的新对象不算改动", () => {
    expect(diff([todo({ id: "a" })], [todo({ id: "a" })])).toEqual({ added: [], updated: [], removed: [] });
  });
});

describe("没存上时撤回", () => {
  test("撤掉新增和改字，同时保留别的设备刚推来的改动", () => {
    const before = [todo({ id: "a", text: "买菜" })];
    const after = apply(apply(before, { type: "add", id: "c", text: "读书" }, TODAY), { type: "editText", id: "a", text: "买水果" }, TODAY);
    const meanwhile = applyChange(after, { type: "upsert", todo: todo({ id: "x", text: "手机上加的", position: 9 }) });
    const restored = revert(meanwhile, diff(before, after));
    expect(listView(restored, TODAY).map((row) => row.todo.text)).toEqual(["买菜", "手机上加的"]);
  });
});

/** 本地时区某天某时的时间戳，测试在哪个时区跑都一样。 */
function at(year: number, month: number, day: number, hour = 12): string {
  return new Date(year, month - 1, day, hour).toISOString();
}

describe("勾完成", () => {
  test("勾掉后离开清单，进 Backlog，记下完成时间", () => {
    const before = [todo({ id: "a", text: "买菜" }), todo({ id: "b", text: "跑步", position: 2 })];
    const after = apply(before, { type: "complete", id: "a", doneAt: at(2026, 12, 18, 14) }, TODAY);
    expect(listView(after, TODAY).map((row) => row.todo.text)).toEqual(["跑步"]);
    expect(backlogView(after).map((row) => [row.todo.text, row.todo.doneAt])).toEqual([["买菜", at(2026, 12, 18, 14)]]);
  });

  test("在优先页勾掉，空出优先的位置", () => {
    const before = [todo({ id: "a", place: "priority", priorityRank: 1 })];
    const [done] = apply(before, { type: "complete", id: "a", doneAt: at(2026, 12, 18) }, TODAY);
    expect([done.place, done.priorityRank]).toEqual(["done", null]);
  });

  test("不存在的条目被拒绝", () => {
    expect(() => apply([todo({ id: "a" })], { type: "complete", id: "x", doneAt: at(2026, 12, 18) }, TODAY)).toThrow(TodoError);
  });

  test("已经勾掉的再勾被拒绝，完成时间不变", () => {
    const before = [todo({ id: "a", place: "done", doneAt: at(2026, 12, 17) })];
    expect(() => apply(before, { type: "complete", id: "a", doneAt: at(2026, 12, 18) }, TODAY)).toThrow(TodoError);
  });
});

describe("Backlog 视图", () => {
  test("按完成时间倒序，新的在上面；只列做完的", () => {
    const rows = backlogView([
      todo({ id: "a", text: "昨天做完", place: "done", doneAt: at(2026, 12, 17, 9) }),
      todo({ id: "b", text: "还没做", position: 2 }),
      todo({ id: "c", text: "今天下午做完", place: "done", doneAt: at(2026, 12, 18, 15) }),
      todo({ id: "d", text: "今天上午做完", place: "done", doneAt: at(2026, 12, 18, 9) }),
    ]);
    expect(rows.map((row) => row.todo.text)).toEqual(["今天下午做完", "今天上午做完", "昨天做完"]);
  });

  test("数据库推来的时间戳格式不一样，也按真实先后排", () => {
    const rows = backlogView([
      todo({ id: "a", text: "早", place: "done", doneAt: "2026-12-18T09:00:00+00:00" }),
      todo({ id: "b", text: "晚", place: "done", doneAt: "2026-12-18T09:30:00.5Z" }),
    ]);
    expect(rows.map((row) => row.todo.text)).toEqual(["晚", "早"]);
  });

  test("用了几天：从加入日期到完成那天的本地日期", () => {
    const rows = backlogView([
      todo({ id: "a", addedOn: "2026-11-30", place: "done", doneAt: at(2026, 12, 18, 23) }),
      todo({ id: "b", addedOn: "2026-12-18", place: "done", doneAt: at(2026, 12, 18, 0) }),
    ]);
    expect(rows.map((row) => row.daysTaken)).toEqual([18, 0]);
  });

  test("完成时间按本地时区显示，今年的不写年份", () => {
    expect(doneAtLabel(new Date(2026, 11, 18, 9, 5).toISOString(), TODAY)).toBe("12月18日 09:05");
    expect(doneAtLabel(new Date(2025, 10, 3, 20, 0).toISOString(), TODAY)).toBe("2025年11月3日 20:00");
  });

  test("加入日期待定的，不算用了几天", () => {
    expect(backlogView([todo({ id: "a", addedOn: null, place: "done", doneAt: at(2026, 12, 18) })])[0].daysTaken).toBeNull();
  });
});

describe("从 Backlog 撤回", () => {
  test("回到清单原来的位置，加入日期不变，天数接着算", () => {
    const before = [
      todo({ id: "a", text: "买菜", position: 1 }),
      todo({ id: "b", text: "跑步", position: 2, addedOn: "2026-12-01", place: "done", doneAt: at(2026, 12, 10) }),
      todo({ id: "c", text: "读书", position: 3 }),
    ];
    const after = apply(before, { type: "restore", id: "b" }, TODAY);
    expect(listView(after, TODAY).map((row) => [row.todo.text, row.age])).toEqual([
      ["买菜", { kind: "days", days: 0, stale: false }],
      ["跑步", { kind: "days", days: 17, stale: false }],
      ["读书", { kind: "days", days: 0, stale: false }],
    ]);
    expect(backlogView(after)).toEqual([]);
  });

  test("撤回后清掉完成时间", () => {
    const before = [todo({ id: "a", place: "done", doneAt: at(2026, 12, 10) })];
    expect(apply(before, { type: "restore", id: "a" }, TODAY)[0].doneAt).toBeNull();
  });

  test("不在 Backlog 里的条目被拒绝", () => {
    expect(() => apply([todo({ id: "a" })], { type: "restore", id: "a" }, TODAY)).toThrow(TodoError);
    expect(() => apply([], { type: "restore", id: "x" }, TODAY)).toThrow(TodoError);
  });
});

describe("删除", () => {
  test("彻底删掉，不出现在清单，也不进 Backlog", () => {
    const before = [todo({ id: "a", text: "买菜" }), todo({ id: "b", text: "跑步", position: 2 })];
    const after = apply(before, { type: "remove", id: "a" }, TODAY);
    expect(listView(after, TODAY).map((row) => row.todo.text)).toEqual(["跑步"]);
    expect(backlogView(after)).toEqual([]);
    expect(diff(before, after).removed.map((t) => t.text)).toEqual(["买菜"]);
  });

  test("不存在的条目被拒绝", () => {
    expect(() => apply([todo({ id: "a" })], { type: "remove", id: "x" }, TODAY)).toThrow(TodoError);
  });
});

describe("撤销", () => {
  test("撤销勾完成：回到清单原来的位置；这几秒里别的设备改的字保留", () => {
    const before = [todo({ id: "a", text: "买菜", position: 1 }), todo({ id: "b", text: "跑步", position: 2 })];
    const completed = apply(before, { type: "complete", id: "a", doneAt: at(2026, 12, 18) }, TODAY);
    const meanwhile = applyChange(completed, {
      type: "upsert",
      todo: todo({ id: "a", text: "买水果", position: 1, place: "done", doneAt: "2026-12-18T17:00:00+00:00" }),
    });
    const undone = revert(meanwhile, diff(before, completed));
    expect(listView(undone, TODAY).map((row) => row.todo.text)).toEqual(["买水果", "跑步"]);
    expect(backlogView(undone)).toEqual([]);
  });

  test("撤销删除：原样回来，加入日期和位置都不变", () => {
    const before = [todo({ id: "a", text: "买菜", addedOn: "2026-12-01", position: 1 }), todo({ id: "b", text: "跑步", position: 2 })];
    const removed = apply(before, { type: "remove", id: "a" }, TODAY);
    const undone = revert(removed, diff(before, removed));
    expect(listView(undone, TODAY).map((row) => [row.todo.text, row.age])).toEqual([
      ["买菜", { kind: "days", days: 17, stale: false }],
      ["跑步", { kind: "days", days: 0, stale: false }],
    ]);
  });

  test("这几秒里别的设备把它删了，撤销不把它变回来", () => {
    const before = [todo({ id: "a", text: "买菜" })];
    const completed = apply(before, { type: "complete", id: "a", doneAt: at(2026, 12, 18) }, TODAY);
    const meanwhile = applyChange(completed, { type: "remove", id: "a" });
    expect(revert(meanwhile, diff(before, completed))).toEqual([]);
  });
});
