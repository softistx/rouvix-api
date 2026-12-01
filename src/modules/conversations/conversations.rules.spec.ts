import { describe, expect, test } from "bun:test";
import {
  asksForMoney,
  containsContact,
  GUARDED_MESSAGES,
  messageIssues,
  plain,
  refusesContact,
} from "./conversations.rules";

describe("plain", () => {
  test("folds case, accents and spaces", () => {
    expect(plain("  Envoyé   L’ARGENT ")).toBe(" envoye l’argent ");
  });
});

describe("containsContact", () => {
  const contacts = [
    "appelle moi au +237 6 00 00 00 11",
    "mon numero 600000011",
    "6 00 00 00 11 sur whatsapp",
    "ecris a moi@example.com",
    "voir https://example.com/x",
    "www.example.cm",
    "wa.me/23760000011",
    "regarde bit.ly/abc",
    "go sur monsite.com",
  ];
  const clean = [
    "je suis a la gare a 10h",
    "le sac est noir, 2 poches",
    "rendez-vous a 14 h 30",
    "j'ai trouve 3 cles",
    "le numero 1234 est grave dessus",
    "merci beaucoup !",
  ];
  test.each(contacts)("%s is a contact", (text) => {
    expect(containsContact(text)).toBe(true);
  });
  test.each(clean)("%s is not a contact", (text) => {
    expect(containsContact(text)).toBe(false);
  });
});

describe("refusesContact", () => {
  test("refuses in the first messages", () => {
    expect(refusesContact("moi@example.com", 0, false)).toBe(true);
    expect(refusesContact("moi@example.com", GUARDED_MESSAGES - 1, false)).toBe(
      true,
    );
  });
  test("lets it through past the first ten for a normal account", () => {
    expect(refusesContact("moi@example.com", GUARDED_MESSAGES, false)).toBe(
      false,
    );
  });
  test("always refuses it for a low-trust account", () => {
    expect(refusesContact("moi@example.com", 500, true)).toBe(true);
  });
  test("never refuses a plain message", () => {
    expect(refusesContact("bonjour", 0, true)).toBe(false);
  });
});

describe("asksForMoney", () => {
  const asks = [
    "envoie moi 5000 fcfa par orange money",
    "il faut payer les frais avant",
    "envoyez de l'argent d'abord",
    "send me the money first",
    "please pay the shipping fee upfront",
    "my reward is 10 000 FCFA",
    "donne moi une carte cadeau",
    "transferez la somme sur mon compte",
    "mobile money svp",
    "I need $20 for the courier",
    "paye 2000 francs",
    "wire the deposit now",
    "send it on wave ci",
    "les frais sont de 5000 fcfa",
    "il veut 20000 fcfa",
    "he wants 20 €",
    "envoie sur wave stp",
  ];
  const fine = [
    "je suis devant la gare",
    "merci, a demain",
    "le sac est bleu avec une etiquette",
    "rendez-vous a 15h au commissariat",
    "I will bring the item tomorrow",
    "is it the red wallet?",
    "j'ai 3 enfants et un chien",
    "la carte est dans la poche",
    "I'll wave",
    "je suis en avance, avant la gare",
    "I'll drop it at the courier first",
    "it cost 20 €",
  ];
  test.each(asks)("%s asks for money", (text) => {
    expect(asksForMoney(text)).toBe(true);
  });
  test.each(fine)("%s does not", (text) => {
    expect(asksForMoney(text)).toBe(false);
  });
});

describe("messageIssues", () => {
  test("a text or a photo is needed", () => {
    expect(messageIssues({ text: "  " })).toEqual([
      { path: "text", code: "validation.errors.required" },
    ]);
    expect(messageIssues({ text: "", photoKey: "k" })).toEqual([]);
  });
  test("a text past the limit is too long", () => {
    expect(messageIssues({ text: "a".repeat(1001) })).toEqual([
      { path: "text", code: "validation.errors.too-long" },
    ]);
    expect(messageIssues({ text: "a".repeat(1000) })).toEqual([]);
  });
});
