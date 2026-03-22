// js/ui/character-config.js

export class CharacterConfigPanel {
  /**
   * @param {import('../storage/data-store.js').DataStore} dataStore
   */
  constructor(dataStore) {
    this._dataStore = dataStore;
    this._panel = document.getElementById('character-config-panel');
    this._currentCharacterId = null;
  }

  async open(characterId, currentConfig, onSave) {
    this._currentCharacterId = characterId;
    this._panel.classList.remove('hidden');
    this._panel.innerHTML = '';

    const content = document.createElement('div');
    content.classList.add('config-content');

    const title = document.createElement('h3');
    title.textContent = `Customize ${currentConfig.avatar} ${currentConfig.name}`;
    content.appendChild(title);

    const closeBtn = document.createElement('button');
    closeBtn.classList.add('modal-close');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());
    content.appendChild(closeBtn);

    content.appendChild(this._createTextarea(
      'System Prompt (Personality)', 'config-system-prompt',
      currentConfig.systemPrompt, 8
    ));

    content.appendChild(this._createNumberInput(
      'Base Response Rate (0-1)', 'config-base-rate',
      currentConfig.responseTendency.baseRate, 0, 1, 0.05
    ));
    content.appendChild(this._createNumberInput(
      'Silence Threshold (0-1)', 'config-silence',
      currentConfig.responseTendency.silenceThreshold, 0, 1, 0.05
    ));

    content.appendChild(this._createNumberInput(
      'Temperature (0-2)', 'config-temp',
      currentConfig.generationSettings.temperature, 0, 2, 0.1
    ));
    content.appendChild(this._createNumberInput(
      'Max Tokens', 'config-max-tokens',
      currentConfig.generationSettings.maxTokens, 50, 1000, 50
    ));

    content.appendChild(this._createNumberInput(
      'Memory Capacity', 'config-memory-cap',
      currentConfig.memorySettings.memoryCapacity, 10, 500, 10
    ));
    content.appendChild(this._createNumberInput(
      'Affinity Growth Rate', 'config-affinity-growth',
      currentConfig.memorySettings.affinityGrowthRate, 0.01, 0.2, 0.01
    ));

    const btnRow = document.createElement('div');
    btnRow.classList.add('btn-row');

    const saveBtn = document.createElement('button');
    saveBtn.classList.add('btn-primary');
    saveBtn.textContent = 'Save Changes';
    saveBtn.addEventListener('click', async () => {
      const overrides = this._collectOverrides(currentConfig);
      await this._dataStore.characterOverrides.save(characterId, overrides);
      onSave(characterId, overrides);
      this.close();
    });

    const resetBtn = document.createElement('button');
    resetBtn.classList.add('btn-secondary');
    resetBtn.textContent = 'Reset to Defaults';
    resetBtn.addEventListener('click', async () => {
      await this._dataStore.characterOverrides.delete(characterId);
      onSave(characterId, null);
      this.close();
    });

    btnRow.appendChild(saveBtn);
    btnRow.appendChild(resetBtn);
    content.appendChild(btnRow);

    this._panel.appendChild(content);
  }

  close() {
    this._panel.classList.add('hidden');
    this._currentCharacterId = null;
  }

  _collectOverrides(currentConfig) {
    const overrides = {};

    const systemPrompt = this._panel.querySelector('#config-system-prompt')?.value;
    if (systemPrompt !== currentConfig.systemPrompt) {
      overrides.systemPrompt = systemPrompt;
    }

    const baseRate = parseFloat(this._panel.querySelector('#config-base-rate')?.value);
    if (!isNaN(baseRate) && baseRate !== currentConfig.responseTendency.baseRate) {
      overrides.responseTendency = { ...overrides.responseTendency, baseRate };
    }

    const silence = parseFloat(this._panel.querySelector('#config-silence')?.value);
    if (!isNaN(silence) && silence !== currentConfig.responseTendency.silenceThreshold) {
      overrides.responseTendency = { ...overrides.responseTendency, silenceThreshold: silence };
    }

    const temp = parseFloat(this._panel.querySelector('#config-temp')?.value);
    if (!isNaN(temp) && temp !== currentConfig.generationSettings.temperature) {
      overrides.generationSettings = { ...overrides.generationSettings, temperature: temp };
    }

    const maxTokens = parseInt(this._panel.querySelector('#config-max-tokens')?.value, 10);
    if (!isNaN(maxTokens) && maxTokens !== currentConfig.generationSettings.maxTokens) {
      overrides.generationSettings = { ...overrides.generationSettings, maxTokens };
    }

    const memoryCap = parseInt(this._panel.querySelector('#config-memory-cap')?.value, 10);
    if (!isNaN(memoryCap) && memoryCap !== currentConfig.memorySettings.memoryCapacity) {
      overrides.memorySettings = { ...overrides.memorySettings, memoryCapacity: memoryCap };
    }

    const growth = parseFloat(this._panel.querySelector('#config-affinity-growth')?.value);
    if (!isNaN(growth) && growth !== currentConfig.memorySettings.affinityGrowthRate) {
      overrides.memorySettings = { ...overrides.memorySettings, affinityGrowthRate: growth };
    }

    return overrides;
  }

  _createTextarea(label, id, value, rows) {
    const wrapper = document.createElement('div');
    wrapper.classList.add('form-field');
    const lbl = document.createElement('label');
    lbl.setAttribute('for', id);
    lbl.textContent = label;
    const textarea = document.createElement('textarea');
    textarea.id = id;
    textarea.rows = rows;
    textarea.value = value;
    wrapper.appendChild(lbl);
    wrapper.appendChild(textarea);
    return wrapper;
  }

  _createNumberInput(label, id, value, min, max, step) {
    const wrapper = document.createElement('div');
    wrapper.classList.add('form-field');
    const lbl = document.createElement('label');
    lbl.setAttribute('for', id);
    lbl.textContent = label;
    const input = document.createElement('input');
    input.id = id;
    input.type = 'number';
    input.value = value;
    input.min = min;
    input.max = max;
    input.step = step;
    wrapper.appendChild(lbl);
    wrapper.appendChild(input);
    return wrapper;
  }
}
