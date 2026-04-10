/** Map DefiLlama chain names → EIP-155 chain IDs for LI.FI / wallets. */
const MAP: Record<string, number> = {
  ethereum: 1,
  eth: 1,
  optimism: 10,
  "binance-smart-chain": 56,
  bsc: 56,
  gnosis: 100,
  polygon: 137,
  "polygon-zkevm": 1101,
  zksync: 324,
  base: 8453,
  arbitrum: 42161,
  avalanche: 43114,
  linea: 59144,
  blast: 81457,
  scroll: 534352,
};

export function chainNameToId(name: string): number | undefined {
  const k = name.trim().toLowerCase().replace(/\s+/g, "-");
  return MAP[k];
}
