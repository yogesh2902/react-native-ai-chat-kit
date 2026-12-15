import type { ToolDefinition } from './providers';
import type { ChatMessage, ToolCallPart } from './types';

export type AppToolContext = {
  /** The id of this call. */
  toolCallId: string;
  /** Aborted when the user taps Stop or leaves the chat. */
  signal: AbortSignal;
};

/**
 * A tool the model can call that runs on the phone, inside your app: read the location,
 * add a calendar event, change a setting, open a screen. Pass them as `useChat({ tools })`.
 *
 *   const tools = {
 *     open_order: defineAppTool<{ id: string }>({
 *       description: "Open one of the user's orders in the app",
 *       parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
 *       execute: ({ id }) => { navigation.navigate('Order', { id }); return 'Opened.'; },
 *     }),
 *   };
 */
export type AppTool<Args = any> = {
  /** What the tool does; the model reads this to decide when to call it. */
  description: string;
  /** JSON Schema of the arguments object. */
  parameters?: Record<string, unknown>;
  /** Run the tool. What you return (JSON) goes to the model and to the tool card as `result`. Throw to report a failure. */
  execute: (args: Args, context: AppToolContext) => unknown | Promise<unknown>;
  /** Ask the user first (Approve / Deny card). `true`, or decide per call from the arguments. */
  needsApproval?: boolean | ((args: Args) => boolean | Promise<boolean>);
  /** Text on the tool card, e.g. 'Getting your location…'. */
  label?: string | ((args: Args) => string);
  /** The question on the approval card, e.g. 'Share your location with the assistant?'. */
  approvalMessage?: string | ((args: Args) => string);
};

export type AppTools = Record<string, AppTool>;

/** Typed helper for declaring an app tool: `defineAppTool<{ city: string }>({ … })`. */
export function defineAppTool<Args = any>(tool: AppTool<Args>): AppTool<Args> {
  return tool;
}

/** What the model needs to know about the tools (sent with every request; never the functions themselves). */
export function appToolDefinitions(tools: AppTools | undefined): ToolDefinition[] | undefined {
  const list = Object.entries(tools ?? {}).map(([name, t]) => ({
    name,
    description: t.description,
    ...(t.parameters ? { parameters: t.parameters } : {}),
  }));
  return list.length ? list : undefined;
}

/** App tool calls in a message that should run now. */
export const readyAppCalls = (message: ChatMessage): ToolCallPart[] =>
  message.parts.filter((p): p is ToolCallPart => p.type === 'tool-call' && !!p.runsInApp && p.state === 'running');

export const toolText = (value: string | ((args: any) => string) | undefined, args: unknown): string | undefined => {
  try {
    return typeof value === 'function' ? value(args) : value;
  } catch {
    return undefined; // arguments the model got wrong shouldn't break the card
  }
};

const raceAbort = <T>(work: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('Stopped'));
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });

/** Run one call. Never throws: failures come back as `error`, so the model can react to them. */
export async function executeAppTool(
  tool: AppTool | undefined,
  call: ToolCallPart,
  signal: AbortSignal,
): Promise<{ result: unknown } | { error: string }> {
  if (!tool) return { error: `This version of the app has no "${call.name}" tool.` };
  try {
    const output = await raceAbort(Promise.resolve().then(() => tool.execute(call.args ?? {}, { toolCallId: call.id, signal })), signal);
    // The result travels as JSON; make sure it can, and keep exactly what the model will see.
    const json = JSON.stringify(output);
    return { result: json === undefined ? 'Done.' : JSON.parse(json) };
  } catch (e) {
    return { error: (e instanceof Error ? e.message : String(e)) || 'The tool failed.' };
  }
}
