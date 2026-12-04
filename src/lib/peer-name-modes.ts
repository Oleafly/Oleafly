export const PEER_NAME_MODES = ["always", "active", "hover"] as const;
export type PeerNameMode = (typeof PEER_NAME_MODES)[number];

export interface PeerNameModeSource {
  mode(): PeerNameMode;
  subscribe(listener: () => void): () => void;
}
