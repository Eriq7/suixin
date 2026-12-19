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
import { apply, listView, localDate, MAX_PRIORITY, priorityView, TodoError, type Operation, type Todo } from "./todoCore";

/**
 * 约定 AI 必须按这个格式回：一句说明，加一组操作。不在这几种里的操作，整句都不执行。
 * 用 union 不用 discriminatedUnion：后者转成 JSON Schema 是 oneOf，OpenAI 的结构化输出不认。
 */
const translationSchema = z.object({
  reply: z.string(),
  operations: z.array(
    z.union([
      z.object({ type: z.literal("add"), text: z.string() }),
      z.object({ type: z.literal("editText"), id: z.string(), text: z.string() }),
      z.object({ type: z.literal("complete"), id: z.string() }),
      z.object({ type: z.literal("remove"), id: z.string() }),
      z.object({ type: z.literal("prioritize"), id: z.string() }),
      z.object({ type: z.literal("unprioritize"), id: z.string() }),
    ]),
  ),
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

const SYSTEM = `你是待办清单「随心」里的助手，把用户的一句话翻译成对清单的操作，按用户说的先后排。
- 新增：每条一个 add。条目文字简短，照用户的原话，不加编号、日期或多余的字。
- 修改文字 editText、勾完成 complete、删除 remove：id 只能用下面列出的条目方括号里的 id。
- 设为优先 prioritize：只能用于清单里的条目；优先最多 ${MAX_PRIORITY} 条，算上已经在优先里的。
- 取消优先 unprioritize：只能用于优先里的条目，它会放回清单。
- 用户说的条目对不上下面任何一条，或者说的跟待办无关：operations 留空，在 reply 里说明原因。
- reply 用中文写一句话，说明要做什么。只有新增时直接执行；有别的操作时，整句要用户确认后才执行。`;

/** 给 AI 看的现在的条目：优先和清单，带 id；Backlog 不给。 */
function describeTodos(todos: Todo[]): string {
  const today = localDate(new Date());
  const bulleted = (rows: { todo: Todo }[]) => rows.map(({ todo }) => `- [${todo.id}] ${todo.text}`).join("\n") || "（空）";
  return `现在的优先：\n${bulleted(priorityView(todos, today))}\n\n现在的清单：\n${bulleted(listView(todos, today))}`;
}

type AddOperation = Extract<Operation, { type: "add" }>;

/** AI 能做的操作。 */
export type AiOperation = Extract<Operation, { type: "add" | "editText" | "complete" | "remove" | "prioritize" | "unprioritize" }>;

/** 确认卡片上的一行：要做的操作，和给用户看的说明。 */
export interface PendingChange {
  operation: AiOperation;
  summary: string;
}

/** 确认卡片上那一行怎么写。text 是条目原来的文字，不靠 AI 自己的说法。 */
function summarize(operation: AiOperation, text: string): string {
  switch (operation.type) {
    case "add":
      return `新增「${operation.text}」`;
    case "editText":
      return `把「${text}」改成「${operation.text}」`;
    case "complete":
      return `勾掉「${text}」`;
    case "remove":
      return `删除「${text}」`;
    case "prioritize":
      return `把「${text}」设为优先`;
    case "unprioritize":
      return `把「${text}」放回清单`;
  }
}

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
  /** 整句只有新增时放这里，直接生效。 */
  adds: AddOperation[];
  /** 夹了新增以外的操作时，整句（连同新增）都放这里，用户点确认才执行，点取消什么都不变。 */
  pending: PendingChange[];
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
  const changes: PendingChange[] = [];
  for (const op of output.operations) {
    if (op.type === "add") {
      const text = op.text.trim();
      if (text) changes.push({ operation: { type: "add", id: crypto.randomUUID(), text }, summary: `新增「${text}」` });
      continue;
    }
    // AI 只看得到优先和清单，引用了别的（编出来的 id、Backlog 里的）整句都不执行。
    const target = todos.find((todo) => todo.id === op.id && todo.place !== "done");
    if (!target) throw new AiError("AI 说的条目在优先和清单里都找不到，没有执行，换个说法再试一次。");
    // 完成时间先填现在，用户点确认时再换成确认那一刻。
    const operation: AiOperation = op.type === "complete" ? { ...op, doneAt: new Date().toISOString() } : op;
    changes.push({ operation, summary: summarize(operation, target.text) });
  }
  const operations = changes.map((change) => change.operation);
  checkRules(todos, operations);
  const adds = operations.filter((operation): operation is AddOperation => operation.type === "add");
  return adds.length === operations.length ? { reply: output.reply, adds, pending: [] } : { reply: output.reply, adds: [], pending: changes };
}

/**
 * 先在一份副本上照执行的顺序走一遍待办核心，不合规则（优先超过 3 条、设优先的那条已经在优先页……）
 * 就整句都不执行，免得卡片确认了才报错。
 */
function checkRules(todos: Todo[], operations: AiOperation[]) {
  const today = localDate(new Date());
  let current = todos;
  // 一条条走，出错时才知道是哪一条。
  for (const operation of operations) {
    try {
      current = apply(current, operation, today);
    } catch (failure) {
      if (!(failure instanceof TodoError)) throw failure;
      // 待办核心说的「这一条」，换成条目的文字，用户才知道说的是哪条。
      const text = todos.find((todo) => todo.id === operation.id)?.text;
      const reason = failure.message.replace(/。$/, "").replace("这一条", text ? `「${text}」` : "这一条");
      throw new AiError(`${reason}，没有执行。`);
    }
  }
}
