// js/ui/sidebar.js

export class Sidebar {
  /**
   * @param {Object} characterConfigs - Map of characterId → CharacterConfig
   * @param {function(string): void} onCharacterClick
   */
  constructor(characterConfigs, onCharacterClick) {
    this._configs = characterConfigs;
    this._onCharacterClick = onCharacterClick;
    this._container = document.getElementById('sidebar');
    this._isCollapsed = false;

    this._bindToggle();
  }

  render() {
    this._container.innerHTML = '';

    const list = document.createElement('ul');
    list.classList.add('character-list');

    for (const config of Object.values(this._configs)) {
      const item = document.createElement('li');
      item.classList.add('character-item');
      item.dataset.characterId = config.id;

      const avatar = document.createElement('span');
      avatar.classList.add('character-avatar');
      avatar.textContent = config.avatar;

      const name = document.createElement('span');
      name.classList.add('character-name');
      name.textContent = config.name;

      const mood = document.createElement('span');
      mood.classList.add('character-mood');
      mood.dataset.characterId = config.id;
      mood.textContent = '😐';

      item.appendChild(avatar);
      item.appendChild(name);
      item.appendChild(mood);

      item.addEventListener('click', () => {
        this._onCharacterClick(config.id);
      });

      list.appendChild(item);
    }

    this._container.appendChild(list);
  }

  updateMoodIndicator(characterId, affinityScore) {
    const moodEl = this._container.querySelector(
      `.character-mood[data-character-id="${CSS.escape(characterId)}"]`
    );
    if (!moodEl) return;

    if (affinityScore >= 0.5) moodEl.textContent = '😊';
    else if (affinityScore >= 0.1) moodEl.textContent = '🙂';
    else if (affinityScore >= -0.1) moodEl.textContent = '😐';
    else if (affinityScore >= -0.5) moodEl.textContent = '😒';
    else moodEl.textContent = '😠';
  }

  setTyping(characterName) {
    for (const item of this._container.querySelectorAll('.character-item')) {
      const nameEl = item.querySelector('.character-name');
      if (nameEl?.textContent === characterName) {
        item.classList.add('is-typing');
      }
    }
  }

  clearTyping(characterName) {
    for (const item of this._container.querySelectorAll('.character-item')) {
      const nameEl = item.querySelector('.character-name');
      if (nameEl?.textContent === characterName) {
        item.classList.remove('is-typing');
      }
    }
  }

  _bindToggle() {
    const toggleBtn = document.getElementById('sidebar-toggle');
    toggleBtn?.addEventListener('click', () => {
      this._isCollapsed = !this._isCollapsed;
      this._container.classList.toggle('collapsed', this._isCollapsed);
    });
  }
}
