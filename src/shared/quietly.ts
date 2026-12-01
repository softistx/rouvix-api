// Runs a side effect that follows the main write (a notice, a score, an audit
// line): its failure is logged and never thrown, so the decision it follows
// stands. Resolves whether it ran.
export async function quietly(name: string, run: () => Promise<unknown>) {
  try {
    await run();
    return true;
  } catch (error) {
    console.error(`rouvix-api: ${name} failed:`, error);
    return false;
  }
}
