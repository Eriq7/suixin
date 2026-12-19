import { describe, expect, test } from "vitest";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { AiError, translate } from "./aiTranslate";
import type { Todo } from "./todoCore";

/** 假模型：不管问什么，都回这段文字（真 AI 的结构化输出也是一段 JSON 文字）。 */
function fakeModel(reply: unknown) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: typeof reply === "string" ? reply : JSON.stringify(reply) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 20, text: 20, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

/** 假模型：一调就出错，跟真的厂商 SDK 抛的一样。 */
function failingModel(error: unknown) {
  return new MockLanguageModelV4({
    doGenerate: async () => {
      throw error;
    },
  });
}

const NO_TODOS: Todo[] = [];

function todo(id: string, text: string, place: Todo["place"], priorityRank: number | null = null): Todo {
  return {
    id,
    text,
    addedOn: "2026-12-01",
    position: 1,
    place,
    priorityRank: place === "priority" ? (priorityRank ?? 1) : null,
    doneAt: place === "done" ? "2026-12-10T10:00:00.000Z" : null,
  };
}

/** 清单里两条，优先页一条。 */
const SOME_TODOS: Todo[] = [todo("rent", "交房租", "list"), todo("dentist", "约牙医", "list"), todo("report", "写周报", "priority")];

describe("AI 翻译", () => {
  test("一句话加三条，变成三个新增，附一句说明", async () => {
    const model = fakeModel({
      reply: "加了 3 条：买牛奶、交房租、约牙医。",
      operations: [
        { type: "add", text: "买牛奶" },
        { type: "add", text: "交房租" },
        { type: "add", text: "约牙医" },
      ],
    });

    const result = await translate({ model, sentence: "加三条：买牛奶、交房租、约牙医", todos: NO_TODOS });

    expect(result.reply).toBe("加了 3 条：买牛奶、交房租、约牙医。");
    expect(result.adds.map((op) => [op.type, op.text])).toEqual([
      ["add", "买牛奶"],
      ["add", "交房租"],
      ["add", "约牙医"],
    ]);
    // 每条新增要有各自的 id，待办核心才能区分。
    expect(new Set(result.adds.map((op) => op.id)).size).toBe(3);
    // 只有新增，直接生效，不用确认。
    expect(result.pending).toEqual([]);
  });

  test("空白的条目不加，前后的空格去掉", async () => {
    const model = fakeModel({
      reply: "加了 1 条。",
      operations: [
        { type: "add", text: "  买牛奶 " },
        { type: "add", text: "   " },
      ],
    });

    const result = await translate({ model, sentence: "加一条买牛奶", todos: NO_TODOS });

    expect(result.adds.map((op) => op.text)).toEqual(["买牛奶"]);
  });

  test("回了允许范围以外的操作，整句拦下来，一条都不执行", async () => {
    const model = fakeModel({
      reply: "加了一条，删了一条。",
      operations: [
        { type: "add", text: "买牛奶" },
        { type: "dropTable", id: "abc" },
      ],
    });

    const translating = translate({ model, sentence: "加一条买牛奶，再把交房租删了", todos: NO_TODOS });

    await expect(translating).rejects.toThrow(AiError);
    await expect(translating).rejects.toThrow(/没有执行/);
  });

  test("回的不是 JSON，也拦下来", async () => {
    const model = fakeModel("好的，已经帮你加上了！");

    await expect(translate({ model, sentence: "加一条买牛奶", todos: NO_TODOS })).rejects.toThrow(AiError);
  });

  test("key 不对（401），提示去设置里换 key", async () => {
    const unauthorized = new APICallError({
      message: "invalid x-api-key",
      url: "https://api.anthropic.com/v1/messages",
      requestBodyValues: {},
      statusCode: 401,
    });

    const translating = translate({ model: failingModel(unauthorized), sentence: "加一条买牛奶", todos: NO_TODOS });

    await expect(translating).rejects.toThrow(AiError);
    await expect(translating).rejects.toThrow(/key/);
  });

  test("没连上 AI（浏览器的 fetch 直接失败），说没连上", async () => {
    const translating = translate({ model: failingModel(new TypeError("Failed to fetch")), sentence: "加一条买牛奶", todos: NO_TODOS });

    await expect(translating).rejects.toThrow(AiError);
    await expect(translating).rejects.toThrow(/没连上/);
  });

  test("AI 看得到这句话、优先和清单里的条目（带 id），看不到 Backlog", async () => {
    const model = fakeModel({ reply: "加了 1 条。", operations: [{ type: "add", text: "约牙医" }] });

    await translate({
      model,
      sentence: "加一条约牙医",
      todos: [todo("id-list", "交房租", "list"), todo("id-priority", "写周报", "priority"), todo("id-done", "买牛奶", "done")],
    });

    const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(sent).toContain("加一条约牙医");
    expect(sent).toContain("id-list");
    expect(sent).toContain("交房租");
    expect(sent).toContain("id-priority");
    expect(sent).toContain("写周报");
    expect(sent).not.toContain("买牛奶");
  });
  test("修改、勾掉、删除要先确认，列出的改动用条目原来的文字", async () => {
    const model = fakeModel({
      reply: "交房租改成交 12 月房租，勾掉约牙医，删掉写周报。",
      operations: [
        { type: "editText", id: "rent", text: "交 12 月房租" },
        { type: "complete", id: "dentist" },
        { type: "remove", id: "report" },
      ],
    });

    const result = await translate({ model, sentence: "……", todos: SOME_TODOS });

    expect(result.adds).toEqual([]);
    expect(result.pending.map(({ operation }) => [operation.type, operation.id])).toEqual([
      ["editText", "rent"],
      ["complete", "dentist"],
      ["remove", "report"],
    ]);
    // 确认卡片上列出的改动，用条目原来的文字，不靠 AI 自己的说法。
    expect(result.pending.map(({ summary }) => summary)).toEqual(["把「交房租」改成「交 12 月房租」", "勾掉「约牙医」", "删除「写周报」"]);
  });

  test("一句话里夹了新增和别的操作，新增也一起等确认，点取消就什么都不变", async () => {
    const model = fakeModel({
      reply: "加一条买牛奶，勾掉约牙医。",
      operations: [
        { type: "add", text: "买牛奶" },
        { type: "complete", id: "dentist" },
      ],
    });

    const result = await translate({ model, sentence: "加一条买牛奶，把约牙医勾掉", todos: SOME_TODOS });

    expect(result.adds).toEqual([]);
    expect(result.pending.map(({ summary }) => summary)).toEqual(["新增「买牛奶」", "勾掉「约牙医」"]);
  });

  test("设优先、取消优先也要先确认", async () => {
    const model = fakeModel({
      reply: "把交房租设为优先，写周报放回清单。",
      operations: [
        { type: "prioritize", id: "rent" },
        { type: "unprioritize", id: "report" },
      ],
    });

    const result = await translate({ model, sentence: "……", todos: SOME_TODOS });

    expect(result.adds).toEqual([]);
    expect(result.pending.map(({ summary }) => summary)).toEqual(["把「交房租」设为优先", "把「写周报」放回清单"]);
  });

  test("引用了不存在的条目，整句拦下来，说明原因", async () => {
    const model = fakeModel({
      reply: "加一条买牛奶，勾掉交水费。",
      operations: [
        { type: "add", text: "买牛奶" },
        { type: "complete", id: "no-such-id" },
      ],
    });

    const translating = translate({ model, sentence: "加一条买牛奶，把交水费勾掉", todos: SOME_TODOS });

    await expect(translating).rejects.toThrow(AiError);
    await expect(translating).rejects.toThrow(/找不到.*没有执行/);
  });

  test("Backlog 里的条目 AI 看不到，引用了也拦下来", async () => {
    const model = fakeModel({ reply: "把买牛奶改成买豆奶。", operations: [{ type: "editText", id: "milk", text: "买豆奶" }] });

    const translating = translate({ model, sentence: "把买牛奶改成买豆奶", todos: [...SOME_TODOS, todo("milk", "买牛奶", "done")] });

    await expect(translating).rejects.toThrow(/找不到/);
  });
  test("设为优先超过 3 条，整句拦下来，一条都不执行", async () => {
    const todos = [...SOME_TODOS, todo("gym", "去健身", "list"), todo("tax", "报税", "priority", 2)];
    const model = fakeModel({
      reply: "把交房租、约牙医设为优先。",
      operations: [
        { type: "prioritize", id: "rent" },
        { type: "prioritize", id: "dentist" },
      ],
    });

    const translating = translate({ model, sentence: "把交房租和约牙医设为优先", todos });

    await expect(translating).rejects.toThrow(AiError);
    await expect(translating).rejects.toThrow("优先最多放 3 条，没有执行。");
  });

  test("不合待办规则的操作（比如设优先的那条已经在优先页），整句拦下来，说是哪一条", async () => {
    const model = fakeModel({ reply: "把写周报设为优先。", operations: [{ type: "prioritize", id: "report" }] });

    await expect(translate({ model, sentence: "把写周报设为优先", todos: SOME_TODOS })).rejects.toThrow(/「写周报」.*没有执行/);
  });
});
