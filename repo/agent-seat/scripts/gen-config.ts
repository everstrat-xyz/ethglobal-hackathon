// Writes config/sepolia.json (DESIGN §2.8): every address the deploy scripts and the CLI need, so none
// sit in src/. Three inputs:
//
//   @aragon/osx-commons-configs@1.4.6  dist/deployments/json/sepolia.json, v1.4.0 entries (OSx core)
//   config/uniswap.sepolia.json        Uniswap v3 factory, position manager, router, WETH
//   design/artifacts/g2-g3.json        G3 chain facts: pool, ERC-8004 registry, plugin builds, ENS registrars
//
//   cd "$(mktemp -d)" && npm i @aragon/osx-commons-configs@1.4.6
//   node <checkout>/repo/agent-seat/scripts/gen-config.ts           # write
//   node <checkout>/repo/agent-seat/scripts/gen-config.ts --check   # exit 1 if the committed file is stale
//
// The package loads from ./node_modules in the current directory, so this package keeps nothing to
// install. Plugin builds and ENS registrars come from the chain reads in g2-g3.json (G3_osx): where the
// package disagrees, the chain wins and the difference is listed under packageVsChain.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PACKAGE = "@aragon/osx-commons-configs";
export const PACKAGE_VERSION = "1.4.6";
const OSX_FILE = "dist/deployments/json/sepolia.json";
const OSX_VERSION = "v1.4.0";

const AGENT_SEAT = join(import.meta.dirname, "..");
const UNISWAP = join(AGENT_SEAT, "config", "uniswap.sepolia.json");
const G3 = join(AGENT_SEAT, "..", "..", "design", "artifacts", "g2-g3.json");
export const OUT = join(AGENT_SEAT, "config", "sepolia.json");

type Osx = Record<string, { address: string } | undefined>;
type Plugin = { repo: string; release: number; build: number; setup: string };
export type PackageMeta = { version: string; sha256: string };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function buildConfig(osx: Osx, meta: PackageMeta, uniswap: any, g3: any) {
  const need = (key: string) => {
    const a = osx[key]?.address;
    if (!a) throw new Error(`${PACKAGE} ${OSX_VERSION} has no ${key}`);
    return a;
  };
  if (uniswap.chainId !== 11155111 || g3.chain !== 11155111) throw new Error("inputs are not Sepolia");
  const probe = g3.G3_osx;
  const plugins: Record<string, Plugin> = probe.plugins_latest;
  const reg = probe.ens_registrars;

  const packageVsChain: string[] = [];
  const compare = (what: string, key: string, chain: string) => {
    const pkg = need(key);
    if (!same(pkg, chain)) packageVsChain.push(`${what}: package ${key} ${pkg}, chain ${chain}`);
  };
  for (const [name, prefix] of [["spp", "StagedProposalProcessor"], ["multisig", "Multisig"], ["admin", "Admin"]]) {
    compare(`${name} repo`, `${prefix}RepoProxy`, plugins[name].repo);
    compare(`${name} setup (latest build ${plugins[name].build})`, `${prefix}Setup`, plugins[name].setup);
  }
  compare("DAO ENS registrar", "DAOENSSubdomainRegistrarProxy", reg.dao);
  compare("plugin ENS registrar", "PluginENSSubdomainRegistrarProxy", reg.plugin);

  return {
    _generated: "Do not edit. Written by repo/agent-seat/scripts/gen-config.ts from the sources below.",
    chainId: 11155111,
    sources: {
      osxCommonsConfigs: { package: `${PACKAGE}@${meta.version}`, file: OSX_FILE, sha256: meta.sha256, protocolVersion: OSX_VERSION },
      uniswap: "repo/agent-seat/config/uniswap.sepolia.json",
      g3: "design/artifacts/g2-g3.json",
      g3Block: probe.block,
    },
    packageVsChain,
    osx: {
      daoFactory: need("DAOFactory"),
      daoRegistry: need("DAORegistryProxy"),
      pluginSetupProcessor: need("PluginSetupProcessor"),
      pluginRepoFactory: need("PluginRepoFactory"),
      pluginRepoRegistry: need("PluginRepoRegistryProxy"),
      executor: need("Executor"),
      conditionFactory: probe.conditionFactory,
    },
    plugins: {
      spp: { ...plugins.spp },
      multisig: { ...plugins.multisig },
      admin: { ...plugins.admin },
    },
    uniswap: {
      factory: uniswap.factory,
      positionManager: uniswap.positionManager,
      universalRouter: uniswap.universalRouter,
      weth: uniswap.weth,
    },
    pool: {
      address: g3.G3_pools.weth_usdc_500,
      fee: 500,
      stable: g3.G3_pools.stable,
      weth: uniswap.weth,
      cardinality: g3.G3_pools.cardinality,
    },
    erc8004: {
      identityRegistry: g3.registry,
      reputationRegistry: g3.G3_8004.reputationRegistry,
      canonical: g3.canonical,
      registryKind: g3.canonical ? "canonical" : "self-deployed registry, canonical ABI",
    },
    ens: {
      osxRegistry: reg.ens_registry,
      osxDaoRegistrar: reg.dao,
      osxPluginRegistrar: reg.plugin,
      osxDaoDomain: reg.dao_domain,
      v2EthRegistrar: g3.G3_ens.eth_registrar,
      v2EthRegistry: g3.G3_ens.eth_registry_v2,
      v2UniversalResolver: g3.G3_ens.universal_resolver_v2_proxy,
      parent: null,
    },
    upstream: { uniswapAi: g3.upstreamCommit },
  };
}

export const render = (config: unknown) => `${JSON.stringify(config, null, 2)}\n`;

function main(argv: string[]): number {
  const pkgDir = join(process.cwd(), "node_modules", ...PACKAGE.split("/"));
  if (!existsSync(join(pkgDir, OSX_FILE))) {
    console.error(`No ${PACKAGE} in ${process.cwd()}/node_modules. Run: npm i ${PACKAGE}@${PACKAGE_VERSION}`);
    return 1;
  }
  const version = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version;
  if (version !== PACKAGE_VERSION) console.error(`warning: ${PACKAGE} is ${version}, DESIGN pins ${PACKAGE_VERSION}`);
  const raw = readFileSync(join(pkgDir, OSX_FILE));
  const osx = JSON.parse(raw.toString("utf8"))[OSX_VERSION];
  const meta = { version, sha256: createHash("sha256").update(raw).digest("hex") };
  const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const text = render(buildConfig(osx, meta, read(UNISWAP), read(G3)));

  if (argv.includes("--check")) {
    const current = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
    if (current !== text) {
      console.error(`${OUT} is stale: rerun gen-config.ts`);
      return 1;
    }
    console.log(`${OUT} is up to date`);
    return 0;
  }
  writeFileSync(OUT, text);
  console.log(`wrote ${OUT} (${PACKAGE}@${version})`);
  return 0;
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
