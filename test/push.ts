// A drawn browser subscription: an allowed push service host, keys of the
// right shape and of no real browser.
export const fakeSubscription = (n: number) => ({
  endpoint: `https://fcm.googleapis.com/send/device-${n}`,
  keys: {
    p256dh: Buffer.from([4, ...new Array<number>(64).fill(n)]).toString(
      "base64url",
    ),
    auth: Buffer.alloc(16, n).toString("base64url"),
  },
});
