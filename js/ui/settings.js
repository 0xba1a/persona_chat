// js/ui/settings.js

export class SettingsPanel {
  /**
   * @param {import('../storage/data-store.js').DataStore} dataStore
   */
  constructor(dataStore) {
    this._dataStore = dataStore;
    this._modal = document.getElementById('settings-modal');
    this._isOpen = false;

    this._bindOpenClose();
  }

  render() {
    this._modal.innerHTML = '';

    const content = document.createElement('div');
    content.classList.add('settings-content');

    const closeBtn = document.createElement('button');
    closeBtn.classList.add('modal-close');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());
    content.appendChild(closeBtn);

    // User Profile
    content.appendChild(this._createSection('User Profile', [
      this._createInput('display-name', 'Display Name', 'text', 'human_display_name'),
      this._createInput('age', 'Age', 'number', 'human_age'),
      this._createSelect('sex', 'Sex', [
        { value: 'male', label: 'Male' },
        { value: 'female', label: 'Female' },
        { value: 'non-binary', label: 'Non-binary' },
        { value: 'prefer not to say', label: 'Prefer not to say' },
      ], 'human_sex'),
    ]));

    // LLM Backend
    content.appendChild(this._createSection('LLM Backend', [
      this._createRadioGroup('llm-backend', 'Backend', [
        { value: 'webllm', label: 'WebLLM (WebGPU)' },
        { value: 'wllama', label: 'Wllama (WASM)' },
        { value: 'openai', label: 'OpenAI API' },
        { value: 'anthropic', label: 'Anthropic API' },
        { value: 'gemini', label: 'Google Gemini API' },
      ], 'llm_backend'),
      this._createSelect('llm-model', 'Model', [], 'llm_model'),
      this._createInput('api-key', 'API Key', 'password', null),
    ]));

    // Chat Settings
    content.appendChild(this._createSection('Chat Settings', [
      this._createInput('max-depth', 'Max Response Depth', 'number', 'max_depth'),
      this._createInput('bot-prob', 'Bot-to-Bot Probability', 'number', 'bot_response_probability'),
    ]));

    // Theme
    content.appendChild(this._createSection('Theme', [
      this._createRadioGroup('theme', 'Theme', [
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
        { value: 'system', label: 'System' },
      ], 'theme'),
    ]));

    const saveBtn = document.createElement('button');
    saveBtn.classList.add('btn-primary');
    saveBtn.textContent = 'Save Settings';
    saveBtn.addEventListener('click', () => this._save());
    content.appendChild(saveBtn);

    const clearBtn = document.createElement('button');
    clearBtn.classList.add('btn-danger');
    clearBtn.textContent = 'Clear All Data';
    clearBtn.addEventListener('click', () => this._confirmClearAll());
    content.appendChild(clearBtn);

    this._modal.appendChild(content);
  }

  async loadValues() {
    const settings = await this._dataStore.settings.getMultiple([
      'human_display_name', 'human_age', 'human_sex',
      'llm_backend', 'llm_model', 'theme',
      'max_depth', 'bot_response_probability',
    ]);

    this._setFieldValue('display-name', settings.human_display_name);
    this._setFieldValue('age', settings.human_age);
    this._setFieldValue('sex', settings.human_sex);
    this._setFieldValue('llm-backend', settings.llm_backend);
    this._setFieldValue('llm-model', settings.llm_model);
    this._setFieldValue('theme', settings.theme);
    this._setFieldValue('max-depth', settings.max_depth);
    this._setFieldValue('bot-prob', settings.bot_response_probability);
  }

  async _save() {
    const pairs = {};
    pairs.human_display_name = this._getFieldValue('display-name');
    pairs.human_age = parseInt(this._getFieldValue('age'), 10) || 0;
    pairs.human_sex = this._getFieldValue('sex');
    pairs.llm_backend = this._getFieldValue('llm-backend');
    pairs.llm_model = this._getFieldValue('llm-model');
    pairs.theme = this._getFieldValue('theme');
    pairs.max_depth = parseInt(this._getFieldValue('max-depth'), 10) || 2;
    pairs.bot_response_probability = parseFloat(this._getFieldValue('bot-prob')) || 0.15;

    await this._dataStore.settings.setMultiple(pairs);

    this._applyTheme(pairs.theme);
    this.close();
  }

  _applyTheme(theme) {
    if (theme === 'system') {
      const preferred = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      document.documentElement.dataset.theme = preferred;
    } else {
      document.documentElement.dataset.theme = theme;
    }
  }

  async _confirmClearAll() {
    if (confirm('This will delete ALL chat history, settings, and character data. This cannot be undone. Continue?')) {
      await this._dataStore.deleteAll();
      location.reload();
    }
  }

  open() {
    this._modal.classList.remove('hidden');
    this._isOpen = true;
    this.loadValues();
  }

  close() {
    this._modal.classList.add('hidden');
    this._isOpen = false;
  }

  _bindOpenClose() {
    document.getElementById('settings-btn')
      ?.addEventListener('click', () => this.open());
  }

  _createSection(title, children) {
    const section = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    section.appendChild(legend);
    children.forEach(child => section.appendChild(child));
    return section;
  }

  _createInput(id, label, type, settingsKey) {
    const wrapper = document.createElement('div');
    wrapper.classList.add('form-field');
    const lbl = document.createElement('label');
    lbl.setAttribute('for', id);
    lbl.textContent = label;
    const input = document.createElement('input');
    input.id = id;
    input.type = type;
    if (settingsKey) input.dataset.settingsKey = settingsKey;
    wrapper.appendChild(lbl);
    wrapper.appendChild(input);
    return wrapper;
  }

  _createSelect(id, label, options, settingsKey) {
    const wrapper = document.createElement('div');
    wrapper.classList.add('form-field');
    const lbl = document.createElement('label');
    lbl.setAttribute('for', id);
    lbl.textContent = label;
    const select = document.createElement('select');
    select.id = id;
    if (settingsKey) select.dataset.settingsKey = settingsKey;
    for (const opt of options) {
      const option = document.createElement('option');
      option.value = opt.value;
      option.textContent = opt.label;
      select.appendChild(option);
    }
    wrapper.appendChild(lbl);
    wrapper.appendChild(select);
    return wrapper;
  }

  _createRadioGroup(name, label, options, settingsKey) {
    const wrapper = document.createElement('div');
    wrapper.classList.add('form-field');
    const lbl = document.createElement('span');
    lbl.textContent = label;
    wrapper.appendChild(lbl);
    for (const opt of options) {
      const radioLabel = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.value = opt.value;
      if (settingsKey) input.dataset.settingsKey = settingsKey;
      radioLabel.appendChild(input);
      radioLabel.appendChild(document.createTextNode(` ${opt.label}`));
      wrapper.appendChild(radioLabel);
    }
    return wrapper;
  }

  _setFieldValue(id, value) {
    if (value === undefined || value === null) return;
    const el = this._modal.querySelector(`#${CSS.escape(id)}`);
    if (el) {
      if (el.tagName === 'SELECT' || el.tagName === 'INPUT') el.value = value;
    }
    const radio = this._modal.querySelector(`input[name="${CSS.escape(id)}"][value="${CSS.escape(String(value))}"]`);
    if (radio) radio.checked = true;
  }

  _getFieldValue(id) {
    const el = this._modal.querySelector(`#${CSS.escape(id)}`);
    if (el) return el.value;
    const checked = this._modal.querySelector(`input[name="${CSS.escape(id)}"]:checked`);
    return checked?.value ?? '';
  }
}
