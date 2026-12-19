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
    expect(result.operations.map((op) => [op.type, op.text])).toEqual([
      ["add", "买牛奶"],
      ["add", "交房租"],
      ["add", "约牙医"],
    ]);
    // 每条新增要有各自的 id，待办核心才能区分。
    expect(new Set(result.operations.map((op) => op.id)).size).toBe(3);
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

    expect(result.operations.map((op) => op.text)).toEqual(["买牛奶"]);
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
    const todo = (id: string, text: string, place: Todo["place"]): Todo => ({
      id,
      text,
      addedOn: "2026-12-01",
      position: 1,
      place,
      priorityRank: place === "priority" ? 1 : null,
      doneAt: place === "done" ? "2026-12-10T10:00:00.000Z" : null,
    });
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
});
