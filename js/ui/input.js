// js/ui/input.js

export class InputBar {
  /**
   * @param {function(string): void} onSend
   */
  constructor(onSend) {
    this._onSend = onSend;
    this._textarea = document.getElementById('message-input');
    this._sendBtn = document.getElementById('send-btn');
    this._isDisabled = false;

    this._bindEvents();
  }

  _bindEvents() {
    this._sendBtn.addEventListener('click', () => this._send());

    this._textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this._send();
      }
    });

    this._textarea.addEventListener('input', () => {
      this._textarea.style.height = 'auto';
      this._textarea.style.height = Math.min(this._textarea.scrollHeight, 120) + 'px';
    });
  }

  _send() {
    if (this._isDisabled) return;
    const text = this._textarea.value.trim();
    if (!text) return;

    this._textarea.value = '';
    this._textarea.style.height = 'auto';
    this._onSend(text);
  }

  disable() {
    this._isDisabled = true;
    this._textarea.disabled = true;
    this._sendBtn.disabled = true;
    this._textarea.placeholder = 'Characters are responding...';
  }

  enable() {
    this._isDisabled = false;
    this._textarea.disabled = false;
    this._sendBtn.disabled = false;
    this._textarea.placeholder = 'Type a message...';
    this._textarea.focus();
  }
}
