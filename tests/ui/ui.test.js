import { describe, it, expect, beforeEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import Dexie from 'dexie';
import { DataStore } from '../../js/storage/data-store.js';

function uid() {
  return `ui-test-${Date.now()}-${Math.random()}`;
}

function createTestStore(name) {
  const db = new Dexie(name);
  db.version(1).stores({
    messages: 'id, timestamp, senderName, senderId',
    character_facts: '++id, characterId, aboutMember, [characterId+aboutMember+key]',
    affinity: '++id, characterId, [characterId+aboutMember]',
    embeddings: 'messageId, senderName, timestamp',
    settings: 'key',
    character_overrides: 'characterId',
  });
  return new DataStore(db);
}

/**
 * Setup a minimal DOM for the UI components.
 */
function setupDOM() {
  const dom = new JSDOM(`
    <div id="setup-screen" class="screen hidden"></div>
    <div id="app" class="screen hidden">
      <header id="header">
        <button id="sidebar-toggle">☰</button>
        <h1>Persona Chat</h1>
        <button id="settings-btn">⚙️</button>
      </header>
      <div id="main-content">
        <aside id="sidebar"></aside>
        <div id="chat-container">
          <div id="message-list" role="log" aria-live="polite"></div>
          <div id="typing-indicator" class="hidden">
            <span id="typing-name"></span>
            <span class="typing-dots"><span>.</span><span>.</span><span>.</span></span>
          </div>
          <div id="input-bar">
            <textarea id="message-input" placeholder="Type a message..." rows="1"></textarea>
            <button id="send-btn">Send</button>
          </div>
        </div>
      </div>
      <div id="settings-modal" class="modal hidden"></div>
      <div id="character-config-panel" class="modal hidden"></div>
    </div>
  `);

  // Assign DOM globals
  global.document = dom.window.document;
  global.window = dom.window;
  global.HTMLElement = dom.window.HTMLElement;
  global.CSS = { escape: (str) => str };

  return dom;
}

// ──────────────────────────────────────
// ChatArea
// ──────────────────────────────────────
describe('ChatArea', () => {
  let ChatArea, showTypingIndicator, hideTypingIndicator;

  beforeEach(async () => {
    setupDOM();
    const mod = await import('../../js/ui/chat.js');
    ChatArea = mod.ChatArea;
    showTypingIndicator = mod.showTypingIndicator;
    hideTypingIndicator = mod.hideTypingIndicator;
  });

  it('renders a human message bubble', () => {
    const chatArea = new ChatArea();
    chatArea.renderMessage({
      id: 'msg-1',
      senderId: 'user',
      senderName: 'Alice',
      content: 'Hello world!',
      timestamp: Date.now(),
      isHuman: true,
    });

    const messageList = document.getElementById('message-list');
    const bubbles = messageList.querySelectorAll('.message-bubble');
    expect(bubbles.length).toBe(1);
    expect(bubbles[0].classList.contains('message-human')).toBe(true);
    expect(bubbles[0].querySelector('.message-content').textContent).toBe('Hello world!');
  });

  it('renders a bot message with avatar and name', () => {
    const chatArea = new ChatArea();
    chatArea.renderMessage(
      {
        id: 'msg-2',
        senderId: 'sunny',
        senderName: 'Sunny',
        content: 'Hey there!',
        timestamp: Date.now(),
        isHuman: false,
      },
      { id: 'sunny', name: 'Sunny', avatar: '☀️', accentColor: '#FFB833' }
    );

    const messageList = document.getElementById('message-list');
    const bubble = messageList.querySelector('.message-bot');
    expect(bubble).toBeDefined();
    expect(bubble.querySelector('.message-avatar').textContent).toBe('☀️');
    expect(bubble.querySelector('.message-name').textContent).toBe('Sunny');
    expect(bubble.querySelector('.message-content').textContent).toBe('Hey there!');
  });

  it('does not render header for human messages', () => {
    const chatArea = new ChatArea();
    chatArea.renderMessage({
      id: 'msg-3',
      senderId: 'user',
      senderName: 'Alice',
      content: 'No header',
      timestamp: Date.now(),
      isHuman: true,
    });

    const messageList = document.getElementById('message-list');
    const header = messageList.querySelector('.message-header');
    expect(header).toBeNull();
  });

  it('uses textContent for XSS safety (not innerHTML)', () => {
    const chatArea = new ChatArea();
    chatArea.renderMessage({
      id: 'msg-4',
      senderId: 'user',
      senderName: 'Alice',
      content: '<script>alert("xss")</script>',
      timestamp: Date.now(),
      isHuman: true,
    });

    const content = document.querySelector('.message-content');
    expect(content.textContent).toBe('<script>alert("xss")</script>');
    // innerHTML should have escaped entities, NOT executable script
    expect(content.innerHTML).not.toContain('<script>');
  });

  it('renderHistory renders multiple messages', () => {
    const chatArea = new ChatArea();
    const messages = [
      { id: 'm1', senderId: 'user', senderName: 'Alice', content: 'Hi', timestamp: 1000, isHuman: true },
      { id: 'm2', senderId: 'sunny', senderName: 'Sunny', content: 'Hey!', timestamp: 2000, isHuman: false },
    ];
    const configs = {
      sunny: { id: 'sunny', name: 'Sunny', avatar: '☀️', accentColor: '#FFB833' },
    };

    chatArea.renderHistory(messages, configs);

    const bubbles = document.querySelectorAll('.message-bubble');
    expect(bubbles.length).toBe(2);
  });

  it('clear removes all messages', () => {
    const chatArea = new ChatArea();
    chatArea.renderMessage({
      id: 'msg-5', senderId: 'user', senderName: 'Alice',
      content: 'Test', timestamp: Date.now(), isHuman: true,
    });
    chatArea.clear();

    const messageList = document.getElementById('message-list');
    expect(messageList.children.length).toBe(0);
  });

  it('showTypingIndicator shows indicator', () => {
    showTypingIndicator('Sunny', { avatar: '☀️' });
    const indicator = document.getElementById('typing-indicator');
    expect(indicator.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('typing-name').textContent).toContain('Sunny');
  });

  it('hideTypingIndicator hides indicator', () => {
    showTypingIndicator('Sunny');
    hideTypingIndicator();
    const indicator = document.getElementById('typing-indicator');
    expect(indicator.classList.contains('hidden')).toBe(true);
  });
});

// ──────────────────────────────────────
// InputBar
// ──────────────────────────────────────
describe('InputBar', () => {
  let InputBar;

  beforeEach(async () => {
    setupDOM();
    const mod = await import('../../js/ui/input.js');
    InputBar = mod.InputBar;
  });

  it('calls onSend with trimmed text on send', () => {
    const onSend = vi.fn();
    const inputBar = new InputBar(onSend);
    const textarea = document.getElementById('message-input');
    textarea.value = '  Hello world  ';

    document.getElementById('send-btn').click();

    expect(onSend).toHaveBeenCalledWith('Hello world');
    expect(textarea.value).toBe('');
  });

  it('does not send empty messages', () => {
    const onSend = vi.fn();
    new InputBar(onSend);
    const textarea = document.getElementById('message-input');
    textarea.value = '   ';

    document.getElementById('send-btn').click();

    expect(onSend).not.toHaveBeenCalled();
  });

  it('disable prevents sending', () => {
    const onSend = vi.fn();
    const inputBar = new InputBar(onSend);
    const textarea = document.getElementById('message-input');
    textarea.value = 'Test';

    inputBar.disable();
    document.getElementById('send-btn').click();

    expect(onSend).not.toHaveBeenCalled();
    expect(textarea.disabled).toBe(true);
    expect(document.getElementById('send-btn').disabled).toBe(true);
  });

  it('enable re-enables input', () => {
    const onSend = vi.fn();
    const inputBar = new InputBar(onSend);
    inputBar.disable();
    inputBar.enable();

    const textarea = document.getElementById('message-input');
    expect(textarea.disabled).toBe(false);
    expect(document.getElementById('send-btn').disabled).toBe(false);
    expect(textarea.placeholder).toBe('Type a message...');
  });
});

// ──────────────────────────────────────
// Sidebar
// ──────────────────────────────────────
describe('Sidebar', () => {
  let Sidebar;

  beforeEach(async () => {
    setupDOM();
    const mod = await import('../../js/ui/sidebar.js');
    Sidebar = mod.Sidebar;
  });

  it('renders character list', () => {
    const configs = {
      sunny: { id: 'sunny', name: 'Sunny', avatar: '☀️', accentColor: '#FFB833' },
      rex: { id: 'rex', name: 'Rex', avatar: '🔥', accentColor: '#E53935' },
    };
    const onClick = vi.fn();
    const sidebar = new Sidebar(configs, onClick);
    sidebar.render();

    const items = document.querySelectorAll('.character-item');
    expect(items.length).toBe(2);
    expect(items[0].querySelector('.character-name').textContent).toBe('Sunny');
    expect(items[1].querySelector('.character-name').textContent).toBe('Rex');
  });

  it('calls onCharacterClick when character is clicked', () => {
    const configs = {
      sunny: { id: 'sunny', name: 'Sunny', avatar: '☀️', accentColor: '#FFB833' },
    };
    const onClick = vi.fn();
    const sidebar = new Sidebar(configs, onClick);
    sidebar.render();

    document.querySelector('.character-item').click();
    expect(onClick).toHaveBeenCalledWith('sunny');
  });

  it('updateMoodIndicator changes mood emoji', () => {
    const configs = {
      sunny: { id: 'sunny', name: 'Sunny', avatar: '☀️', accentColor: '#FFB833' },
    };
    const sidebar = new Sidebar(configs, vi.fn());
    sidebar.render();

    sidebar.updateMoodIndicator('sunny', 0.8);
    const mood = document.querySelector('.character-mood[data-character-id="sunny"]');
    expect(mood.textContent).toBe('😊');

    sidebar.updateMoodIndicator('sunny', -0.6);
    expect(mood.textContent).toBe('😠');
  });

  it('setTyping and clearTyping toggle is-typing class', () => {
    const configs = {
      sunny: { id: 'sunny', name: 'Sunny', avatar: '☀️', accentColor: '#FFB833' },
    };
    const sidebar = new Sidebar(configs, vi.fn());
    sidebar.render();

    sidebar.setTyping('Sunny');
    const item = document.querySelector('.character-item');
    expect(item.classList.contains('is-typing')).toBe(true);

    sidebar.clearTyping('Sunny');
    expect(item.classList.contains('is-typing')).toBe(false);
  });
});

// ──────────────────────────────────────
// SetupScreen
// ──────────────────────────────────────
describe('SetupScreen', () => {
  let SetupScreen, store;

  beforeEach(async () => {
    setupDOM();
    store = createTestStore(uid());
    const mod = await import('../../js/ui/setup.js');
    SetupScreen = mod.SetupScreen;
  });

  it('calls onComplete immediately when setup is already done', async () => {
    await store.settings.set('setup_complete', true);
    const onComplete = vi.fn();
    const setup = new SetupScreen(store, onComplete);
    const shown = await setup.checkAndShow();

    expect(shown).toBe(false);
    expect(onComplete).toHaveBeenCalled();
  });

  it('shows setup screen when not yet completed', async () => {
    const onComplete = vi.fn();
    const setup = new SetupScreen(store, onComplete);
    const shown = await setup.checkAndShow();

    expect(shown).toBe(true);
    expect(onComplete).not.toHaveBeenCalled();
    const container = document.getElementById('setup-screen');
    expect(container.classList.contains('hidden')).toBe(false);
  });

  it('renders setup form with required fields', async () => {
    const setup = new SetupScreen(store, vi.fn());
    await setup.checkAndShow();

    expect(document.querySelector('#setup-name')).toBeTruthy();
    expect(document.querySelector('#setup-age')).toBeTruthy();
    expect(document.querySelector('#setup-sex')).toBeTruthy();
    expect(document.querySelector('input[name="setup-backend"]')).toBeTruthy();
  });
});

// ──────────────────────────────────────
// SettingsPanel
// ──────────────────────────────────────
describe('SettingsPanel', () => {
  let SettingsPanel, store;

  beforeEach(async () => {
    setupDOM();
    store = createTestStore(uid());
    const mod = await import('../../js/ui/settings.js');
    SettingsPanel = mod.SettingsPanel;
  });

  it('renders settings form with sections', () => {
    const panel = new SettingsPanel(store);
    panel.render();

    const modal = document.getElementById('settings-modal');
    expect(modal.querySelector('.settings-content')).toBeTruthy();
    expect(modal.querySelectorAll('fieldset').length).toBeGreaterThanOrEqual(3);
  });

  it('opens and closes the modal', () => {
    const panel = new SettingsPanel(store);
    panel.render();

    panel.open();
    expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);

    panel.close();
    expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(true);
  });
});

