const fs = require('fs');
const path = require('path');

const logPath = 'C:/Users/karta/.gemini/antigravity/brain/2a3397fd-e952-49ba-9a84-df3028370ab8/.system_generated/logs/overview.txt';
const log = fs.readFileSync(logPath, 'utf8');

const startStr = '\"step_index\":712';
const endStr = '\"step_index\":715';

const startIdx = log.indexOf(startStr);
const endIdx = log.indexOf(endStr);

if (startIdx !== -1 && endIdx !== -1) {
    const segment = log.substring(startIdx, endIdx);
    const codeMatch = segment.match(/\"CodeContent\":\"(.*?)\",\"Description\"/);
    if (codeMatch) {
        let code = codeMatch[1];
        // Decode the escaped string
        code = code.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        fs.writeFileSync('scratch/recovered_parser.cjs', code);
        console.log('Successfully recovered parser script to scratch/recovered_parser.cjs');
    } else {
        console.log('Could not find CodeContent in segment');
    }
} else {
    console.log('Could not find step markers');
}
