import { createInterface } from "node:readline/promises";

export async function promptLine(question, noninteractive) {
  if (!process.stdin.isTTY) throw new Error(noninteractive);
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try { return (await rl.question(question)).trim(); }
  finally { rl.close(); }
}
