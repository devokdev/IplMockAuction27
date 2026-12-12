const fs = require('fs');
const path = require('path');

const filePath = path.join(process.cwd(), 'src/data/players.ts');
let content = fs.readFileSync(filePath, 'utf8');

content = content.replace(/\{[^{}]*?\"stats\": \{\}[^{}]*?\}/gs, (match) => {
  let updated = match.replace(/\"basePrice\": 2,/, '\"basePrice\": 0.3,');
  if (!updated.includes('isUncapped')) {
    updated = updated.replace(/\"stats\": \{\},/, '\"stats\": {}, \"isUncapped\": true,');
  }
  return updated;
});

fs.writeFileSync(filePath, content);
console.log('Updated players.ts successfully');
