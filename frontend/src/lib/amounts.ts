/** Total of the token amounts in one ledger row, in base units. */
export function sumAmounts(amounts: bigint[]): bigint {
  let total = 0n;
  for (let i = 0; i < amounts.length; i++) {
    total += amounts[i];
  }
  return total;
}
