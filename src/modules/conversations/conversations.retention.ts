// Messages are kept this long after their listing closed, a report open on
// the chat or on the listing keeping them longer.
export const CHAT_DAYS = 90;
// How many ended listings one page of the purge reads; the purge walks them
// all, so a chat kept by a report never starves another.
export const CHAT_PAGE = 100;
