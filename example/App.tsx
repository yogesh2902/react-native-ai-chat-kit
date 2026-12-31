import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as Audio from 'expo-audio';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import * as Sharing from 'expo-sharing';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Platform, Pressable, Share, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import {
  ChatHistory,
  ChatLauncher,
  ChatSidebar,
  LAUNCHER_SPACE,
  ChatView,
  createExpoDeviceTools,
  defineAppTool,
  useChat,
  createExpoAttachmentPickers,
  createExpoDocumentViewer,
  createExpoHaptics,
  createExpoSounds,
  createExpoSpeech,
  createKeyValueStore,
  createMockTransport,
  createNetInfoMonitor,
  createWebNetworkMonitor,
  createWebSpeechRecognizer,
  defaultCommands,
  getMessageText,
  isWebSpeechRecognitionAvailable,
  createStreamTransport,
  createFeedbackSender,
  createTitleGenerator,
  createMemoryClient,
  createRealtimeVoice,
  MemoryList,
  darkTheme,
  lightTheme,
  useChatSessions,
  useChatTheme,
  withAlpha,
  PALETTE_NAMES,
  applyPalette,
  type ChatLanguage,
  type ChatMessage,
  type ChatQuota,
  type MemoryClient,
  type RealtimeTurn,
  type RealtimeVoice,
  type SavedMemory,
  CHAT_LANGUAGES,
  type ChatCommand,
  type ChatModelOption,
  type ChatPalette,
  type ChatLayout,
  type MessageAction,
  type WelcomeConfig,
  type ChatStyles,
  type SpeechRecognizer,
  type ChatThemeOverrides,
  type ToolCallPart,
  type ToolRendererProps,
  type ToolRenderers,
} from 'react-native-ai-chat-kit';
import { WebFrame } from './WebFrame';

// Set EXPO_PUBLIC_CHAT_URL to your backend to stream real responses.
// Without it the demo uses a mock transport, so no API key is needed.
const CHAT_URL = process.env.EXPO_PUBLIC_CHAT_URL;
// Names new chats after the first reply (needs `titles: true` or AI_TITLES on the server).
const generateTitle = CHAT_URL ? createTitleGenerator({ url: CHAT_URL }) : undefined;

// What the assistant remembers about the user (needs `userMemory` on the server). The demo keeps it in memory.
let demoMemories: SavedMemory[] = [];
const memories: MemoryClient = CHAT_URL
  ? createMemoryClient({ url: CHAT_URL })
  : {
      list: async () => demoMemories,
      remove: async (id) => void (demoMemories = demoMemories.filter((m) => m.id !== id)),
      clear: async () => void (demoMemories = []),
    };

// Conversations are saved on the device, so they survive app restarts.
const store = createKeyValueStore(AsyncStorage);

// Tools on the phone: the assistant can ask for the location (with Approve / Deny in the chat).
// Pass Calendar and Contacts from expo-calendar and expo-contacts for those too.
const deviceTools = createExpoDeviceTools({ Location });

// Photos, camera and files. Images are resized to 1568px and compressed to JPEG before upload.
const attachments = createExpoAttachmentPickers({ ImagePicker, DocumentPicker, ImageManipulator });

// Read replies aloud (works in Expo Go).
const speech = createExpoSpeech(Speech);

// Speech-to-text. Real apps on iOS/Android use createExpoSpeechRecognizer(ExpoSpeechRecognitionModule)
// from 'expo-speech-recognition', which needs a development build (it isn't in Expo Go).
// On web we use the browser's recognizer; in Expo Go a demo recognizer types a sample sentence.
const voice: SpeechRecognizer =
  Platform.OS === 'web' && isWebSpeechRecognitionAvailable() ? createWebSpeechRecognizer() : createDemoSpeechRecognizer();

