import { pictureVersionOf } from "@softistx/alxia-clavix/picture";
import {
  actorOf,
  type Invitation,
  type LogEntry,
  type Operator,
  type Role,
} from "@softistx/alxia-operators";

export type OperatorRoleName = Uppercase<Role>;

export const apiRoleOf = (role: Role) => role.toUpperCase() as OperatorRoleName;

export const roleOfApi = (role: OperatorRoleName) => role.toLowerCase() as Role;

export const operatorView = (
  operator: Operator,
  identity: { name?: string | null; pictureUrl: string | null },
  viewerId: string,
) => ({
  id: operator.id,
  email: operator.email,
  name: identity.name ?? null,
  pictureVersion: pictureVersionOf(identity.pictureUrl),
  role: apiRoleOf(operator.role),
  createdAt: operator.createdAt,
  isSelf: operator.subject === viewerId,
});

export type OperatorView = ReturnType<typeof operatorView>;

export const invitationView = (invitation: Invitation) => ({
  id: invitation.id,
  email: invitation.email,
  role: apiRoleOf(invitation.role),
  status: invitation.status.toUpperCase() as Uppercase<Invitation["status"]>,
  sentAt: invitation.sentAt,
  expiresAt: invitation.expiresAt,
});

export interface OrganisationRef {
  id: string;
  slug: string;
  name: string;
}

export const logEntryView = (
  entry: LogEntry,
  operators: ReadonlyMap<string, OperatorView>,
  organisations: ReadonlyMap<string, OrganisationRef>,
) => ({
  id: entry.id,
  actor: entry.actor,
  action: entry.action,
  target: {
    ...entry.target,
    // The package's id of an operator target is its actor string.
    operator:
      entry.target.type === "operator"
        ? (operators.get(entry.target.id) ?? null)
        : null,
  },
  role: entry.role === null ? null : apiRoleOf(entry.role as Role),
  at: entry.at,
  operator: operators.get(entry.actor) ?? null,
  organisationId: entry.tenantId,
  organisation:
    entry.tenantId === null
      ? null
      : (organisations.get(entry.tenantId) ?? null),
});

// The operators by the actor string the log holds.
export const byActor = (
  operators: readonly Operator[],
  views: readonly OperatorView[],
) =>
  new Map(
    operators.flatMap((operator, i) => {
      const view = views[i];
      return view ? [[actorOf(operator), view] as const] : [];
    }),
  );
