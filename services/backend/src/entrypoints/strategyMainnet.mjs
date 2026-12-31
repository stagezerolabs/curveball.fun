import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createPublicClient, encodeAbiParameters, http, keccak256, parseAbiParameters } from "viem";
import existing from "../../../../deployments/4153/curveball-usdc.json" with { type: "json" };
import { createMainnetPilot } from "../strategy/custody/mainnetPilot.mjs";
import { address } from "../strategy/lifecycle/domain.mjs";
import { createStrategyService } from "../strategy/lifecycle/service.mjs";
import { createRisexClient } from "../strategy/venue/risex/client.mjs";

const commands = {
  check: "Check mainnet RISEx and Icarus dependencies.",
  account: "Check approval, collateral, positions and orders for RISEX_PILOT_VENUE_ACCOUNT.",
  invite: "Create one private invite for RISEX_PILOT_CREATOR in a new file at --out PATH.",
  deploy: "Simulate production deployment. Add --apply --account KEYSTORE to broadcast, with optional --password-file PATH.",
  prepare: "Prepare the public pilot plan. Supply --name --symbol --uri --side --margin-raw.",
  register: "Verify --transaction HASH. Add --apply to register the paused pilot in Postgres.",
  "register-team": "Verify a team pilot launch with --transaction HASH. Add --apply to register it paused in Postgres. Requires RISEX_TEAM_PILOT_LAUNCHPAD, RISEX_TEAM_PILOT_OPERATOR and RISEX_STRATEGY_VAULTS.",
};
const printable = (value) => console.log(JSON.stringify(value, null, 2));
const rpcUrl = process.env.RISE_MAINNET_RPC_URL?.trim() || "https://rpc.risechain.com";
const chain = createPublicClient({ transport: http(rpcUrl, { timeout: 15_000, retryCount: 0 }) });
const venue = createRisexClient({ environment: "mainnet" });