function createDemoSpeechRecognizer(): SpeechRecognizer {
  let timer: ReturnType<typeof setInterval> | null = null;
  let finish: (() => void) | null = null;
  return {
    start(cb) {
      const words = 'Plan a weekend trip to Goa with beaches and good food'.split(' ');
      let i = 0;
      finish = () => {
        if (timer) clearInterval(timer);
        timer = null;
        cb.onFinal(words.slice(0, Math.max(i, 1)).join(' '));
        cb.onEnd();
        finish = null;
      };
      timer = setInterval(() => {
        i++;
        if (i >= words.length) finish?.();
        else cb.onPartial(words.slice(0, i).join(' '));
      }, 220);
    },
    stop: () => finish?.(),
    abort: () => {
      if (timer) clearInterval(timer);
      timer = null;
      finish = null;
    },
  };
}

// Realtime voice. With a server it runs over WebRTC in the browser; iOS and Android also need `webrtc`
// from react-native-webrtc and a development build. Without a server the demo plays a scripted conversation.
const realtimeVoice: RealtimeVoice = CHAT_URL && Platform.OS === 'web' ? createRealtimeVoice({ url: CHAT_URL }) : createDemoRealtimeVoice();

function createDemoRealtimeVoice(): RealtimeVoice {
  const script = [
    ['user', "Hey, what's a good beach for sunset?"],
    ['assistant', 'Try Vagator. The cliffs above the beach look straight at the sunset, and there are cafés right there.'],
    ['user', 'Is it crowded?'],
    ['assistant', 'On weekends, yes. Come by five and you will still find a good spot.'],
  ] as const;
  return {
    async start({ onState, onTurns, signal }) {
      let turns: RealtimeTurn[] = [];
      let interrupted = false;
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      const play = async () => {
        for (const [i, [role, text]] of script.entries()) {
          onState(role === 'user' ? 'listening' : 'thinking');
          await wait(1000);
          if (signal.aborted) return;
          if (role === 'assistant') onState('speaking');
          interrupted = false;
          const words = text.split(' ');
          for (let n = 1; n <= words.length && !interrupted; n++) {
            turns = [...turns.filter((t) => t.id !== String(i)), { id: String(i), role, text: words.slice(0, n).join(' '), done: false }];
            onTurns(turns);
            await wait(200);
            if (signal.aborted) return;
          }
          turns = turns.map((t) => ({ ...t, done: true }));
          onTurns(turns);
        }
        onState('listening');
      };
      await wait(900);
      void play();
      return { interrupt: () => void (interrupted = true), setMuted: () => {}, end: () => {} };
    },
  };
}

// ---- Translation demo (language button): every label in 9 built-in languages, one prop ----
const LANGUAGES: ChatLanguage[] = CHAT_LANGUAGES;
// What the button shows: the language you switch to next.
const LANGUAGE_BUTTON: Record<ChatLanguage, string> = { en: 'अ', hi: 'ع', ar: 'Es', es: 'Fr', fr: 'De', de: 'Pt', pt: 'あ', ja: '中', zh: 'A' };

/** A long conversation for trying out paging (the /long command). */
function longChat(count: number): ChatMessage[] {
  const start = Date.now() - count * 60_000;
  return Array.from({ length: count }, (_, i) => ({
    id: `long-${start}-${i}`,
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    parts: [{ type: 'text' as const, text: i % 2 === 0 ? `Question ${i / 2 + 1}: what's a good thing to do in Goa?` : `Answer ${(i + 1) / 2}: try idea #${(i + 1) / 2}, a beach walk at sunset.` }],
    createdAt: start + i * 60_000,
    status: 'done' as const,
  }));
}

// Empty screen with starter cards.
// Reads the chat theme, so the logo follows the palette and dark mode.
function DemoLogo() {
  const theme = useChatTheme();
  return <Text style={{ fontSize: 40, color: theme.colors.accent }}>✦</Text>;
}

const welcome: WelcomeConfig = {
  logo: <DemoLogo />,
  subtitle: 'Try a card below, or type anything. This demo runs without an API key.',
  cards: [
    { icon: '✈️', title: 'Plan a trip', description: 'Flights, then hold a seat', prompt: 'Plan a trip to Goa' },
    { icon: '📊', title: 'See a chart', description: 'Drawn in the reply', prompt: 'Show a chart of visitors by month' },
    { icon: '📍', title: 'Find places nearby', description: 'Uses your phone, if you allow it', prompt: "What's near me?" },
    { icon: '🏨', title: 'Find a hotel', description: 'Answer with quick replies', prompt: 'Find me a hotel in Goa' },
    { icon: '🌤️', title: 'Check the weather', description: 'A custom tool card', prompt: "What's the weather in Goa?" },
    { icon: '📖', title: 'Write a story', description: 'Cut off, then Continue', prompt: 'Write a short story set in Goa' },
  ],
};

