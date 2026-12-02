// What a conversation says of its two sides, with no storage.

export interface Sides {
  finderId: string;
  claimantId: string;
}

export const isParticipant = (sides: Sides, accountId: string) =>
  sides.finderId === accountId || sides.claimantId === accountId;

// The other side of the conversation, for a participant.
export const otherOf = (sides: Sides, accountId: string) =>
  sides.finderId === accountId ? sides.claimantId : sides.finderId;

export type Side = "FINDER" | "CLAIMANT";

// The side the account itself is on, by its own id; an organisation's other
// agents are the finder side too, which `sideOf` (guards) asks janus.
export const ownSide = (sides: Sides, accountId: string): Side | null => {
  if (sides.finderId === accountId) return "FINDER";
  return sides.claimantId === accountId ? "CLAIMANT" : null;
};
