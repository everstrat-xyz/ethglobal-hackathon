import { addressOf, buildSignedTransaction } from "../vm/keyd.mjs";
import { readKey } from "../src/up/secrets.mjs";

const [file, to, data, rpc] = process.argv.slice(2);
try {
  const key = readKey(file);
  console.log(to ? await buildSignedTransaction(key, to, data, rpc) : addressOf(key));
} catch (error) {
  console.error(`Guardian signer failed (${error.message})`);
  process.exitCode = 1;
}