// Browsers without a share sheet copy the text instead. Closing the sheet isn't an error.
async function shareText(message: string) {
  if (Platform.OS === 'web' && !('share' in navigator)) await Clipboard.setStringAsync(message);
  else await Share.share({ message }).catch(() => {});
}

// Extra message actions: Share shows under replies; Delete is in the long-press menu.
const messageActions: MessageAction[] = [
  { key: 'share', icon: 'share', label: 'Share', inline: true, onPress: (m) => void shareText(getMessageText(m)) },
];

// Model picker (above the input). The mock transport "thinks" first for models whose id mentions thinking.
// With a real backend, list the same ids in the server's `models` option (or AI_MODELS).
const MODELS: ChatModelOption[] = [
  { id: 'demo-thinking', name: 'Demo Thinking', description: 'Shows its reasoning before answering', badge: 'Reasoning', icon: '🧠' },
  { id: 'demo-fast', name: 'Demo Fast', description: 'Answers right away', badge: 'Fast', icon: '⚡' },
];

// Light haptic taps (send, rate, long-press, swipe-to-reply) and short sounds (send, reply done, error).
const haptics = Platform.OS === 'web' ? undefined : createExpoHaptics(Haptics);
const sounds = Platform.OS === 'web' ? undefined : createExpoSounds(Audio, { volume: 0.6 });

// Tap a file in a message to preview it: PDFs show in a WebView (iOS), "Open in…" uses the share sheet.
const documentViewer = createExpoDocumentViewer({ WebView, Sharing, FileSystem });

// Offline banner + auto-retry when the connection comes back.
const network = Platform.OS === 'web' ? createWebNetworkMonitor() : createNetInfoMonitor(NetInfo);

// 🎨 cycles through the built-in layouts, then a fully custom brand look.
type Look = ChatLayout | 'brand';
const LOOKS: Look[] = ['minimal', 'bubbles', 'compact', 'brand'];

// ---- Customization demo (🎨 button): a brand look built only from public props ----
const BRAND = '#7C3AED';
const brandTheme: ChatThemeOverrides = {
  colors: { accent: BRAND, userBubble: BRAND, userText: '#FFFFFF', link: BRAND, assistantBubble: '#F4F0FF', assistantText: '#1F1633' },
  radius: 8,
};
const brandStyles: ChatStyles = {
  composerBox: { borderColor: BRAND, borderWidth: 1.5 },
  suggestionChip: { borderColor: BRAND, backgroundColor: '#F4F0FF' },
  suggestionText: { color: BRAND, fontWeight: '600' },
};

function Avatar({ label, color }: { label: string; color: string }) {
  return (
    <View style={[styles.avatar, { backgroundColor: color }]}>
      <Text style={styles.avatarText}>{label}</Text>
    </View>
  );
}

function FlightCard({ part }: { part: ToolCallPart }) {
  const found = (part.result as { found?: number } | undefined)?.found;
  return (
    <View style={styles.flightCard}>
      <Text style={styles.flightTitle}>✈️  {part.state === 'running' ? 'Searching flights…' : `${found ?? 0} flights found`}</Text>
      <Text style={styles.flightSub}>Delhi → Goa · Next Friday</Text>
    </View>
  );
}

// ---- Custom tool cards (toolRenderers): the get_weather result as a real weather card ----
type Weather = {
  city: string;
  condition: string;
  icon: string;
  temp: number;
  feelsLike: number;
  high: number;
  low: number;
  humidity: number;
  wind: number;
  forecast: { day: string; icon: string; high: number; low: number }[];
};

