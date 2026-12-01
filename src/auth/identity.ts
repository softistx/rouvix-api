// The identity a push subscription (and, later, any record that outlives an
// account's id) is keyed by: the OpenID pair (`iss`, `sub`), never a bare
// account id. Today every account is janus's, so `iss` is the one issuer
// constant and `sub` the janus account id. Once Clavix is the identity provider
// (docs/roadmap.md), `iss` is Clavix's issuer URL and `sub` its subject: the
// records keep their shape, only what builds the pair moves here.
export interface Identity {
  iss: string;
  sub: string;
}

export const JANUS_ISSUER = "janus:rouvix";

export const identityOf = (accountId: string): Identity => ({
  iss: JANUS_ISSUER,
  sub: accountId,
});
