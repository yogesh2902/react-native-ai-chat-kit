#!/usr/bin/env node
/**
 * npx react-native-ai-chat-kit init
 *
 * Adds a chat screen, a server route and an env example to a React Native or Expo project.
 * Plain Node (18+), no dependencies. Never overwrites a file unless you pass --force.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawnSync } = require('node:child_process');

const NAME = 'react-native-ai-chat-kit';
const PROVIDERS = {
  anthropic: { label: 'Claude (Anthropic)', model: 'claude-sonnet-5-5' },
  openai: { label: 'OpenAI', model: 'gpt-6.1-terra' },
  gemini: { label: 'Google Gemini', model: 'gemini-3.5-flash-lite' },
};
const SERVERS = {
  expo: 'Expo Router API route, inside this app',
  node: 'A small Node.js server, in server/',
  none: 'None for now: demo replies, no API key',
};

const HELP = `Usage: npx ${NAME} init [options]

Adds an AI chat screen, a server route and an env example to your React Native or Expo project.

  --provider <name>   anthropic, openai or gemini
  --model <id>        The model id from your provider
  --server <kind>     expo (Expo Router API route), node, or none (demo replies)
  --yes, -y           Don't ask; use the options given and the defaults
  --no-install        Don't install the package
  --force             Overwrite files that already exist
  --help, -h          Show this help`;

class UserError extends Error {}

function parseArgs(argv) {
  const out = { command: undefined, install: true };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    const value = () => {
      const v = inline ?? argv[++i];
      if (!v || v.startsWith('-')) throw new UserError(`${flag} needs a value.`);
      return v;
    };
    if (flag === '--provider') out.provider = value();
    else if (flag === '--model') out.model = value();
    else if (flag === '--server') out.server = value();
    else if (flag === '--yes' || flag === '-y') out.yes = true;
    else if (flag === '--no-install') out.install = false;
    else if (flag === '--force') out.force = true;
    else if (flag === '--help' || flag === '-h') out.help = true;
    else if (!flag.startsWith('-') && !out.command) out.command = flag;
    else throw new UserError(`Unknown option "${argv[i]}".`);
  }
  if (out.provider && !Object.hasOwn(PROVIDERS, out.provider)) throw new UserError(`--provider must be one of: ${Object.keys(PROVIDERS).join(', ')}.`);
  if (out.server && !Object.hasOwn(SERVERS, out.server)) throw new UserError(`--server must be one of: ${Object.keys(SERVERS).join(', ')}.`);
  if (out.model && /[\r\n]/.test(out.model)) throw new UserError('--model must be a single line.');
  return out;
}

function readProject(cwd) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  } catch (e) {
    throw new UserError(e.code === 'ENOENT' ? 'No package.json here. Run this in the folder of your React Native or Expo app.' : `Could not read package.json: ${e.message}`);
  }
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  if (!deps['react-native'] && !deps.expo) throw new UserError("This doesn't look like a React Native or Expo app (neither is in package.json).");
  const has = (p) => fs.existsSync(path.join(cwd, p));
  const routes = ['src/app', 'app'].find(has);
  return {
    cwd,
    expo: !!deps.expo,
    constants: !!deps['expo-constants'],
    installed: !!deps[NAME],
    // Where Expo Router keeps its routes, if the app uses it.
    routes: deps['expo-router'] ? routes ?? 'app' : undefined,
    src: has('src'),
    ts: has('tsconfig.json'),
    manager: has('bun.lock') || has('bun.lockb') ? 'bun' : has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm',
  };
}

// ---------------------------------------------------------------------------
// Files

const screen = (project, server) => {
  const demo = server === 'none';
  const api = server === 'expo';
  const viaConstants = api && project.constants;
  const address = demo
    ? ''
    : `
// Where your chat server runs. For a release build, set EXPO_PUBLIC_CHAT_URL${project.expo ? '' : ' (or put the address here)'} to its public address.
${
  viaConstants
    ? `// While developing it's the Expo dev server, which a phone reaches at the address it loaded the app from.
const devUrl = Platform.OS === 'web' ? '/api/chat' : \`http://\${Constants.expoConfig?.hostUri ?? 'localhost:8081'}/api/chat\`;`
    : `// On a real phone, "localhost" is the phone itself: use your computer's IP address, e.g. http://192.168.1.20:${api ? '8081/api' : '3000'}/chat
const devUrl = \`http://\${Platform.OS === 'android' ? '10.0.2.2' : 'localhost'}:${api ? '8081/api' : '3000'}/chat\`;`
}
const transport = createStreamTransport({ url: process.env.EXPO_PUBLIC_CHAT_URL || devUrl });
`;
  return `${viaConstants ? "import Constants from 'expo-constants';\n" : ''}${demo ? '' : "import { Platform } from 'react-native';\n"}import { ChatView, ${demo ? 'createMockTransport' : 'createStreamTransport'}, useChat } from '${NAME}';
${demo ? `\n// Demo replies, no API key needed. Connect a real model: https://github.com/yogesh2902/${NAME}#connect-a-real-model\nconst transport = createMockTransport();\n` : address}
export default function ChatScreen() {
  const chat = useChat({ transport });
  return <ChatView {...chat} suggestions={['What can you help me with?', 'Tell me something surprising']} />;
}
`;
};

const apiRoute = `// AI chat server. Your API key stays here and never reaches the app.
// Settings: copy .env.example to .env.local and add your key.
import { createChatHandlerFromEnv } from '${NAME}/server';

const handler = createChatHandlerFromEnv(process.env);

export const POST = handler;
export const OPTIONS = handler;
`;

const nodeServer = `// AI chat server. Your API key stays here and never reaches the app.
// Settings: copy .env.example to .env.local and add your key. Start: node --env-file=.env.local server/chat.cjs
const http = require('node:http');
const { createChatHandlerFromEnv, toNodeHandler } = require('${NAME}/server');

const handler = toNodeHandler(createChatHandlerFromEnv(process.env));
const port = Number(process.env.PORT || 3000);

http
  .createServer((req, res) => {
    if (req.url !== '/chat') {
      res.statusCode = 404;
      return res.end('Not found');
    }
    handler(req, res);
  })
  .listen(port, () => console.log(\`AI chat server on http://localhost:\${port}/chat (provider: \${process.env.AI_PROVIDER})\`));
`;

const envExample = (provider, model) => `# AI chat (${NAME}). Copy this file to .env.local and add your key; never commit .env.local.
# anthropic, openai or gemini
AI_PROVIDER=${provider}
AI_API_KEY=
AI_MODEL=${model}
AI_SYSTEM_PROMPT=You are a helpful assistant inside our app.
# The public address of the chat server, for release builds
# EXPO_PUBLIC_CHAT_URL=
`;

function planFiles(project, { server, provider, model }) {
  const ext = project.ts ? 'tsx' : 'js';
  const files = [];
  const screenPath = project.routes ? `${project.routes}/chat.${ext}` : `${project.src ? 'src/' : ''}ChatScreen.${ext}`;
  files.push({ path: screenPath, content: screen(project, server) });
  if (server === 'expo') files.push({ path: `${project.routes}/api/chat+api.${project.ts ? 'ts' : 'js'}`, content: apiRoute });
  if (server === 'node') files.push({ path: 'server/chat.cjs', content: nodeServer });
  if (server !== 'none') files.push({ path: '.env.example', content: envExample(provider, model), append: /^AI_PROVIDER=/m });
  return files;
}

/** Create the file; leave existing ones alone (an existing .env.example gets our settings added at the end). */
function writeFile(cwd, file, force) {
  const target = path.join(cwd, file.path);
  const exists = fs.existsSync(target);
  if (exists && file.append) {
    const current = fs.readFileSync(target, 'utf8');
    if (file.append.test(current)) return 'kept';
    fs.writeFileSync(target, `${current.replace(/\n*$/, current.trim() ? '\n\n' : '')}${file.content}`);
    return 'updated';
  }
  if (exists && !force) return 'kept';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, file.content);
  return exists ? 'replaced' : 'created';
}

