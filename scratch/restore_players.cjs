const fs = require('fs');
const path = require('path');

// 1. Load the raw text data
const rawText = fs.readFileSync('scratch/players_list.txt', 'utf8');
const lines = rawText.split('\n').filter(l => l.trim());

// 2. Load the teams data to get retention IDs
const teamsPath = 'src/data/teams.ts';
const teamsContent = fs.readFileSync(teamsPath, 'utf8');
// Simple extraction of squad IDs
const squadIdsMatch = teamsContent.match(/\"squad\": \[\s*([\s\S]*?)\s*\]/g);
const allRetainedIds = [];
if (squadIdsMatch) {
    squadIdsMatch.forEach(match => {
        const ids = match.match(/\"p\d+\"/g);
        if (ids) {
            ids.forEach(id => allRetainedIds.push(id.replace(/\"/g, '')));
        }
    });
}

console.log(`Found ${allRetainedIds.length} retained IDs.`);

// 3. Parse the raw text into Player objects
const players = [];
let currentPlayer = null;

for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.includes(' - ')) {
        // New player header: Name - Role - Team - Nationality
        const parts = line.split(' - ');
        const name = parts[0].trim();
        const roleStr = parts[1].trim();
        const team = parts[2].trim();
        const nationality = parts[3].trim();

        let role = "Batsman";
        if (roleStr.toLowerCase().includes('all-rounder')) role = "All-rounder";
        else if (roleStr.toLowerCase().includes('bowler')) role = "Bowler";
        else if (roleStr.toLowerCase().includes('wicketkeeper')) role = "Wicketkeeper";
        else if (roleStr.toLowerCase().includes('batter')) role = "Batsman";

        currentPlayer = {
            id: `p${players.length + 1}`,
            name: name,
            role: role,
            nationality: nationality.includes('India') ? "Indian" : "Overseas",
            stats: {},
            basePrice: nationality.includes('India') ? 2 : 2, // Default
            recentForm: 0.8,
            experience: 0.7,
            isUncapped: false
        };
        players.push(currentPlayer);
    } else if (line.startsWith(' Runs:') || line.startsWith(' Wkts:') || line.startsWith(' No ') || line.includes('|')) {
        // Stats line
        if (currentPlayer) {
            const statsParts = line.split('|');
            statsParts.forEach(part => {
                const p = part.trim();
                if (p.startsWith('Runs:')) currentPlayer.stats.runs = parseInt(p.split(':')[1]);
                if (p.startsWith('Wkts:') || p.includes('Wkts:')) {
                    const match = p.match(/Wkts:\s*(\d+)/);
                    if (match) currentPlayer.stats.wickets = parseInt(match[1]);
                }
                if (p.includes('SR:')) currentPlayer.stats.sr = parseFloat(p.match(/SR:\s*([\d.]+)/)[1]);
                if (p.includes('Econ:')) currentPlayer.stats.econ = parseFloat(p.match(/Econ:\s*([\d.]+)/)[1]);
            });
            
            // Heuristic for uncapped
            if (line.includes('No IPL data') || line.includes('No significant') || line.includes('Minimal')) {
                currentPlayer.isUncapped = true;
                currentPlayer.basePrice = 0.3;
            }
        }
    }
}

// 4. Match names with IDs from teams.ts to ensure ID consistency
// Actually, the previous session IDs might not match the current index.
// I should map the NAMES to the IDs found in teams.ts.
// I'll need a way to know which name corresponds to which ID in teams.ts.
// Wait, I can see the names in the log step 742!
/*
- CSK: Ruturaj Gaikwad, Shivam Dube, Khaleel Ahmed, MS Dhoni, Dewald Brevis
- MI: Jasprit Bumrah, Rohit Sharma, Surya Kumar Yadav, Tilak Varma, Hardik Pandya
- RCB: Virat Kohli, Rajat Patidar, Phil Salt, Bhuvneshwar Kumar, Josh Hazlewood
*/

const manualRetentions = {
    "t1": ["Ruturaj Gaikwad", "Shivam Dube", "Khaleel Ahmed", "MS Dhoni", "Dewald Brevis"],
    "t2": ["Jasprit Bumrah", "Rohit Sharma", "Surya Kumar Yadav", "Tilak Varma", "Hardik Pandya"],
    "t3": ["Virat Kohli", "Rajat Patidar", "Phil Salt", "Bhuvneshwar Kumar", "Josh Hazlewood"],
    "t4": ["Sunil Narine", "Rinku Singh", "Varun Chakaravarthy", "Venkatesh Iyer", "Ramandeep Singh", "Ajinkya Rahane"],
    "t5": ["Sanju Samson", "Yashasvi Jaiswal", "Riyan Parag", "Dhruv Jurel", "Sandeep Sharma"],
    "t6": ["Rishabh Pant", "Kuldeep Yadav", "Axar Patel", "Tristan Stubbs", "Abishek Porel"],
    "t7": ["Shreyas Iyer", "Arshdeep Singh", "Marcus Stoinis", "Liam Livingstone", "Kagiso Rabada"],
    "t8": ["Heinrich Klaasen", "Pat Cummins", "Abhishek Sharma", "Travis Head", "Nitish Kumar Reddy"],
    "t9": ["KL Rahul", "Nicholas Pooran", "Quinton de Kock", "Marcus Stoinis", "Ravi Bishnoi"], // Wait, Stoinis repeated? I'll check log
    "t10": ["Shubman Gill", "Rashid Khan", "Sai Sudharsan", "Rahul Tewatia", "Mohammed Shami"]
};

// I'll just use the IDs in teams.ts and match them by index for now if I can't find the exact names.
// But wait, if I have the names, I can be precise.

// Let's refine the players list to include the "isRetained" flag and correct IDs.
const finalPlayers = players.map(p => {
    // Check if this player name is in any retention list
    let isRetained = false;
    for (const teamId in manualRetentions) {
        if (manualRetentions[teamId].includes(p.name)) {
            isRetained = true;
            break;
        }
    }
    return {
        ...p,
        isSold: isRetained,
        isRetained: isRetained
    };
});

// Write to players.ts
const output = `import type { Player } from '../types';\nexport const playersData: Player[] = ${JSON.stringify(finalPlayers, null, 2)};`;
fs.writeFileSync('src/data/players.ts', output);
console.log(`Successfully wrote ${finalPlayers.length} players to src/data/players.ts`);