// ──────────────────────────────────────
// CharacterConfigPanel
// ──────────────────────────────────────
describe('CharacterConfigPanel', () => {
  let CharacterConfigPanel, store;

  beforeEach(async () => {
    setupDOM();
    store = createTestStore(uid());
    const mod = await import('../../js/ui/character-config.js');
    CharacterConfigPanel = mod.CharacterConfigPanel;
  });

  it('opens with character config fields', async () => {
    const panel = new CharacterConfigPanel(store);
    const config = {
      id: 'sunny', name: 'Sunny', avatar: '☀️',
      systemPrompt: 'You are Sunny',
      responseTendency: { baseRate: 0.75, silenceThreshold: 0.25 },
      generationSettings: { temperature: 0.7, maxTokens: 200 },
      memorySettings: { memoryCapacity: 100, affinityGrowthRate: 0.08 },
    };

    await panel.open('sunny', config, vi.fn());

    const panelEl = document.getElementById('character-config-panel');
    expect(panelEl.classList.contains('hidden')).toBe(false);
    expect(panelEl.querySelector('#config-system-prompt')).toBeTruthy();
    expect(panelEl.querySelector('#config-base-rate')).toBeTruthy();
    expect(panelEl.querySelector('#config-temp')).toBeTruthy();
  });

  it('closes the panel', async () => {
    const panel = new CharacterConfigPanel(store);
    const config = {
      id: 'sunny', name: 'Sunny', avatar: '☀️',
      systemPrompt: 'test',
      responseTendency: { baseRate: 0.75, silenceThreshold: 0.25 },
      generationSettings: { temperature: 0.7, maxTokens: 200 },
      memorySettings: { memoryCapacity: 100, affinityGrowthRate: 0.08 },
    };

    await panel.open('sunny', config, vi.fn());
    panel.close();

    expect(document.getElementById('character-config-panel').classList.contains('hidden')).toBe(true);
  });
});
