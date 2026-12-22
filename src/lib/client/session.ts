export type StoredParticipant = {
  participantId: string;
  realtimeToken: string;
};

const key = (sessionId: string) => `eatops:participant:${sessionId}`;

export function storeParticipant(sessionId: string, data: StoredParticipant) {
  localStorage.setItem(key(sessionId), JSON.stringify(data));
}

export function loadParticipant(sessionId: string): StoredParticipant | null {
  try {
    const raw = localStorage.getItem(key(sessionId));
    return raw ? (JSON.parse(raw) as StoredParticipant) : null;
  } catch {
    return null;
  }
}
