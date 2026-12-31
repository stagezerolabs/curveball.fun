# Backed by Perp team pilot on RISE mainnet

The replacement launchpad gives each approved creator one launch. Each token binds a separate RISEx wallet and a market selected from the onchain allowlist. The launch fixes the direction, leverage and margin cap. A 100 USDC.e margin cap at 5× allows up to 500 USDC.e of notional exposure. The creator signs the 1 USDC.e launch fee and the launch. Vault funding and trading come after launch.

Keep the old pilot and its dedicated RISEx wallet `0x24c928527a77217701bf9ab5a6c7808ae34dd5a8` separate. Supply a fresh RISEx-approved wallet for each new creator. Approval requires a registered RISEx account with the authorization, collateral, perps and order-manager allowlists enabled. Verify zero venue collateral and no positions or open orders before binding it. [RISEx API schema](https://api.rise.trade/swagger/api.swagger.json)

## Simulate, deploy and verify

From `contracts/`, use the following simulation. Set the operator to the wallet responsible for vault transfers and settlement. The example uses the current Curveball admin.

```sh
export RISEX_TEAM_PILOT_OPERATOR=0x7e6B1bEfC7dd622c20961140779eF61cd9C62Ce4
export RISEX_TEAM_PILOT_WRITE_RPC=${RISE_MAINNET_RPC_URL:-https://rpc.risechain.com}
test "$(cast chain-id --rpc-url "$RISEX_TEAM_PILOT_WRITE_RPC")" = 4153
forge script scripts/DeployStrategyTeamPilot.s.sol:DeployStrategyTeamPilot \
  --hardfork osaka --rpc-url "$RISEX_TEAM_PILOT_WRITE_RPC" \
  --sender 0xd07988eCBCf446b9650dC93Ed9c61Bf97F02a8d3
```

The script creates the vault, escrow, buyback treasury, locker and launchpad. It verifies the predicted deployment addresses while executing. The Curveball timelock owns the launchpad. The launchpad starts with no approved markets or creators.

For an authorized release, use the same command with `--broadcast --slow --account dot`. Review the simulation and check `broadcast/DeployStrategyTeamPilot.s.sol/4153/run-latest.json` for any prior or partial broadcast before running it. If interrupted, reconcile each transaction and the deployer's nonce before resuming. Addresses printed by a dry run are estimates until the deployment receipts confirm them.

From the repository root, verify the canonical receipts and live contract wiring. The recorder emits the deployment block, contract addresses and runtime code hashes, plus the limits used by the frontend. Save the output after the command succeeds.

```sh
bun --no-env-file deploy/prepare-risex-team-pilot.mjs verify \
  --launchpad "$RISEX_TEAM_PILOT_LAUNCHPAD" --operator "$RISEX_TEAM_PILOT_OPERATOR"
```

Save the verified JSON as `deployments/4153/risex-team-pilot-deployment.json` and rebuild. The record enables the frontend and adds the launchpad to the backend indexer alongside the earlier deployment. Add the new vault to `RISEX_STRATEGY_VAULTS` before registering a live token.

## Approve a market and a creator

Use the read-only preparation commands from the repository root. They simulate the target call from the owner and the schedule call from the `dot` signer. An enabled market must be active and unlocked on RISEx with Curveball's USDC.e collateral. `market --disable` removes a market from future launches. `revoke --creator` removes an approval before the creator uses it.

```sh
bun --no-env-file deploy/prepare-risex-team-pilot.mjs market \
  --launchpad "$RISEX_TEAM_PILOT_LAUNCHPAD" --operator "$RISEX_TEAM_PILOT_OPERATOR" --id 1

bun --no-env-file deploy/prepare-risex-team-pilot.mjs creator \
  --launchpad "$RISEX_TEAM_PILOT_LAUNCHPAD" --operator "$RISEX_TEAM_PILOT_OPERATOR" \
  --creator "$RISEX_TEAM_PILOT_CREATOR" --venue-account "$RISEX_TEAM_PILOT_VENUE_ACCOUNT" \
  --invite-file "$HOME/.config/curveball/risex-team-creator.invite"
```

The creator command writes the private invite once to the new file with mode `0600`. Use a unique path for each creator. Only the invite commitment appears in the approval output. Keep the invite outside the repository and share it with the corresponding creator through a private channel. The launch transaction publishes the invite in calldata and the contract checks both the creator address and its commitment.

## Schedule and execute each approved change

Save the complete JSON for each prepared operation. `transaction.schedule` and `transaction.execute` target the Curveball timelock. Keep these together with `transaction.operationId` and `transaction.salt` to identify the same operation after the delay. The active timelock is two days and the tool reads the current delay from chain.

Once authorized for the change, use the `dot` proposer to send the exact `transaction.schedule` request. Check `getTimestamp(operationId)` after confirmation to find the earliest execution time. Before signing the `transaction.execute` request, check that `isOperationReady(operationId)` is true and repeat the RISEx market or wallet readiness check. Execute from the `dot` executor with the same operation. Check `isMarketAllowed(marketId)` for a market change and `pilotCreators(creator)` for the matching wallet and invite commitment. Once both approvals are live, the approved creator can proceed at `/launch/perp`.

## Register the launch

Export the verified `RISEX_TEAM_PILOT_LAUNCHPAD`, `RISEX_TEAM_PILOT_OPERATOR` and
`RISEX_STRATEGY_VAULTS`. After the launch receipt confirms, run:

```sh
bun run strategy:mainnet register-team --transaction "$RISEX_TEAM_PILOT_LAUNCH_TX"
```

The command verifies the launch and the exact vault policy. Add `--apply` with the intended
`SOCIAL_DATABASE_URL` to register the strategy in its paused state. The existing pilot
operator screen is scoped to the earlier pilot. The replacement requires per-token
operator controls or a manual funding, trading, and settlement procedure for each launch.
