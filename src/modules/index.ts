import { accounts } from "./accounts";
import { ai } from "./ai";
import { alerts } from "./alerts";
import { claims } from "./claims";
import { config } from "./config";
import { conversations } from "./conversations";
import { documents } from "./documents";
import { handovers } from "./handovers";
import { listings } from "./listings";
import { matching } from "./matching";
import { moderation } from "./moderation";
import { notifications } from "./notifications";
import { organisations } from "./organisations";
import { operatorResolvers, platformOrganisationResolvers } from "./platform";
import { register } from "./register";
import { search } from "./search";
import { translationResolvers } from "./translations";

// The registry: every module's resolvers, merged by graxia per type and field.
export const resolvers = [
  accounts,
  ai,
  alerts,
  claims,
  config,
  conversations,
  documents,
  handovers,
  listings,
  matching,
  moderation,
  notifications,
  organisations,
  operatorResolvers,
  platformOrganisationResolvers,
  register,
  search,
  translationResolvers,
];

export { type ServiceDeps, type Services, services } from "./services";
