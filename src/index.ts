// Hook
export { useChat, toReplyReference, allVersions, allBranches, canContinue, DEFAULT_CONTINUE_PROMPT } from './useChat';
export type { UseChatOptions, UseChatResult, SendOptions } from './useChat';

export { useUnreadReplies } from './useUnreadReplies';
export type { RecoveryOptions } from './recovery';

// Tools that run on the phone
export { defineAppTool } from './appTools';
export type { AppTool, AppTools, AppToolContext } from './appTools';
export { createExpoDeviceTools } from './adapters/deviceTools';
export type { ExpoDeviceToolsOptions } from './adapters/deviceTools';

// Notifications for replies that finish while the app is closed
export { createExpoNotifications } from './adapters/notifications';
export type { NotificationsModule, ReplyNotifications } from './adapters/notifications';

// Charts in replies
export { Chart } from './charts/Chart';
export type { ChartProps } from './charts/Chart';
export { CHART_COLORS } from './charts/colors';
export { CHART_INSTRUCTIONS, parseChart, chartToMarkdown, formatChartValue } from './charts/spec';
export type { ChartSpec, ChartSeries, ChartType } from './charts/spec';

// Conversation history
export { useChatSessions } from './sessions/useChatSessions';
export type { UseChatSessionsOptions, UseChatSessionsResult } from './sessions/useChatSessions';
export { createKeyValueStore, createMemoryStore, deriveTitle, derivePreview } from './sessions/store';
export type { ChatStore, ChatSession, ChatSessionMeta, KeyValueStorage } from './sessions/store';
export { createRemoteStore } from './sessions/remoteStore';
export type { RemoteStore, RemoteStoreOptions } from './sessions/remoteStore';
export { groupSessionsByDate, formatSessionTime, filterSessions } from './sessions/groupSessions';
export { exportChat, messagesContain } from './sessions/export';
export type { ExportOptions } from './sessions/export';
export type { SessionGroup } from './sessions/groupSessions';

// Components
export { ChatHistory } from './components/ChatHistory';
export type { ChatHistoryProps, ChatHistoryItemRenderProps } from './components/ChatHistory';
export type {
  AttachmentPickers,
  ChatFeedbackEvent,
  ChatFeedbackHandler,
  ChatLayout,
  ChatStyles,
  MessageAction,
  NetworkMonitor,
  TypingIndicatorStyle,
  WelcomeCard,
  WelcomeConfig,
  MessageRenderers,
  ToolRendererProps,
  ToolRenderers,
  SendButtonRenderProps,
  SpeechRecognizer,
  SpeechRecognizerCallbacks,
  StopButtonRenderProps,
  TextToSpeech,
} from './components/customization';

// Adapters: attachments (image optimization) and voice
export {
  createExpoAttachmentPickers,
  createExpoSpeech,
  createExpoSpeechRecognizer,
  createExpoHaptics,
  createExpoSounds,
  createExpoDocumentViewer,
  defaultChatSounds,
  optimizeImage,
  base64ToUtf8,
} from './adapters/expo';
export type { ExpoAttachmentPickersOptions, ImageOptimizationOptions, HapticPattern, SoundSource } from './adapters/expo';
export { createWebSpeechRecognizer, isWebSpeechRecognitionAvailable } from './adapters/web';
export { toSpeakableText } from './markdown/plainText';
export { ChatThemeProvider, useResolvedTheme, presetTheme } from './components/ChatThemeProvider';
export { WelcomeScreen } from './components/WelcomeScreen';
export { ReasoningBlock } from './components/ReasoningBlock';
export type { ReasoningBlockProps } from './components/ReasoningBlock';
export { SourceList, sourceDomain } from './components/SourceList';
export type { SourceListProps } from './components/SourceList';
export { ModelPicker } from './components/ModelPicker';
export { ImageViewer } from './components/ImageViewer';
export { DocumentViewer } from './components/DocumentViewer';
export type { DocumentViewerProps, DocumentViewerAdapter } from './components/DocumentViewer';
export { VoiceMode } from './components/VoiceMode';
export type { VoiceModeProps, VoiceModeState } from './components/VoiceMode';
export { RealtimeVoiceMode } from './components/RealtimeVoiceMode';
export type { RealtimeVoiceModeProps } from './components/RealtimeVoiceMode';
export { createRealtimeVoice } from './realtime/createRealtimeVoice';
export type { RealtimeVoiceOptions, WebRTC } from './realtime/createRealtimeVoice';
export type { RealtimeCall, RealtimeCallbacks, RealtimeState, RealtimeTurn, RealtimeVoice } from './realtime/types';
export { defaultCommands, matchCommand, expandCommand, suggestCommands } from './commands';
export type { ChatCommand, CommandReference } from './commands';
export type { ImageViewerProps } from './components/ImageViewer';
export type { ModelPickerProps, ChatModelOption } from './components/ModelPicker';
export { MessageMenu } from './components/MessageMenu';
export type { MessageMenuItem } from './components/MessageMenu';
export { buildListItems, formatMessageTime, formatDateSeparator } from './components/chatListItems';
export type { ChatListItem } from './components/chatListItems';
export { createNetInfoMonitor, createWebNetworkMonitor, isNetworkError } from './adapters/network';
export type { ThemeProps } from './components/ChatThemeProvider';
export { ChatView } from './components/ChatView';
export type { ChatViewProps } from './components/ChatView';
export { ChatSidebar } from './components/ChatSidebar';
export type { ChatSidebarProps, ChatSidebarState } from './components/ChatSidebar';
export { ChatIcon } from './components/Icon';
export type { ChatIconName } from './components/Icon';
export { ChatLauncher, LAUNCHER_SPACE } from './components/ChatLauncher';
export type { ChatLauncherProps, LauncherButtonProps } from './components/ChatLauncher';
export { MessageBubble } from './components/MessageBubble';
export type { MessageBubbleProps } from './components/MessageBubble';
export { Composer } from './components/Composer';
export type { ComposerProps } from './components/Composer';
export { FormCard } from './components/FormCard';
export type { FormCardProps } from './components/FormCard';
export { MemoryList } from './components/MemoryList';
export type { MemoryListProps } from './components/MemoryList';
export { createMemoryClient } from './userMemory';
export type { MemoryClient, MemoryClientOptions, SavedMemory } from './userMemory';
export { UpgradeCard } from './components/UpgradeCard';
export type { UpgradeCardProps } from './components/UpgradeCard';
export { formatAnswers, invalidFields, parseForm } from './forms';
export type { ChatForm, ChatFormAnswers, ChatFormField, ChatFormFieldType, ChatFormValue } from './forms';
export { ChatRequestError } from './transports/errors';
export { ToolCallCard, humanizeToolName } from './components/ToolCallCard';
export type { ToolCallCardProps } from './components/ToolCallCard';
export { TypingIndicator } from './components/TypingIndicator';
export type { TypingIndicatorProps } from './components/TypingIndicator';
export { StreamingMarkdown, CodeBlockOptionsContext, MarkdownFeaturesContext, lightCodeColors } from './markdown/StreamingMarkdown';
export type { StreamingMarkdownProps, CodeBlockOptions, MathOptions, ChartOptions, MarkdownFeatures } from './markdown/StreamingMarkdown';
export { texToUnicode } from './markdown/math';

