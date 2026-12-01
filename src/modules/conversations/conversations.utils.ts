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
