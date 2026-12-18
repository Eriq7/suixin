import { describe, expect, test } from "vitest";
import { apply, listView, localDate, TodoError, type Todo } from "./todoCore";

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
