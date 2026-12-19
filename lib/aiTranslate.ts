/**
 * AI 翻译：把用户的一句话翻译成待办核心的操作，再加一句给用户看的说明。
 * 一句话执行一次，不带聊天记录。真正改清单的是待办核心，这里只负责翻译和把关。
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { APICallError, generateText, NoObjectGeneratedError, Output, RetryError, type LanguageModel } from "ai";
import { z } from "zod";
import type { Provider } from "./aiKey";
import { listView, localDate, priorityView, type Operation, type Todo } from "./todoCore";

/** 约定 AI 必须按这个格式回：一句说明，加一组操作。 */
const translationSchema = z.object({
  reply: z.string(),
  operations: z.array(z.object({ type: z.literal("add"), text: z.string() })),
});

/** 用户选的那家 AI，各固定一个便宜模型。浏览器直接调厂商，key 不经过我们的服务器。 */
export function modelFor(provider: Provider, apiKey: string): LanguageModel {
  switch (provider) {
    case "openai":
      return createOpenAI({ apiKey })("gpt-6-luna");
    case "anthropic":
      // Anthropic 要这个请求头才肯让浏览器直接调。
      return createAnthropic({ apiKey, headers: { "anthropic-dangerous-direct-browser-access": "true" } })("claude-haiku-5-5");
    case "google":
      return createGoogleGenerativeAI({ apiKey })("gemini-2.5-flash-lite");
  }
}

const SYSTEM = `你是待办清单「随心」里的助手，把用户的一句话翻译成对清单的操作。
- 现在只能新增条目：每条一个 add 操作，按用户说的先后排。
- 条目文字简短，照用户的原话，不加编号、日期或多余的字。
- 用户要的不是新增（比如修改、勾掉、删除、设优先），或者说的跟待办无关：operations 留空，在 reply 里说现在只能新增条目。
- reply 用中文写一句话，说明加了什么。`;

/** 给 AI 看的现在的条目：优先和清单，带 id；Backlog 不给。 */
function describeTodos(todos: Todo[]): string {
  const today = localDate(new Date());
  const bulleted = (rows: { todo: Todo }[]) => rows.map(({ todo }) => `- [${todo.id}] ${todo.text}`).join("\n") || "（空）";
  return `现在的优先：\n${bulleted(priorityView(todos, today))}\n\n现在的清单：\n${bulleted(listView(todos, today))}`;
}

type AddOperation = Extract<Operation, { type: "add" }>;

/** message 是可以直接给用户看的中文。 */
export class AiError extends Error {}

/** 厂商那边出的错，换成用户看得懂的一句话。 */
function toAiError(failure: unknown): AiError {
  // 重试过还是失败，看最后一次的错。
  const error = RetryError.isInstance(failure) ? failure.lastError : failure;
  // 浏览器里 fetch 直接失败（断网、被拦）是 TypeError，SDK 原样抛出来；没有状态码的 APICallError 也是没连上。
  if (error instanceof TypeError || (APICallError.isInstance(error) && error.statusCode === undefined))
    return new AiError("没连上 AI，检查一下网络再试。");
  if (!APICallError.isInstance(error)) return new AiError("AI 出错了，再试一次。");
  const status = error.statusCode;
  // Google 的 key 不对时回 400，正文里写 API_KEY_INVALID。
  if (status === 401 || status === 403 || error.responseBody?.includes("API_KEY_INVALID"))
    return new AiError("AI key 不对或者失效了，去设置里换一个。");
  if (status === 429) return new AiError("AI 那边太忙，或者账户额度用完了，过一会儿再试。");
  return new AiError(`AI 出错了，再试一次。（${status}）`);
}

export interface Translation {
  /** 给用户看的一句话。 */
  reply: string;
  operations: AddOperation[];
}

export async function translate({
  model,
  sentence,
  todos,
}: {
  model: LanguageModel;
  sentence: string;
  todos: Todo[];
}): Promise<Translation> {
  let output: z.infer<typeof translationSchema>;
  try {
    ({ output } = await generateText({
      model,
      output: Output.object({ schema: translationSchema }),
      system: SYSTEM,
      // 翻译一句话用不着多想，关掉推理，回得快。
      reasoning: "none",
      // 一句说明加几条条目，用不了多少；也防止 AI 一直写下去花用户的钱。
      maxOutputTokens: 1000,
      // 断网、key 不对不会重试；厂商忙（429、5xx）只重试一次，别让人干等。
      maxRetries: 1,
      prompt: `${describeTodos(todos)}\n\n用户说：${sentence}`,
    }));
  } catch (failure) {
    // 回的不是约定的格式，或者夹了允许范围以外的操作：整句都不执行，免得只做了一半。
    if (NoObjectGeneratedError.isInstance(failure)) throw new AiError("AI 的回答不对劲，没有执行，换个说法再试一次。");
    throw toAiError(failure);
  }
  return {
    reply: output.reply,
    operations: output.operations
      .map((op) => op.text.trim())
      .filter(Boolean)
      .map((text) => ({ type: "add", id: crypto.randomUUID(), text })),
  };
}