function roles() {
  return {
    creator: address(process.env.RISEX_PILOT_CREATOR),
    operator: address(process.env.RISEX_PILOT_OPERATOR),
    venueAccount: address(process.env.RISEX_PILOT_VENUE_ACCOUNT),
  };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help") return printable(commands);
  if (!Object.hasOwn(commands, command)) throw new Error("Unknown pilot command. Use --help.");
  const allowed = {
    check: {},
    account: {},
    invite: { out: { type: "string" } },
    deploy: { apply: { type: "boolean" }, account: { type: "string" }, "password-file": { type: "string" } },
    prepare: { name: { type: "string" }, symbol: { type: "string" }, uri: { type: "string" }, side: { type: "string" }, "margin-raw": { type: "string" } },
    register: { transaction: { type: "string" }, apply: { type: "boolean" } },
    "register-team": { transaction: { type: "string" }, apply: { type: "boolean" } },
  };
  const { values } = parseArgs({ args, options: allowed[command] });
  if (command === "check") return printable(await createMainnetPilot({ chain, venue, existing }).check());
  if (command === "account") {
    const report = await createMainnetPilot({ chain, venue, existing }).checkAccount(process.env.RISEX_PILOT_VENUE_ACCOUNT);
    printable(report);
    if (!report.ready) process.exitCode = 2;
    return;
  }

  if (command === "invite") {
    if (!values.out) throw new Error("Supply a new private file path with --out.");
    const creator = address(process.env.RISEX_PILOT_CREATOR);
    const code = `0x${randomBytes(32).toString("hex")}`;
    const inviteHash = keccak256(encodeAbiParameters(parseAbiParameters("address, bytes32"), [creator, code]));
    await writeFile(values.out, `${code}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    return printable({ creator, inviteHash });
  }

  const team = command === "register-team";
  const inviteHash = process.env.RISEX_PILOT_INVITE_HASH?.trim().toLowerCase();
  if (!team && (!/^0x[0-9a-f]{64}$/.test(inviteHash ?? "") || /^0x0{64}$/.test(inviteHash))) {
    throw new Error("Set RISEX_PILOT_INVITE_HASH to the public invite commitment.");
  }
  if (command === "deploy") {
    if (values["password-file"] !== undefined &&
        (!values.apply || !values.account || !values["password-file"] || !existsSync(values["password-file"]))) {
      throw new Error("Supply an existing keystore password file with --apply and --account.");
    }
    const pilotRoles = roles();
    const pilot = createMainnetPilot({ chain, venue, existing });
    await pilot.check();
    const readiness = await pilot.checkAccount(pilotRoles.venueAccount);
    if (!readiness.ready) throw new Error("The dedicated RISEx wallet must be approved, flat, and empty before deployment.");
    const contracts = fileURLToPath(new URL("../../../../contracts/", import.meta.url));
    const journal = fileURLToPath(new URL("broadcast/DeployStrategyPilot.s.sol/4153/run-latest.json", new URL("../../../../contracts/", import.meta.url)));
    if (values.apply && (!values.account || existsSync(journal))) throw new Error("Supply a Foundry account and reconcile any existing mainnet deployment journal before broadcasting.");
    const forgeArgs = ["forge", "script", "scripts/DeployStrategyPilot.s.sol:DeployStrategyPilot", "--hardfork", "osaka", "--sender", existing.guardian];
    if (values.apply) {
      forgeArgs.push("--broadcast", "--slow", "--account", values.account);
      if (values["password-file"]) forgeArgs.push("--password-file", resolve(values["password-file"]));
    }
    const forgeEnv = { ...process.env, FOUNDRY_ETH_RPC_URL: rpcUrl };
    delete forgeEnv.STRATEGY_VENUE_MASTER_SECRET;
    const processHandle = Bun.spawn(forgeArgs, {
      cwd: contracts, stdin: "inherit", stdout: "inherit", stderr: "inherit",
      env: forgeEnv,
    });
    process.exitCode = await processHandle.exited;
    return;
  }

  const approvedVaults = (process.env.RISEX_STRATEGY_VAULTS ?? "").split(",").map(value => value.trim()).filter(Boolean).map(address);
  const config = team ? {
    launchpad: address(process.env.RISEX_TEAM_PILOT_LAUNCHPAD),
    operator: address(process.env.RISEX_TEAM_PILOT_OPERATOR),
    approvedVaults,
  } : { ...roles(), launchpad: address(process.env.RISEX_PILOT_LAUNCHPAD), inviteHash, approvedVaults };
  const confirmationCount = process.env.SOCIAL_CONFIRMATIONS ?? "2";
  if (!/^[1-9]\d{0,6}$/.test(confirmationCount)) throw new Error("Invalid SOCIAL_CONFIRMATIONS.");
  const pilot = createMainnetPilot({ chain, venue, existing, confirmations: BigInt(confirmationCount) });
  if (command === "prepare") return printable(await pilot.prepareLaunch(config, { ...values, marginRaw: values["margin-raw"] }));

  const registration = team ? await pilot.registerTeam(config, values.transaction) : await pilot.registration(config, values.transaction);
  if (!values.apply) return printable(registration);
  const connectionString = process.env.SOCIAL_DATABASE_URL?.trim();
  if (!connectionString) throw new Error("Set SOCIAL_DATABASE_URL to register the pilot.");
  const [{ createDatabase }, { databaseSsl }] = await Promise.all([import("@curveball/db"), import("../platform/databaseSsl.mjs")]);
  const { pool } = createDatabase({ connectionString, max: 1, connectionTimeoutMillis: 10_000, ssl: databaseSsl() });
  try {
    const strategyId = await createStrategyService({ pool }).registerStrategy(registration);
    printable({ strategyId, token: registration.token, account: registration.account });
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  console.error(error.shortMessage ?? error.message);
  process.exitCode = 1;
}
