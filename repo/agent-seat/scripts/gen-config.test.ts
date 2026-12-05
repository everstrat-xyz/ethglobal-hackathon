import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { buildConfig, OUT, PACKAGE_VERSION } from "./gen-config.ts";

// These run without the Aragon package installed. The byte-exact rebuild from the package is
// `node scripts/gen-config.ts --check` (see the header of gen-config.ts).

const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const config = read(OUT);
const uniswap = read(join(import.meta.dirname, "..", "config", "uniswap.sepolia.json"));
const g3 = read(join(import.meta.dirname, "..", "..", "..", "design", "artifacts", "g2-g3.json"));
const meta = { version: PACKAGE_VERSION, sha256: config.sources.osxCommonsConfigs.sha256 };

/** The package entries gen-config.ts reads, rebuilt from the committed config. */
function osxFrom(c: any): Record<string, { address: string } | undefined> {
  const e = (address: string) => ({ address });
  return {
    DAOFactory: e(c.osx.daoFactory),
    DAORegistryProxy: e(c.osx.daoRegistry),
    PluginSetupProcessor: e(c.osx.pluginSetupProcessor),
    PluginRepoFactory: e(c.osx.pluginRepoFactory),
    PluginRepoRegistryProxy: e(c.osx.pluginRepoRegistry),
    Executor: e(c.osx.executor),
    StagedProposalProcessorRepoProxy: e(c.plugins.spp.repo),
    StagedProposalProcessorSetup: e(c.plugins.spp.setup),
    MultisigRepoProxy: e(c.plugins.multisig.repo),
    MultisigSetup: e(c.plugins.multisig.setup),
    AdminRepoProxy: e(c.plugins.admin.repo),
    AdminSetup: e(c.plugins.admin.setup),
    DAOENSSubdomainRegistrarProxy: e(c.ens.osxDaoRegistrar),
    PluginENSSubdomainRegistrarProxy: e(c.ens.osxPluginRegistrar),
  };
}

test("DAOFactory is the OSx v1.4.0 factory DESIGN pins (G3 acceptance)", () => {
  assert.equal(config.chainId, 11155111);
  assert.equal(config.osx.daoFactory, "0xB815791c233807D39b7430127975244B36C19C8e");
});

test("every address is 20 bytes of hex", () => {
  const found: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string" && v.startsWith("0x")) found.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(config);
  assert.ok(found.length >= 25, `only ${found.length} addresses`);
  for (const a of found) assert.match(a, /^0x[0-9a-fA-F]{40}$/);
});

test("the ERC-8004 registry is recorded with a boolean canonical flag (G3 acceptance)", () => {
  assert.equal(typeof g3.canonical, "boolean");
  assert.match(g3.registry, /^0x[0-9a-fA-F]{40}$/);
  assert.match(g3.upstreamCommit, /^[0-9a-f]{40}$/);
  assert.equal(config.erc8004.identityRegistry, g3.registry);
  assert.equal(config.erc8004.canonical, g3.canonical);
});

test("config/sepolia.json matches its inputs (if this fails, rerun gen-config.ts)", () => {
  const rebuilt = buildConfig(osxFrom(config), meta, uniswap, g3);
  // packageVsChain compares against the real package, which this test does not load.
  assert.deepEqual({ ...rebuilt, packageVsChain: config.packageVsChain }, config);
});

test("a package setup that lags the chain is reported, and the chain's setup is used", () => {
  const osx = osxFrom(config);
  osx.StagedProposalProcessorSetup = { address: "0x1B6632D1357D26055D6452E3b3BEBd1c1d982e86" };
  const c = buildConfig(osx, meta, uniswap, g3);
  assert.equal(c.plugins.spp.setup, g3.G3_osx.plugins_latest.spp.setup);
  assert.equal(c.packageVsChain.length, 1);
  assert.match(c.packageVsChain[0], /^spp setup \(latest build 3\)/);
});

test("a missing package entry fails loudly", () => {
  const osx = osxFrom(config);
  osx.DAOFactory = undefined;
  assert.throws(() => buildConfig(osx, meta, uniswap, g3), /has no DAOFactory/);
});
