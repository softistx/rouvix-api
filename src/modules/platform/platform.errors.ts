import type { OperatorErrorCode } from "@softistx/alxia-operators";
import { OperatorError } from "@softistx/alxia-operators";
import { InvalidCursorError } from "@softistx/mongo";
import type { ErrorCode } from "@/i18n/codes";
import { defineCodes } from "@/i18n/define-codes";
import { fail, invalidInput, retryParams } from "@/shared/errors";

export const codes = defineCodes("platform", [
  "not-found",
  "forbidden",
  "sign-in-again",
  "already-operator",
  "last-owner",
  "account-not-found",
  "account-disabled",
  "email-invalid",
  "role-invalid",
  "email-not-verified",
  "email-mismatch",
  "invitation-invalid",
  "invitation-not-pending",
  "invite-too-soon",
  "pending-invitations-limit",
  "accounts-timeout",
  "already-suspended",
  "not-suspended",
  "first-admin-joined",
]);

// What an account that is no operator gets on every platform operation: the
// console does not show that it exists.
export const notOperator = () =>
  fail("platform.errors.not-found", { status: 404 });

// An operator whose role does not allow the operation.
export const operatorForbidden = () =>
  fail("platform.errors.forbidden", { status: 403 });

export const signInAgain = () =>
  fail("platform.errors.sign-in-again", { status: 403 });

export const alreadySuspended = () =>
  fail("platform.errors.already-suspended", { status: 409 });

export const notSuspended = () =>
  fail("platform.errors.not-suspended", { status: 409 });

// The first administrator's invitation sent again once one has joined: the
// organisation manages its own members from then on.
export const firstAdminJoined = () =>
  fail("platform.errors.first-admin-joined", { status: 409 });

// Sent again with no address and none pending to take it from.
export const adminEmailRequired = () =>
  invalidInput([{ path: "adminEmail", code: "validation.errors.required" }]);

const CODE_OF: Record<OperatorErrorCode, ErrorCode> = {
  FORBIDDEN: "platform.errors.forbidden",
  NOT_FOUND: "platform.errors.not-found",
  ALREADY_OPERATOR: "platform.errors.already-operator",
  LAST_OWNER: "platform.errors.last-owner",
  ACCOUNT_NOT_FOUND: "platform.errors.account-not-found",
  ACCOUNT_DISABLED: "platform.errors.account-disabled",
  EMAIL_INVALID: "platform.errors.email-invalid",
  ROLE_INVALID: "platform.errors.role-invalid",
  EMAIL_NOT_VERIFIED: "platform.errors.email-not-verified",
  EMAIL_MISMATCH: "platform.errors.email-mismatch",
  INVITATION_INVALID: "platform.errors.invitation-invalid",
  INVITATION_NOT_PENDING: "platform.errors.invitation-not-pending",
  INVITE_TOO_SOON: "platform.errors.invite-too-soon",
  PENDING_INVITATIONS_LIMIT: "platform.errors.pending-invitations-limit",
  TENANT_SUSPENDED: "organisations.errors.suspended",
  ACCOUNTS_TIMEOUT: "platform.errors.accounts-timeout",
};

// @softistx/alxia-operators' refusals, and a cursor of another list, as the
// API's own. Any other error passes through.
export function platformRefusal(error: unknown): unknown {
  if (error instanceof InvalidCursorError) {
    return invalidInput([{ path: "after", code: "validation.errors.invalid" }]);
  }
  if (!(error instanceof OperatorError)) return error;
  const params =
    error.code === "INVITE_TOO_SOON"
      ? retryParams(error.retryAfter ?? 60)
      : undefined;
  return fail(CODE_OF[error.code], {
    status: error.status,
    ...(params && { params }),
  });
}

// Runs a call of the package, its refusals answered as the API's.
export async function answered<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw platformRefusal(error);
  }
}
