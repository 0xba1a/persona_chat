// js/storage/db.js
import Dexie from 'dexie';

const db = new Dexie('PersonaChatDB');

db.version(1).stores({
  messages: 'id, timestamp, senderName, senderId',
  character_facts: '++id, characterId, aboutMember, [characterId+aboutMember+key]',
  affinity: '++id, characterId, [characterId+aboutMember]',
  embeddings: 'messageId, senderName, timestamp',
  settings: 'key',
  character_overrides: 'characterId',
});

export default db;
