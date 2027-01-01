# Documents

- `receipts` and `receiptCounters` (`src/modules/documents`) are global platform data: a receipt belongs
  to a listing and its author, never to an organisation.
- `lossReceipt` shows the verification token once; only its sha256 is stored, and `verifyReceipt`
  compares it with `sameHash`. A second call returns the same receipt with a null token.
- `verifyReceipt` is public, counted on the client address first (`receipt-check`, fail closed), and
  gives one answer for an unknown reference, a wrong token and a malformed input.
- `posterData` is public for open or claimed listings and reads the masked public view: an ID
  document's photo is its blurred copy.
- Reference numbers (`RVX-<country>-<year>-<n>`) may have gaps: a lost race burns a number.
