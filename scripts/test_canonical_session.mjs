import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Isolated SDK seam. Never reads the operator's database or loads the installed host.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'compact-canonical-'));
const saved = { HOME: process.env.HOME, OPENCLAW_STATE_DIR: process.env.OPENCLAW_STATE_DIR };
const source = await fs.readFile(new URL('../hooks/compact-handoff/handler.ts', import.meta.url));
let passed = 0;
try {
  const sdk = path.join(root, 'node_modules/openclaw');
  await fs.mkdir(sdk, { recursive: true });
  await fs.writeFile(path.join(sdk, 'package.json'), JSON.stringify({ type: 'module', exports: {
    './plugin-sdk/session-store-runtime': './store.js', './plugin-sdk/session-transcript-runtime': './transcript.js',
  } }));
  await fs.writeFile(path.join(sdk, 'store.js'), 'export async function getSessionEntryAsync(){return globalThis.__compactCanonical.entry();}');
  await fs.writeFile(path.join(sdk, 'transcript.js'), 'export async function resolveSessionTranscriptIdentity(){return globalThis.__compactCanonical.identity();} export async function readSessionTranscriptRawDelta(input){return globalThis.__compactCanonical.page(input);}');
  const staged = path.join(root, 'handler.ts');
  await fs.writeFile(staged, source);
  const { default: handler } = await import(pathToFileURL(staged));
  async function fixture(name, mutate = () => {}) {
    const home = path.join(root, name);
    const state = path.join(home, '.openclaw');
    const agent = path.join(state, 'agents/main/agent');
    await fs.mkdir(agent, { recursive: true, mode: 0o700 });
    for (const dir of [state, path.join(state, 'agents'), path.join(state, 'agents/main'), agent]) await fs.chmod(dir, 0o700);
    const store = path.join(agent, 'openclaw-agent.sqlite');
    await fs.writeFile(store, 'fixture only', { mode: 0o600 });
    process.env.HOME = home; process.env.OPENCLAW_STATE_DIR = state;
    const sessionKey = 'agent:main:test'; const sessionId = 'canonical-session';
    const record = { id: 'message-1', parentId: null, type: 'message', message: { role: 'user', content: 'Canonical synthetic request' } };
    const model = { entry: async () => ({ sessionId }), identity: async () => ({ sessionId, sessionKey, agentId: 'main' }),
      page: async ({ cursor }) => ({ kind: 'page', cursor: 'fixture-cursor', events: cursor ? [] : [{ event: record }], serializedBytes: cursor ? 0 : 160, hasMore: false }),
      record, home, state, store, sessionKey, sessionId };
    await mutate(model); globalThis.__compactCanonical = model;
    const event = { type: 'session', action: 'compact:before', sessionKey, timestamp: new Date().toISOString(), context: { workspaceDir: home, sessionEntry: { sessionId } } };
    // Stale migration-sidecar evidence must never become canonical content.
    const legacy = path.join(state, 'agents/main/sessions'); await fs.mkdir(legacy, { recursive: true });
    await fs.writeFile(path.join(legacy, 'sessions.json'), JSON.stringify({ [sessionKey]: { sessionId: 'legacy-session' } }));
    await fs.writeFile(path.join(legacy, 'legacy-session.jsonl'), JSON.stringify({ type: 'message', message: { role: 'user', content: 'STALE_PRIVATE_SIDECAR' } }));
    const before = await fs.readFile(store);
    await handler(event);
    const directory = path.join(home, 'memory/session_handoffs');
    let text = '';
    for (const file of await fs.readdir(directory).catch(() => [])) if (file.endsWith('.MEMORY.md')) text += await fs.readFile(path.join(directory, file), 'utf8');
    assert.ok(!text.includes('STALE_PRIVATE_SIDECAR'), name + ': stale fallback');
    assert.deepEqual(await fs.readFile(store), before, name + ': source database mutated');
    return { text, model, event, handler };
  }
  const positive = await fixture('linear');
  assert.match(positive.text, /Canonical synthetic request/); assert.match(positive.text, /canonicalCursor: [0-9a-f]{64}/);
  passed++;
  for (const [name, mutate] of [
    ['wrong-identity', m => { m.identity = async () => ({ sessionId: m.sessionId, sessionKey: 'agent:other:test', agentId: 'main' }); }],
    ['entry-rotated', m => { m.entry = async () => ({ sessionId: 'rotated' }); }],
    ['sdk-error', m => { m.page = async () => { throw Error('fixture-error'); }; }],
    ['nonlinear', m => { m.record.parentId = 'retired-branch'; }],
    ['branch-summary', m => { m.record.type = 'branch_summary'; }],
    ['invalid-page', m => { m.page = async () => ({ kind: 'page', cursor: 'x', events: [], serializedBytes: -1, hasMore: false }); }],
    ['oversized', m => { m.page = async () => ({ kind: 'page', requiredBytes: 3 * 1024 * 1024 }); }],
    ['cursor-stalled', m => { m.page = async () => ({ kind: 'page', cursor: 'x', events: [], serializedBytes: 0, hasMore: true }); }],
    ['append-fence', m => { m.page = async () => ({ kind: 'page', cursor: 'x', events: [{ event: m.record }], serializedBytes: 160, hasMore: false }); }],
    ['unsafe-directory', async m => { await fs.chmod(path.dirname(m.store), 0o777); }],
    ['symlink-store', async m => { await fs.rename(m.store, m.store + '.target'); await fs.symlink(m.store + '.target', m.store); }],
  ]) {
    const { text } = await fixture(name, mutate); assert.equal(text, '', name + ': unsafe handoff created'); passed++;
  }
  // A bootstrap after a canonical append must not reinject the previous handoff.
  const stale = await fixture('bootstrap-stale');
  globalThis.__compactCanonical.page = async ({ cursor }) => ({ kind: 'page', cursor: 'changed-cursor', events: cursor ? [] : [{ event: stale.model.record }], serializedBytes: cursor ? 0 : 160, hasMore: false });
  const bootstrap = { ...stale.event, type: 'agent', action: 'bootstrap', context: { ...stale.event.context, bootstrapFiles: [] } };
  await handler(bootstrap); assert.equal(bootstrap.context.bootstrapFiles.length, 0); passed++;
  console.log('PASS canonical session cases=' + passed + ' (synthetic SDK, bounded reads, source unchanged, identity/branch/cursor/symlink/failure negatives)');
} finally {
  delete globalThis.__compactCanonical;
  for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  await fs.rm(root, { recursive: true, force: true });
}
