import { definePlugin } from "@softistx/graxia";
import { getOperationAST } from "graphql";

// Tells the guards a request is a query, which a suspended organisation still
// answers (`requireWritable`, src/auth/guards.ts). Anything else is held to be
// a write. The API has no subscription.
export const marksReads = definePlugin({
  name: "marks-reads",
  onExecute({ args }) {
    const operation = getOperationAST(args.document, args.operationName);
    (args.contextValue as { reading?: boolean }).reading =
      operation?.operation === "query";
  },
});
