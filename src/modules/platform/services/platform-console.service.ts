import {
  type Account,
  actorOf,
  type Operator,
  type PlatformLog,
} from "@softistx/alxia-operators";
import type { IdentityDirectory } from "@/modules/accounts";
import { answered } from "../platform.errors";
import type { PlatformOperators } from "../platform.port";
import { byActor, logEntryView, operatorView } from "../platform.utils";
import type { PlatformOrganisationsService } from "./platform-organisations.service";

export interface LogFilter {
  actor?: string | null | undefined;
  action?: string | null | undefined;
  organisationId?: string | null | undefined;
  after?: string | null | undefined;
  limit: number;
}

// The operators as the API shows them, names and photo versions read live from
// Clavix, and the log with what its lines name. Who may call is the resolvers' guard's.
export class PlatformConsoleService {
  constructor(
    private readonly platform: PlatformOperators,
    private readonly issuer: string,
    private readonly identity: IdentityDirectory,
    private readonly organisations: Pick<PlatformOrganisationsService, "refs">,
  ) {}

  get operators() {
    return this.platform.operators;
  }

  keyOf(accountId: string) {
    return { issuer: this.issuer, subject: accountId };
  }

  actorOf(accountId: string) {
    return actorOf(this.keyOf(accountId));
  }

  async view(operator: Operator, viewerId: string) {
    const identity = await this.identity.of(operator.subject);
    return operatorView(operator, identity, viewerId);
  }

  async list(viewerId: string) {
    const operators = await this.operators.list();
    return Promise.all(operators.map((one) => this.view(one, viewerId)));
  }

  accept(token: string, account: Omit<Account, "issuer">) {
    return answered(() =>
      this.operators.accept(token, { ...account, issuer: this.issuer }),
    );
  }

  async log(viewerId: string, filter: LogFilter) {
    const page = await answered(() => this.page(filter));
    const operators = await this.operators.list();
    const views = await Promise.all(
      operators.map((one) => this.view(one, viewerId)),
    );
    const known = byActor(operators, views);
    const named = await this.organisations.refs(
      page.items.flatMap((entry) => entry.tenantId ?? []),
    );
    return {
      items: page.items.map((entry) => logEntryView(entry, known, named)),
      nextCursor: page.nextCursor,
    };
  }

  private page(filter: LogFilter): ReturnType<PlatformLog["page"]> {
    const { actor, action, organisationId, after, limit } = filter;
    return this.platform.log.page({
      limit,
      ...(actor && { actor }),
      ...(action && { action }),
      ...(organisationId && { tenantId: organisationId }),
      ...(after && { after }),
    });
  }
}