// ---------------------------------------------------------------------------
// Checks for the "next steps"

/** Whether git would ignore .env.local. Undefined when git can't tell. */
function ignoresEnvLocal(cwd) {
  const { status } = spawnSync('git', ['check-ignore', '-q', '.env.local'], { cwd, stdio: 'ignore' });
  return status === 0 ? true : status === 1 ? false : undefined;
}

function webOutput(cwd) {
  try {
    return JSON.parse(fs.readFileSync(path.join(cwd, 'app.json'), 'utf8')).expo?.web?.output;
  } catch {
    return undefined; // app.config.js, or none
  }
}

function installCommand(project) {
  if (project.expo) return ['npx', ['expo', 'install', NAME]];
  return project.manager === 'npm' ? ['npm', ['install', NAME]] : [project.manager, ['add', NAME]];
}

// ---------------------------------------------------------------------------
// Questions

function createPrompt() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => {
    console.log('\nCancelled. Nothing was changed.');
    process.exit(130);
  });
  const ask = (question) => new Promise((resolve) => rl.question(question, resolve));
  return {
    close: () => rl.close(),
    async choose(title, options, fallback) {
      const keys = Object.keys(options);
      console.log(`\n${title}`);
      keys.forEach((k, i) => console.log(`  ${i + 1}. ${options[k]}`));
      while (true) {
        const answer = (await ask(`Choose 1-${keys.length} [${keys.indexOf(fallback) + 1}]: `)).trim().toLowerCase();
        if (!answer) return fallback;
        const picked = keys[Number(answer) - 1] ?? keys.find((k) => k === answer);
        if (picked) return picked;
      }
    },
    async text(title, fallback) {
      return (await ask(`\n${title} [${fallback}]: `)).trim() || fallback;
    },
  };
}

