import { describe, expect, test } from "vitest";
import { apply, applyChange, diff, listView, localDate, revert, TodoError, type Todo } from "./todoCore";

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
