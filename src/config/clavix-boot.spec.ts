import { describe, expect, test } from "bun:test";
import { ClavixEnvError } from "@softistx/alxia-clavix/env";
import { assertMachineClient } from "./clavix-boot";

const unset = { machineClientId: undefined, machineSecretFile: undefined };
const set = {
  machineClientId: "spec-machine",
  machineSecretFile: "/run/secrets/spec-machine",
};

describe("assertMachineClient", () => {
  test("production refuses a missing machine client, naming the variables", () => {
    expect(() => assertMachineClient(unset, true)).toThrow(ClavixEnvError);
    expect(() => assertMachineClient(unset, true)).toThrow(
      /CLAVIX_MACHINE_CLIENT_ID[\s\S]*CLAVIX_MACHINE_SECRET_FILE/,
    );
  });

  test("production boots with both set", () => {
    expect(() => assertMachineClient(set, true)).not.toThrow();
  });

  test("development boots without them", () => {
    expect(() => assertMachineClient(unset, false)).not.toThrow();
  });
});
