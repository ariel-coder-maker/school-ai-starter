// Which AI models will run, in order, and why the others won't. Never prints a key.
//
//   node chain.js            the order, and what can run
//   node chain.js --check    also ask each provider whether the key works and
//                            the model name still exists (free: no AI call)
'use strict';
const models = require('./lib/models.js');

async function main() {
  const check = process.argv.includes('--check');
  const steps = check ? await models.checkModels() : models.chain();
  for (const s of steps) {
    const price = s.price.in == null ? 'price not set' : s.price.in === 0 && s.price.out === 0 ? 'free' : `$${s.price.in} / $${s.price.out} per million`;
    let note = s.usable ? '' : s.why;
    if (check && s.check) note = `${s.check === 'key works, model exists' ? '✓' : '✗'} ${s.check}`;
    console.log(`${s.usable ? '✓' : '·'} ${String(s.position).padStart(2)}. ${(s.model || '(no model)').padEnd(22)} ${s.label.padEnd(15)} ${price.padEnd(26)} ${note}`);
  }
  const live = steps.filter(s => s.usable);
  console.log(live.length
    ? `\n${live.length} model(s) ready. The engine tries them in this order: ${live.map(s => s.model).join(' → ')}.`
    : '\nNo model can run yet. Add at least one key to engine/.env (engine/PROVIDERS.md says where to get one),\nor set ENGINE_PRACTICE=1 to try everything for free with worked examples.');
  if (!check && live.length) console.log('To check each key and model name with the providers (free): node chain.js --check');
}

main();
