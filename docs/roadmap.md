# Roadmap

A direction, not a commitment: entries carry no dates. The issues are the detail.

## Now

v1 is live at <https://rouvix.softistx.com>.

- Category labels and country names filled automatically in the languages that are missing: a
  platform admin writes one language, Claude writes the other, marked as automatic, and a person's
  text is never overwritten. Shipped switched off, until an operator turns it on; no publication
  review.

## Next

- SMS and WhatsApp alerts, and a phone number verified by SMS.
- Browser push notifications in production (notices are in the app and by e-mail today).
- The documents an organisation attaches to a verification request or a deposit.
- Each notice worded by the API, and marking them all read at once.
- A sweep that embeds the listings published while the embedder was down, and a
  per-account limit on photo suggestions.
- More countries of francophone Africa, by configuration.

## Later

- **v2: money**: mobile-money rewards and paid organisation plans.

## Not planned

- Sending ID document photos to any remote service.
- Face recognition.

## Shipped

- **v1: lost & found for documents and objects, Cameroon first.** People and organisations get:
  - search and a map open to everyone, "around me", and filters by kind, category, town
    and date;
  - one sign-in with a verified e-mail address, and a contact phone number asked before
    declaring or claiming;
  - lost and found declarations with photos, a suggested description for objects, and
    ID documents blurred with their number masked, processed on the server only;
  - automatic matching scored on category, place, date and text, both sides told in the
    app and by e-mail, and saved alerts such as "a CNI found under my name";
  - claims with proof of ownership (questions, last digits, selfie);
  - a masked chat with scam guards, a suggested safe place shown on a map, a
    counter-proposal of place or time, a 6-digit handover code that expires a day after
    the meeting, and reviews;
  - verified organisation spaces with members, a register of deposited items and a
    public page;
  - moderation: reports, organisation verification, suspensions, a trust score and an
    audit log;
  - a loss receipt anyone can verify and a shareable poster;
  - listings that expire after 90 days, unclaimed ID documents flagged after 30 days,
    and ID photos deleted when a listing closes.
- An invitation to join an organisation is mailed to the invited address, with a link and
  a code, in French or English.
- The towns that have open listings, for a town picker, and the title and day of each
  listing on the map.
