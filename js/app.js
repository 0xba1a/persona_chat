// js/app.js
import dataStore from './storage/data-store.js';
import { createProvider } from './llm/provider.js';
import { DEFAULT_PERSONAS, getEffectiveConfig } from './characters/personas.js';
import { CharacterAgent } from './agents/character-agent.js';
import { Dispatcher } from './orchestrator/dispatcher.js';
import { ChatArea, showTypingIndicator, hideTypingIndicator } from './ui/chat.js';
import { InputBar } from './ui/input.js';
import { Sidebar } from './ui/sidebar.js';
import { SettingsPanel } from './ui/settings.js';
import { CharacterConfigPanel } from './ui/character-config.js';
import { SetupScreen } from './ui/setup.js';

async function main() {
  const setup = new SetupScreen(dataStore, () => initializeApp());
  const showingSetup = await setup.checkAndShow();

  if (!showingSetup) {
    await initializeApp();
  }
}

async function initializeApp() {
  document.getElementById('app').classList.remove('hidden');

  // Initialize LLM provider
  const provider = await createProvider((progress) => {
    console.log(`Model loading: ${progress.status}`);
  });

  // Load character configs and create agents
  const characterConfigs = {};
  const agents = [];

  for (const id of Object.keys(DEFAULT_PERSONAS)) {
    const config = await getEffectiveConfig(id, dataStore);
    characterConfigs[id] = config;
    agents.push(new CharacterAgent(config, provider, dataStore));
  }

  // Create and initialize dispatcher
  const dispatcher = new Dispatcher(dataStore);
  await dispatcher.initialize();

  for (const agent of agents) {
    dispatcher.registerAgent(agent);
  }

  // Create UI components
  const chatArea = new ChatArea();
  const settingsPanel = new SettingsPanel(dataStore);
  settingsPanel.render();
  const characterConfigPanel = new CharacterConfigPanel(dataStore);

  const sidebar = new Sidebar(characterConfigs, (characterId) => {
    const config = characterConfigs[characterId];
    characterConfigPanel.open(characterId, config, (id, overrides) => {
      const agent = agents.find(a => a.id === id);
      if (agent && overrides) {
        const updated = { ...characterConfigs[id], ...overrides };
        agent.updateConfig(updated);
        characterConfigs[id] = updated;
      }
    });
  });
  sidebar.render();

  // Wire input bar to dispatcher
  const inputBar = new InputBar((text) => {
    inputBar.disable();
    dispatcher.handleMessage(text);
  });

  // Wire dispatcher callbacks to UI
  dispatcher.onMessageRendered = (msg) => {
    const config = msg.isHuman ? null : characterConfigs[msg.senderId];
    chatArea.renderMessage(msg, config);
  };

  dispatcher.onTypingStart = (characterName) => {
    const config = Object.values(characterConfigs).find(c => c.name === characterName);
    showTypingIndicator(characterName, config);
    sidebar.setTyping(characterName);
  };

  dispatcher.onTypingStop = (characterName) => {
    hideTypingIndicator();
    sidebar.clearTyping(characterName);
  };

  dispatcher.onDispatchComplete = () => {
    inputBar.enable();
  };

  // Load and render chat history
  const history = await dispatcher.loadHistory(50);
  chatArea.renderHistory(history, characterConfigs);

  // Apply saved theme
  const theme = await dataStore.settings.get('theme') ?? 'dark';
  document.documentElement.dataset.theme =
    theme === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : theme;
}

main().catch(err => {
  console.error('App initialization failed:', err);
  document.body.textContent = 'Failed to start Persona Chat. Check console for details.';
});