function WeatherCard({ result, state, defaultCard, send }: ToolRendererProps<{ city: string }, Weather>) {
  const theme = useChatTheme();
  // While the tool runs (or if it failed), keep the built-in card.
  if (state !== 'done' || !result) return defaultCard;
  // Tinted with the chat's accent color, so it follows the palette and dark mode.
  const tint = withAlpha(theme.colors.accent, 0.1);
  const line = withAlpha(theme.colors.accent, 0.22);
  return (
    <View style={[styles.weather, { backgroundColor: tint, borderColor: line }]}>
      <View style={styles.weatherTop}>
        <View>
          <Text style={[styles.weatherCity, { color: theme.colors.textMuted }]}>{result.city} · now</Text>
          <Text style={[styles.weatherTemp, { color: theme.colors.text }]}>{result.temp}°</Text>
          <Text style={[styles.weatherCond, { color: theme.colors.text }]}>{result.condition}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.weatherIcon}>{result.icon}</Text>
          <Text style={[styles.weatherMeta, { color: theme.colors.textMuted }]}>H {result.high}° · L {result.low}°</Text>
          <Text style={[styles.weatherMeta, { color: theme.colors.textMuted }]}>💧 {result.humidity}% · 💨 {result.wind} km/h</Text>
        </View>
      </View>
      <View style={[styles.weatherDays, { borderTopColor: line }]}>
        {result.forecast.map((d) => (
          <Pressable
            key={d.day}
            accessibilityRole="button"
            accessibilityLabel={`${d.day}, high ${d.high}, low ${d.low}. Plan a beach day`}
            onPress={() => send(`Plan a beach day in ${result.city} on ${d.day}`)}
            style={({ pressed }) => [styles.weatherDay, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.weatherDayName, { color: theme.colors.textMuted }]}>{d.day}</Text>
            <Text style={styles.weatherDayIcon}>{d.icon}</Text>
            <Text style={[styles.weatherDayTemp, { color: theme.colors.text }]}>{d.high}°</Text>
            <Text style={[styles.weatherDayLow, { color: theme.colors.textMuted }]}>{d.low}°</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const toolRenderers: ToolRenderers = { get_weather: (props) => <WeatherCard {...props} /> };

const planLimitChat = (): ChatMessage[] => [
  { id: 'limit-1', role: 'user', parts: [{ type: 'text', text: 'Plan a trip to Goa' }], status: 'done', createdAt: Date.now() },
  { id: 'limit-2', role: 'assistant', parts: [], status: 'error', limit: 'messages', error: 'Your messages are back in 3 hours.', createdAt: Date.now() },
];

export default function App() {
  return (
    <SafeAreaProvider>
      {Platform.OS === 'web' ? (
        <WebFrame>
          <Demo />
        </WebFrame>
      ) : (
        <Demo />
      )}
    </SafeAreaProvider>
  );
}

function Demo() {
  const insets = useSafeAreaInsets();
  const system = useColorScheme();
  const [scheme, setScheme] = useState<'light' | 'dark'>(system === 'dark' ? 'dark' : 'light');
  const colors = (scheme === 'dark' ? darkTheme : lightTheme).colors;
  const accent = (p: ChatPalette) => applyPalette(scheme === 'dark' ? darkTheme : lightTheme, p, scheme).colors.accent;
  const [memoriesOpen, setMemoriesOpen] = useState(false);
  // /realtime switches the voice button to a conversation you can interrupt.
  const [realtime, setRealtime] = useState(false);
  const [look, setLook] = useState<Look>('minimal');
  const branded = look === 'brand';
  const [language, setLanguage] = useState<ChatLanguage>('en');
  const [palette, setPalette] = useState<ChatPalette>('violet');
  // /speak turns on reading replies aloud as they stream.
  const [autoSpeak, setAutoSpeak] = useState(false);

  const transport = useMemo(
    () => (CHAT_URL ? createStreamTransport({ url: CHAT_URL }) : createMockTransport()),
    [],
  );
  const feedbackSender = useMemo(
    () =>
      CHAT_URL
        ? createFeedbackSender({ url: CHAT_URL })
        : (message: ChatMessage, rating: 'up' | 'down' | null, reason?: string) => console.log('[feedback]', rating, reason ?? '', message.id),
    [],
  );
  // Any function in your app can be a tool: here the assistant switches the app's own look.
  const tools = useMemo(
    () => ({
      ...deviceTools,
      set_appearance: defineAppTool<{ mode: 'light' | 'dark' }>({
        description: 'Switch the app between light and dark mode',
        parameters: { type: 'object', properties: { mode: { type: 'string', enum: ['light', 'dark'] } }, required: ['mode'] },
        label: ({ mode }) => `Switching to ${mode} mode`,
        execute: ({ mode }) => {
          setScheme(mode === 'dark' ? 'dark' : 'light');
          return { mode };
        },
      }),
    }),
    [],
  );
  // /limit fakes an empty free plan; with a real server, `quota` comes from useChat.
  const [demoQuota, setDemoQuota] = useState<ChatQuota | undefined>();
  // /support shows the floating chat button, with its own separate conversation.
  const [showSupport, setShowSupport] = useState(false);
  const support = useChat({ transport });
  const chat = useChatSessions({
    transport,
    store,
    tools,
    generateTitle,
    restoreLastSession: true,
    maxAgeDays: 30,
    model: MODELS[0]!.id,
    // The real server stores what the assistant remembers; the demo does it here.
    onFinish: (message) => {
      if (CHAT_URL) return;
      const known = new Set(demoMemories.map((m) => m.id));
      demoMemories = [...(message.remembered ?? []).filter((m) => !known.has(m.id)), ...demoMemories];
    },
  });
  // Slash commands: type "/" in the composer. Prompt commands are expanded before sending;
  // onRun commands run app code instead.
  const commands = useMemo<ChatCommand[]>(
    () => [
      ...defaultCommands,
      { name: 'new', icon: '🆕', description: 'Start a new chat', onRun: () => chat.newSession() },
      // Paging demo: a 120-message chat. Older messages load as you scroll up.
      { name: 'long', icon: '📜', description: 'Fill this chat with 120 messages', onRun: () => chat.setMessages(longChat(120)) },
      // What users of a free plan see when they run out (the server's `rateLimit.plans`).
      {
        name: 'limit',
        icon: '💎',
        description: 'Show the upgrade card of a paid plan',
        onRun: () => {
          setDemoQuota({ plan: 'free', limit: 20, remaining: 0, resetAt: Date.now() + 3 * 60 * 60 * 1000 });
          chat.setMessages(planLimitChat());
        },
      },
      { name: 'support', icon: '💬', description: 'Show the floating chat button (on/off)', onRun: () => setShowSupport((on) => !on) },
      { name: 'memories', icon: '🧠', description: 'See and delete what the assistant remembers', onRun: () => setMemoriesOpen(true) },
      { name: 'realtime', icon: '🎧', description: 'Realtime voice for the voice button (on/off)', onRun: () => setRealtime((on) => !on) },
      { name: 'speak', icon: '🔊', description: 'Read replies aloud as they stream (on/off)', onRun: () => setAutoSpeak((on) => !on) },
    ],
    [chat.newSession, chat.setMessages],
  );
  const activeTitle = chat.sessions.find((s) => s.id === chat.activeSessionId)?.title ?? 'New chat';

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {/* History sits beside the chat on wide screens and slides over it on phones. */}
      <ChatSidebar
        rtl={language === 'ar'}
        borderColor={colors.border}
        sidebar={({ wide, dismiss }) => (
          <ChatHistory
            colorScheme={scheme}
            language={language}
            palette={palette}
            sessions={chat.sessions}
            activeSessionId={chat.activeSessionId}
            isLoading={chat.isLoadingSessions}
            onSelect={(id) => {
              dismiss();
              void chat.openSession(id);
            }}
            onDelete={(id) => void chat.deleteSession(id)}
            onPin={(id, pinned) => void chat.pinSession(id, pinned)}
            onRename={(id, title) => void chat.renameSession(id, title)}
            onExport={async (id) => {
              await shareText(await chat.exportSession(id));
            }}
            searchMessages={chat.searchSessions}
            onClearAll={() => void chat.clearSessions()}
            onNewChat={() => {
              chat.newSession();
              dismiss();
            }}
            header={
              wide ? null : (
                <View style={[styles.historyTop, { paddingTop: 6 }]}>
                  <HeaderButton label="✕" color={colors.text} accessibilityLabel="Close history" onPress={dismiss} />
                </View>
              )
            }
            style={{ paddingBottom: insets.bottom }}
          />
        )}
      >
        {({ toggle }) => (
          <ChatView
            {...chat}
            colorScheme={scheme}
            language={language}
            placeholder={language === 'en' ? 'Ask anything…' : undefined}
            layout={branded ? 'minimal' : look}
            palette={palette}
            welcome={welcome}
            showTimestamps
            typingIndicator="text"
            streamingCursor
            messageActions={messageActions}
            toolRenderers={toolRenderers}
            quota={demoQuota ?? chat.quota}
            onUpgrade={() => {
              // Open your paywall here.
              setDemoQuota(undefined);
              chat.retry();
            }}
            allowDelete
            allowReply
            editAnyMessage
            math
            commands={commands}
            voiceMode
            realtimeVoice={realtime ? realtimeVoice : undefined}
            documentViewer={documentViewer}
            models={MODELS}
            codeBlocks={{ lineNumbers: true, theme: 'auto' }}
            haptics={haptics}
            sounds={sounds}
            network={network}
            // With a real server, 👍/👎 (and the reason) go to its onFeedback; in the demo they're logged.
            onFeedback={feedbackSender}
            feedbackReasons
            autoSpeak={autoSpeak}
            suggestions={['What can you render?', 'Turn on dark mode', 'Book a table for dinner', 'What is your refund policy?', "Remember that I'm vegetarian"]}
            onCopyCode={(code) => Clipboard.setStringAsync(code)}
            onCopyMessage={(text) => Clipboard.setStringAsync(text)}
            bottomInset={insets.bottom}
            // The support button floats over the chat; nothing should hide behind it.
            floatingButtonSpace={showSupport ? LAUNCHER_SPACE : 0}
            attachments={attachments}
            voice={voice}
            speech={speech}
            {...(branded && {
              theme: scheme === 'light' ? brandTheme : { colors: { accent: BRAND, userBubble: BRAND, link: '#A78BFA' }, radius: 8 },
              styles: brandStyles,
              renderAvatar: (m) => (m.role === 'assistant' ? <Avatar label="AI" color={BRAND} /> : null),
              renderToolCall: (part) => (part.name === 'search_flights' ? <FlightCard part={part} /> : undefined),
              renderSendButton: ({ onPress, disabled }) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Send message"
                  onPress={onPress}
                  disabled={disabled}
                  style={[styles.brandSend, { opacity: disabled ? 0.4 : 1 }]}
                >
                  <Text style={styles.brandSendText}>Send</Text>
                </Pressable>
              ),
            })}
            header={
              <View style={[styles.header, { borderBottomColor: colors.border }]}>
                <HeaderButton label="☰" color={colors.text} accessibilityLabel="Chat history" onPress={toggle} />
                <Text numberOfLines={1} style={[styles.title, { color: colors.text }]}>
                  {activeTitle}
                </Text>
                <View style={styles.headerActions}>
                  <HeaderButton
                    label={LANGUAGE_BUTTON[language]}
                    color={colors.text}
                    accessibilityLabel="Switch language"
                    onPress={() => setLanguage(LANGUAGES[(LANGUAGES.indexOf(language) + 1) % LANGUAGES.length]!)}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Switch palette"
                    hitSlop={10}
                    onPress={() => setPalette(PALETTE_NAMES[(PALETTE_NAMES.indexOf(palette) + 1) % PALETTE_NAMES.length]!)}
                    style={[styles.paletteDot, { backgroundColor: accent(palette) }]}
                  />
                  <HeaderButton
                    label="🎨"
                    color={colors.text}
                    accessibilityLabel="Switch look"
                    onPress={() => setLook(LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length]!)}
                  />
                  <HeaderButton
                    label={scheme === 'dark' ? '☀︎' : '☾'}
                    color={colors.text}
                    accessibilityLabel="Toggle dark mode"
                    onPress={() => setScheme(scheme === 'dark' ? 'light' : 'dark')}
                  />
                  <HeaderButton label="＋" color={colors.text} accessibilityLabel="New chat" onPress={chat.newSession} />
                </View>
              </View>
            }
          />
        )}
      </ChatSidebar>

      {showSupport ? (
        <ChatLauncher
          {...support}
          title="Support"
          subtitle="Replies right away"
          colorScheme={scheme}
          language={language}
          palette={palette}
          topInset={Platform.OS === 'web' ? undefined : insets.top}
          bottomInset={insets.bottom}
          // Clear of the main chat's input.
          offset={{ bottom: 130 }}
          emptyState={<Text style={{ color: colors.textMuted, textAlign: 'center' }}>Hi! Ask us anything. 👋</Text>}
          suggestions={['Plan a trip to Goa', 'Show a chart of visitors']}
        />
      ) : null}

      <SlideOver visible={memoriesOpen} onClose={() => setMemoriesOpen(false)}>
        <MemoryList
          client={memories}
          colorScheme={scheme}
          language={language}
          palette={palette}
          header={
            <View style={[styles.historyTop, { paddingTop: insets.top + 6 }]}>
              <HeaderButton label="✕" color={colors.text} accessibilityLabel="Close memories" onPress={() => setMemoriesOpen(false)} />
            </View>
          }
          style={{ paddingBottom: insets.bottom }}
        />
      </SlideOver>
    </View>
  );
}

/** Full-screen panel that slides in from the left; Android back button closes it. */
function SlideOver({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: React.ReactNode }) {
  const { width } = useWindowDimensions();
  const progress = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) setMounted(true);
    Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
  }, [visible, progress]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  if (!mounted) return null;
  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] });
  return <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX }] }]}>{children}</Animated.View>;
}

