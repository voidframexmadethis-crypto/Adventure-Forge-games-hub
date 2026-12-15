// One-call live check for the Splain integration.
// The request uses only the fixed synthetic code example below. It reads no
// project files and sends no customer data.
//
// Run: npm run splain:test
import {
  createSplainExplainer,
  SplainApiError,
  waitForSplainExplainer,
} from '../server/splain.ts';

const SYNTHETIC_CODE_QUESTION = [
  'Explain this small synthetic code example in plain English:',
  '',
  '```js',
  'function greet(name) {',
  '  return name ? `Hello, ${name}!` : "Hello, world!";',
  '}',
  'console.log(greet("Ada"));',
  '```',
].join('\n');

const apiKey = process.env.SPLAIN_API_KEY?.trim();
if (!apiKey) {
  console.error('SPLAIN_API_KEY is not set. Set it in your environment, then run this command again.');
  process.exit(1);
}

try {
  const created = await createSplainExplainer(apiKey, {
    question: SYNTHETIC_CODE_QUESTION,
    audience: 'public',
    language: 'en',
    length: 0.5,
  });
  console.log(`Splain accepted the request: id=${created.id} status=${created.status} url=${created.url}`);

  const explainer = await waitForSplainExplainer(apiKey, created.id, {
    timeoutMs: 120_000,
    intervalMs: 5_000,
  });
  console.log(`Final status: ${explainer.status}${explainer.error ? ` (${explainer.error})` : ''}`);
  console.log(`Video page: ${explainer.url}`);
  if (explainer.status === 'failed') process.exitCode = 1;
} catch (error) {
  if (error instanceof SplainApiError) {
    console.error(`Splain request failed: ${error.code} (HTTP ${error.status}): ${error.message}`);
  } else {
    console.error(`Splain test failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exitCode = 1;
}
