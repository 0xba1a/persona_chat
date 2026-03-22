// js/ui/chat.js

export class ChatArea {
  constructor() {
    this._messageList = document.getElementById('message-list');
    this._isAutoScrollEnabled = true;

    this._messageList.addEventListener('scroll', () => {
      const { scrollTop, scrollHeight, clientHeight } = this._messageList;
      this._isAutoScrollEnabled = scrollHeight - scrollTop - clientHeight < 50;
    });
  }

  renderMessage(message, characterConfig = null) {
    const bubble = document.createElement('div');
    bubble.classList.add('message-bubble');
    bubble.dataset.senderId = message.senderId;
    bubble.dataset.messageId = message.id;

    if (message.isHuman) {
      bubble.classList.add('message-human');
    } else {
      bubble.classList.add('message-bot');
      if (characterConfig) {
        bubble.style.setProperty('--accent', characterConfig.accentColor);
      }
    }

    if (!message.isHuman && characterConfig) {
      const header = document.createElement('div');
      header.classList.add('message-header');

      const avatar = document.createElement('span');
      avatar.classList.add('message-avatar');
      avatar.textContent = characterConfig.avatar;

      const name = document.createElement('span');
      name.classList.add('message-name');
      name.textContent = characterConfig.name;

      header.appendChild(avatar);
      header.appendChild(name);
      bubble.appendChild(header);
    }

    // textContent for XSS safety
    const content = document.createElement('p');
    content.classList.add('message-content');
    content.textContent = message.content;
    bubble.appendChild(content);

    const time = document.createElement('time');
    time.classList.add('message-time');
    time.textContent = this._formatTimestamp(message.timestamp);
    time.setAttribute('datetime', new Date(message.timestamp).toISOString());
    bubble.appendChild(time);

    this._messageList.appendChild(bubble);
    this._autoScroll();
  }

  renderHistory(messages, characterConfigs) {
    for (const msg of messages) {
      const config = msg.isHuman ? null : characterConfigs[msg.senderId];
      this.renderMessage(msg, config);
    }
  }

  clear() {
    this._messageList.innerHTML = '';
  }

  _autoScroll() {
    if (this._isAutoScrollEnabled) {
      this._messageList.scrollTop = this._messageList.scrollHeight;
    }
  }

  _formatTimestamp(ts) {
    const date = new Date(ts);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();

    if (isToday) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
      + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}

export function showTypingIndicator(characterName, config) {
  const indicator = document.getElementById('typing-indicator');
  const nameEl = document.getElementById('typing-name');
  nameEl.textContent = `${config?.avatar ?? ''} ${characterName} is typing`;
  indicator.classList.remove('hidden');
}

export function hideTypingIndicator() {
  const indicator = document.getElementById('typing-indicator');
  indicator.classList.add('hidden');
}