// Transports
export { createStreamTransport, toSimpleMessages } from './transports/stream';
export { createFeedbackSender } from './transports/feedback';
export type { FeedbackSenderOptions } from './transports/feedback';
export { createTitleGenerator } from './transports/titles';
export type { TitleGeneratorOptions } from './transports/titles';
export { createStreamingSpeaker } from './speech/streamingSpeaker';
export type { StreamingSpeaker, StreamingSpeakerOptions } from './speech/streamingSpeaker';
export type { StreamTransportOptions, StreamRequestInfo, SimpleMessage, SimpleAttachment, SimpleToolCall } from './transports/stream';
export { createMockTransport, tokenize } from './transports/mock';
export { createProviderTransport } from './transports/provider';
export type { ProviderTransportOptions } from './transports/provider';
export { buildProviderRequest, PROVIDERS } from './providers';
export type { ProviderConfig, ProviderName, ProviderMessage, ToolDefinition } from './providers';
export type { MockStep, MockTransportOptions } from './transports/mock';
export { parseAuto, parseNative, parseOpenAI, parseAnthropic, parseAISDK, parseGemini, createSSEDecoder, toFinishReason } from './transports/parsers';
export type { StreamParser, SSEEvent } from './transports/parsers';

// Markdown internals (useful for custom renderers)
export { parseBlocks, parseInline } from './markdown/parse';
export type { Block, InlineNode, MarkdownOptions } from './markdown/parse';
export { highlight } from './markdown/highlight';
export type { Token, TokenKind } from './markdown/highlight';

// Labels (translations)
export { defaultLabels, mergeLabels, useChatLabels, ChatLabelsContext, formatDayLabel, formatMonthLabel } from './labels';
export {
  chatLabelPacks,
  CHAT_LANGUAGES,
  labelsForLanguage,
  isRTLLanguage,
  hindiLabels,
  arabicLabels,
  spanishLabels,
  frenchLabels,
  germanLabels,
  portugueseLabels,
  japaneseLabels,
  chineseLabels,
} from './locales';
export type { ChatLanguage } from './locales';
export type { ChatLabels, ChatLabelsOverrides } from './labels';

// Theme
export { lightTheme, darkTheme, mergeTheme, useChatTheme, ChatThemeContext, fontStyle, applyPalette, PALETTE_NAMES, withAlpha } from './theme';
export type { ChatTheme, ChatThemeOverrides, ChatPalette } from './theme';

// Types & utils
export { applyChunk, applyChunks, settleReasoning } from './applyChunk';
export { getMessageText } from './types';
export type {
  ChatMessage,
  ChatChunk,
  ChatLimit,
  ChatMemory,
  ChatQuota,
  FinishReason,
  ChatUsage,
  ChatRole,
  ChatStatus,
  ChatTransport,
  MessagePart,
  MessageStatus,
  TextPart,
  ReasoningPart,
  ChatSource,
  MessageVersion,
  MessageBranch,
  ReplyReference,
  ToolCallState,
  ToolCallPart,
  ImagePart,
  FilePart,
  ChatAttachment,
  TransportRequest,
} from './types';