async function init(args, cwd) {
  const project = readProject(cwd);
  if (args.server === 'expo' && !project.routes) throw new UserError('--server expo needs Expo Router (expo-router is not in package.json). Use --server node.');

  const servers = Object.fromEntries(Object.entries(SERVERS).filter(([k]) => k !== 'expo' || project.routes));
  let { server, provider, model } = args;
  const defaultServer = project.routes ? 'expo' : 'node';
  if (args.yes || !process.stdin.isTTY) {
    server ??= defaultServer;
    provider ??= 'anthropic';
    model ??= PROVIDERS[provider].model;
  } else {
    const prompt = createPrompt();
    server ??= await prompt.choose('Where should the chat server run? It keeps your API key out of the app.', servers, defaultServer);
    if (server !== 'none') {
      provider ??= await prompt.choose('Which AI provider?', Object.fromEntries(Object.entries(PROVIDERS).map(([k, p]) => [k, p.label])), 'anthropic');
      model ??= await prompt.text('Which model?', PROVIDERS[provider].model);
    }
    prompt.close();
  }

  console.log('');
  const files = planFiles(project, { server, provider, model });
  const kept = [];
  for (const file of files) {
    const result = writeFile(cwd, file, args.force);
    if (result === 'kept') kept.push(file.path);
    console.log(`  ${result.padEnd(8)} ${file.path}`);
  }

  const steps = [];
  if (!project.installed) {
    const [command, commandArgs] = installCommand(project);
    const line = [command, ...commandArgs].join(' ');
    if (args.install) {
      console.log(`\n> ${line}`);
      const { status } = spawnSync(command, commandArgs, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
      if (status !== 0) steps.push(`The install didn't finish. Run it yourself: ${line}`);
    } else steps.push(`Install the package: ${line}`);
  }
  if (server !== 'none') {
    steps.push('Copy .env.example to .env.local and set AI_API_KEY.');
    if (ignoresEnvLocal(cwd) === false) steps.push('Add .env.local to .gitignore, so your key is never committed.');
  }
  if (server === 'expo' && webOutput(cwd) !== 'server') steps.push('Set "web": { "output": "server" } under "expo" in app.json: API routes need it.');
  if (server === 'node') steps.push('Start the chat server: node --env-file=.env.local server/chat.cjs');
  steps.push(project.routes ? 'Start the app and open /chat, e.g. with <Link href="/chat">.' : `Show the screen in your app: import ChatScreen from './${files[0].path.replace(/\.\w+$/, '')}'`);
  if (server !== 'none') steps.push('Before release: deploy the server, set EXPO_PUBLIC_CHAT_URL, and add `authorize` and `rateLimit` so only your users can use it.');

  if (kept.length) console.log(`\nAlready there, so left as it was: ${kept.join(', ')}. Use --force to replace the code files.`);
  console.log(`\nNext steps:\n${steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}\n\nDocs: https://github.com/yogesh2902/${NAME}#readme`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.command) {
    console.log(HELP);
    return;
  }
  if (args.command !== 'init') throw new UserError(`Unknown command "${args.command}". Try: npx ${NAME} init`);
  await init(args, process.cwd());
}

main().catch((e) => {
  console.error(e instanceof UserError ? `\n${e.message}` : e);
  process.exitCode = 1;
});
