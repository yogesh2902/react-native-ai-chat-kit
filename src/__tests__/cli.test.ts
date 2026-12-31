import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ts from 'typescript';

const CLI = resolve(__dirname, '../../bin/cli.js');
let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'chat-kit-init-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (path: string, content: unknown) => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), typeof content === 'string' ? content : JSON.stringify(content));
};
const read = (path: string) => readFileSync(join(dir, path), 'utf8');
const has = (path: string) => existsSync(join(dir, path));
const init = (...args: string[]) => {
  const r = spawnSync(process.execPath, [CLI, 'init', '--no-install', ...args], { cwd: dir, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};
const syntaxErrors = (path: string) =>
  (ts.transpileModule(read(path), { fileName: path, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, allowJs: true } }).diagnostics ?? []).map((d) => d.messageText);

const expoRouter = { dependencies: { expo: '~58', 'react-native': '0.88.1', 'expo-router': '~58', 'expo-constants': '~58' } };

describe('init', () => {
  it('sets up an Expo Router app with an API route', () => {
    write('package.json', expoRouter);
    write('tsconfig.json', {});
    write('src/app/index.tsx', '');
    write('app.json', { expo: { web: { output: 'server' } } });
    const { code, out } = init('--yes');
    expect(code).toBe(0);
    expect(read('src/app/chat.tsx')).toContain("Constants.expoConfig?.hostUri ?? 'localhost:8081'}/api/chat`");
    expect(read('src/app/api/chat+api.ts')).toContain('export const POST = handler;');
    expect(read('.env.example')).toMatch(/AI_PROVIDER=anthropic\nAI_API_KEY=\nAI_MODEL=claude-/);
    expect(syntaxErrors('src/app/chat.tsx')).toEqual([]);
    expect(syntaxErrors('src/app/api/chat+api.ts')).toEqual([]);
    expect(out).toContain('npx expo install react-native-ai-chat-kit');
    expect(out).not.toContain('"output": "server"');
  });

  it('says when API routes still need server output', () => {
    write('package.json', expoRouter);
    expect(init('--yes').out).toContain('"output": "server"');
    expect(has('app/chat.js')).toBe(true);
  });

  it('sets up a React Native CLI app with a Node server', () => {
    write('package.json', { dependencies: { 'react-native': '0.88.1' } });
    write('yarn.lock', '');
    const { out } = init('--provider', 'openai', '--model=my-model', '-y');
    expect(read('ChatScreen.js')).toContain("Platform.OS === 'android' ? '10.0.2.2' : 'localhost'}:3000/chat`");
    expect(read('ChatScreen.js')).not.toContain('expo-constants');
    expect(syntaxErrors('ChatScreen.js')).toEqual([]);
    expect(read('.env.example')).toMatch(/AI_PROVIDER=openai\nAI_API_KEY=\nAI_MODEL=my-model\n/);
    expect(out).toContain('yarn add react-native-ai-chat-kit');
  });

  it('can start with demo replies only', () => {
    write('package.json', { dependencies: { 'react-native': '0.88.1' } });
    init('--yes', '--server', 'none');
    expect(read('ChatScreen.js')).toContain('createMockTransport()');
    expect(syntaxErrors('ChatScreen.js')).toEqual([]);
    expect(has('.env.example')).toBe(false);
    expect(has('server')).toBe(false);
  });

  it('keeps existing files, and adds to an existing .env.example once', () => {
    write('package.json', { dependencies: { 'react-native': '0.88.1' } });
    write('ChatScreen.js', '// mine');
    write('.env.example', 'API_URL=x');
    const { out } = init('--yes');
    expect(out).toContain('left as it was: ChatScreen.js');
    expect(read('ChatScreen.js')).toBe('// mine');
    expect(read('.env.example')).toMatch(/^API_URL=x\n\n# AI chat/);
    const before = read('.env.example');
    init('--yes', '--force');
    expect(read('.env.example')).toBe(before);
    expect(read('ChatScreen.js')).toContain('ChatView');
  });

  it('warns when .env.local would be committed', () => {
    write('package.json', { dependencies: { 'react-native': '0.88.1' } });
    spawnSync('git', ['init', '-q'], { cwd: dir });
    expect(init('--yes').out).toContain('Add .env.local to .gitignore');
    write('.gitignore', '.env*.local\n');
    expect(init('--yes').out).not.toContain('Add .env.local to .gitignore');
  });

  it('explains mistakes and changes nothing', () => {
    expect(init('--yes')).toMatchObject({ code: 1, out: expect.stringContaining('No package.json here') });
    write('package.json', { dependencies: { next: '16' } });
    expect(init('--yes').out).toContain("doesn't look like a React Native or Expo app");
    write('package.json', { dependencies: { 'react-native': '1' } });
    expect(init('--yes', '--server', 'expo').out).toContain('needs Expo Router');
    expect(init('--provider', 'toString').out).toContain('--provider must be one of');
    expect(init('--nope').out).toContain('Unknown option "--nope"');
    expect(has('ChatScreen.js')).toBe(false);
  });

  // Needs the built server (`npm run build`), which CI makes after the tests; skipped without it.
  it.skipIf(!existsSync(resolve(__dirname, '../../lib/cjs/server/index.js')))('writes a Node server that runs', async () => {
    write('package.json', { type: 'module', dependencies: { 'react-native': '0.88.1' } });
    init('--yes');
    mkdirSync(join(dir, 'node_modules'));
    symlinkSync(resolve(__dirname, '../..'), join(dir, 'node_modules/react-native-ai-chat-kit'));
    const port = 20000 + Math.floor(Math.random() * 20000);
    const server = spawn(process.execPath, ['server/chat.cjs'], {
      cwd: dir,
      env: { ...process.env, PORT: String(port), AI_PROVIDER: 'openai', AI_API_KEY: 'k', AI_MODEL: 'm', AI_BASE_URL: 'http://127.0.0.1:1' },
    });
    try {
      await new Promise<void>((done, fail) => {
        server.stdout.once('data', () => done());
        server.stderr.once('data', (d) => fail(new Error(String(d))));
      });
      const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/chat`, { method: 'POST', body: JSON.stringify(body) });
      expect((await post({})).status).toBe(400);
      expect(await (await post({ messages: [{ role: 'user', content: 'hi' }] })).json()).toEqual({ error: 'Could not reach openai.' });
      expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
    } finally {
      server.kill();
    }
  });
});
