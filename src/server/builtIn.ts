/** What the server's own tools can do that an app developer's `tools` can't. */
import type { ChatChunk } from '../types';
import type { ChatTool } from './index';

export type BuiltInTool = ChatTool & {
  builtIn: {
    /** Runs without a card in the chat. */
    hidden?: true;
    /** Sent to the app after the tool ran, e.g. the sources it found. */
    news?: (output: any) => ChatChunk[];
    /** What the card gets instead of the full output. */
    toCard?: (output: any) => unknown;
  };
};

export const builtIn = (tool: ChatTool | undefined): BuiltInTool['builtIn'] | undefined => (tool as BuiltInTool | undefined)?.builtIn;