function HeaderButton({
  label,
  color,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  color: string;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={10}
      style={({ pressed }) => [styles.headerButton, { opacity: pressed ? 0.5 : 1 }]}
    >
      <Text style={{ color, fontSize: 20, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  title: { flex: 1, fontSize: 16, fontWeight: '700', textAlign: 'left', marginLeft: 2 },
  headerActions: { flexDirection: 'row', gap: 14 },
  headerButton: { paddingHorizontal: 6, minWidth: 28, alignItems: 'center' },
  historyTop: { flexDirection: 'row', paddingHorizontal: 10 },
  paletteDot: { width: 18, height: 18, borderRadius: 9, alignSelf: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.8)' },
  avatar: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  weather: { marginVertical: 6, borderRadius: 16, borderWidth: 1, overflow: 'hidden', maxWidth: 380 },
  weatherTop: { flexDirection: 'row', justifyContent: 'space-between', padding: 14 },
  weatherCity: { fontSize: 13, fontWeight: '600' },
  weatherTemp: { fontSize: 44, fontWeight: '800', lineHeight: 50 },
  weatherCond: { fontSize: 15, fontWeight: '600' },
  weatherIcon: { fontSize: 40 },
  weatherMeta: { fontSize: 12, marginTop: 4 },
  weatherDays: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, paddingVertical: 10, paddingHorizontal: 8 },
  weatherDay: { alignItems: 'center', flex: 1 },
  weatherDayName: { fontSize: 12, fontWeight: '600' },
  weatherDayIcon: { fontSize: 20, marginVertical: 3 },
  weatherDayTemp: { fontSize: 14, fontWeight: '700' },
  weatherDayLow: { fontSize: 12 },
  flightCard: { marginVertical: 6, padding: 12, borderRadius: 10, backgroundColor: '#EDE7FF', borderLeftWidth: 4, borderLeftColor: BRAND },
  flightTitle: { fontSize: 15, fontWeight: '700', color: '#1F1633' },
  flightSub: { fontSize: 13, color: '#5B4B8A', marginTop: 2 },
  brandSend: { backgroundColor: BRAND, borderRadius: 8, paddingHorizontal: 14, height: 34, justifyContent: 'center' },
  brandSendText: { color: '#FFFFFF', fontWeight: '700' },
});
