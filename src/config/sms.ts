import { africasTalkingSmsSender, logSmsSender, type SmsSender } from "@/sms";
import { env } from "./env";

// The server's SMS adapter, chosen by SMS_PROVIDER: the log adapter in
// development, Africa's Talking where the code has to reach a phone.
export function serverSms(): SmsSender {
  if (env.SMS_PROVIDER === "log") {
    // Temporary, until rouvix-api#59 (Africa's Talking account).
    if (Bun.env.NODE_ENV === "production") {
      console.warn(
        "rouvix-api: WARNING: SMS_PROVIDER=log in production (SMS_LOG_IN_PRODUCTION=accept-no-delivery). Sign-in codes are NOT delivered, only logged: real users cannot sign in. See rouvix-api#59.",
      );
    }
    return logSmsSender();
  }
  return africasTalkingSmsSender({
    username: env.AT_USERNAME as string,
    apiKey: env.AT_API_KEY as string,
    senderId: env.AT_SENDER_ID,
    baseUrl: env.AT_BASE_URL,
  });
}
