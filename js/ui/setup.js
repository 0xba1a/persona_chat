// js/ui/setup.js

export class SetupScreen {
  /**
   * @param {import('../storage/data-store.js').DataStore} dataStore
   * @param {function(): void} onComplete
   */
  constructor(dataStore, onComplete) {
    this._dataStore = dataStore;
    this._onComplete = onComplete;
    this._container = document.getElementById('setup-screen');
  }

  async checkAndShow() {
    const isComplete = await this._dataStore.settings.get('setup_complete');
    if (isComplete) {
      this._onComplete();
      return false;
    }
    this._render();
    return true;
  }

  _render() {
    this._container.classList.remove('hidden');
    this._container.innerHTML = '';

    const form = document.createElement('form');
    form.classList.add('setup-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this._complete(form);
    });

    const title = document.createElement('h2');
    title.textContent = 'Welcome to Persona Chat';
    form.appendChild(title);

    const subtitle = document.createElement('p');
    subtitle.textContent = 'Set up your profile and choose an AI backend to get started.';
    form.appendChild(subtitle);

    form.appendChild(this._createField('Your Name', 'setup-name', 'text', true));
    form.appendChild(this._createField('Age', 'setup-age', 'number', true));
    form.appendChild(this._createSelectField('Sex', 'setup-sex', [
      { value: 'male', label: 'Male' },
      { value: 'female', label: 'Female' },
      { value: 'non-binary', label: 'Non-binary' },
      { value: 'prefer not to say', label: 'Prefer not to say' },
    ]));

    const backendSection = document.createElement('fieldset');
    const backendLegend = document.createElement('legend');
    backendLegend.textContent = 'Choose AI Backend';
    backendSection.appendChild(backendLegend);

    const hasWebGPU = typeof navigator !== 'undefined' && !!navigator.gpu;
    if (hasWebGPU) {
      const note = document.createElement('p');
      note.classList.add('capability-note');
      note.textContent = '✓ Your browser supports WebGPU! Free in-browser AI is available.';
      backendSection.appendChild(note);
    }

    const backends = [
      { value: 'openai', label: 'OpenAI API (requires API key)' },
      { value: 'anthropic', label: 'Anthropic API (requires API key)' },
      { value: 'gemini', label: 'Google Gemini API (requires API key)' },
    ];
    if (hasWebGPU) {
      backends.unshift({ value: 'webllm', label: 'WebLLM — Free, runs in browser (recommended)' });
    }
    backends.push({ value: 'wllama', label: 'Wllama — Free, runs in browser (slower, CPU-only)' });

    for (const b of backends) {
      const label = document.createElement('label');
      label.classList.add('radio-option');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'setup-backend';
      radio.value = b.value;
      radio.required = true;
      label.appendChild(radio);
      label.appendChild(document.createTextNode(` ${b.label}`));
      backendSection.appendChild(label);
    }

    const apiKeyField = this._createField('API Key', 'setup-api-key', 'password', false);
    apiKeyField.id = 'api-key-field';
    apiKeyField.classList.add('hidden');
    backendSection.appendChild(apiKeyField);

    backendSection.addEventListener('change', (e) => {
      if (e.target.name === 'setup-backend') {
        const isApi = ['openai', 'anthropic', 'gemini'].includes(e.target.value);
        apiKeyField.classList.toggle('hidden', !isApi);
        const input = apiKeyField.querySelector('input');
        if (input) input.required = isApi;
      }
    });

    form.appendChild(backendSection);

    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.classList.add('btn-primary');
    submitBtn.textContent = 'Start Chatting';
    form.appendChild(submitBtn);

    this._container.appendChild(form);
  }

  async _complete(form) {
    const name = form.querySelector('#setup-name').value.trim();
    const age = parseInt(form.querySelector('#setup-age').value, 10);
    const sex = form.querySelector('#setup-sex').value;
    const backend = form.querySelector('input[name="setup-backend"]:checked')?.value;

    if (!name || !backend) return;

    await this._dataStore.settings.setMultiple({
      human_display_name: name,
      human_age: age || 0,
      human_sex: sex,
      llm_backend: backend,
      setup_complete: true,
    });

    this._container.classList.add('hidden');
    this._onComplete();
  }

  _createField(label, id, type, required) {
    const wrapper = document.createElement('div');
    wrapper.classList.add('form-field');
    const lbl = document.createElement('label');
    lbl.setAttribute('for', id);
    lbl.textContent = label;
    const input = document.createElement('input');
    input.id = id;
    input.type = type;
    input.required = required;
    wrapper.appendChild(lbl);
    wrapper.appendChild(input);
    return wrapper;
  }

  _createSelectField(label, id, options) {
    const wrapper = document.createElement('div');
    wrapper.classList.add('form-field');
    const lbl = document.createElement('label');
    lbl.setAttribute('for', id);
    lbl.textContent = label;
    const select = document.createElement('select');
    select.id = id;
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
}
