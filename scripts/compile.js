'use strict';

// Compile contracts/AgentLeash.sol with solc-js -> build/AgentLeash.json
const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');

const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'AgentLeash.sol'), 'utf8');
const input = {
  language: 'Solidity',
  sources: { 'AgentLeash.sol': { content: src } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
  },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors || []).filter((e) => e.severity === 'error');
if (errors.length) {
  console.error(errors.map((e) => e.formattedMessage).join('\n'));
  process.exit(1);
}
const c = out.contracts['AgentLeash.sol'].AgentLeash;
fs.mkdirSync(path.join(__dirname, '..', 'build'), { recursive: true });
fs.writeFileSync(
  path.join(__dirname, '..', 'build', 'AgentLeash.json'),
  JSON.stringify({ abi: c.abi, bytecode: '0x' + c.evm.bytecode.object }, null, 2),
);
console.log('compiled AgentLeash, bytecode bytes:', c.evm.bytecode.object.length / 2);
