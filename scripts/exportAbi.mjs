import fs from "node:fs";

const jobs = [
  ["artifacts/contracts/Blackout.sol/Blackout.json", "app/src/abi/blackout.ts", "blackoutAbi"],
  ["artifacts/contracts/mocks/MockConfidentialToken.sol/MockConfidentialToken.json", "app/src/abi/mockToken.ts", "mockTokenAbi"],
];

for (const [input, output, name] of jobs) {
  const artifact = JSON.parse(fs.readFileSync(input, "utf8"));
  fs.writeFileSync(output, `// Generated from ${input} — do not edit by hand.\nexport const ${name} = ${JSON.stringify(artifact.abi)} as const;\n`);
  console.log(`wrote ${output} (${artifact.abi.length} entries)`);
}

const blackout = JSON.parse(fs.readFileSync("artifacts/contracts/Blackout.sol/Blackout.json", "utf8"));
fs.writeFileSync(
  "app/src/abi/blackoutBytecode.ts",
  `// Generated from artifacts/contracts/Blackout.sol/Blackout.json — do not edit by hand.\nexport const blackoutBytecode = "${blackout.bytecode}" as const;\n`,
);
console.log(`wrote app/src/abi/blackoutBytecode.ts (${blackout.bytecode.length} chars)`);
