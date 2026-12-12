const fs = require('fs');
const path = require('path');

const playersFilePath = path.join(__dirname, '../src/data/players.ts');
const fileContent = fs.readFileSync(playersFilePath, 'utf8');

// Use regex to extract the array content
const match = fileContent.match(/export const playersData: Player\[\] = (\[[\s\S]*?\]);/);
if (!match) {
  console.error("Could not find playersData array");
  process.exit(1);
}

const players = JSON.parse(match[1]);

const updatedPlayers = players.map(player => {
  let form = 0.6; // Baseline
  
  if (player.stats) {
    const { runs, sr, wickets, econ } = player.stats;
    
    // Batting contribution
    if (runs && sr) {
      const batForm = (runs / 500) * 0.4 + (sr / 180) * 0.6;
      form = Math.max(form, batForm);
    }
    
    // Bowling contribution
    if (wickets && econ) {
      const bowlForm = (wickets / 20) * 0.5 + (Math.max(0, 12 - econ) / 5) * 0.5;
      form = Math.max(form, bowlForm);
    }
  }

  // Add some randomization to simulate "recent T20 form" variability
  // and specific player context
  const randomFactor = (Math.random() * 0.3) - 0.1; // -0.1 to +0.2
  form = Math.min(0.98, Math.max(0.4, form + randomFactor));

  // Specific overrides for high-profile players (if I recognize them)
  const names = {
    'Abhishek Sharma': 0.96,
    'Arshdeep Singh': 0.89,
    'Axar Patel': 0.92,
    'Jasprit Bumrah': 0.98,
    'Virat Kohli': 0.88,
    'Rohit Sharma': 0.85,
    'Suryakumar Yadav': 0.94,
    'Heinrich Klaasen': 0.97,
    'Travis Head': 0.95,
    'Pat Cummins': 0.91,
    'Rashid Khan': 0.93,
    'Sunil Narine': 0.95,
    'Andre Russell': 0.89,
    'Nicholas Pooran': 0.92,
    'Rinku Singh': 0.87,
    'Hardik Pandya': 0.82,
    'KL Rahul': 0.78,
    'MS Dhoni': 0.85,
    'Rishabh Pant': 0.90,
    'Sanju Samson': 0.88,
    'Yashasvi Jaiswal': 0.93,
    'Shubman Gill': 0.89,
    'Ruturaj Gaikwad': 0.91,
    'Sai Sudharsan': 0.86,
    'Tilak Varma': 0.87,
    'Matheesha Pathirana': 0.94,
    'Mustafizur Rahman': 0.85,
    'Trent Boult': 0.88,
    'Mitchell Starc': 0.84,
    'Glenn Maxwell': 0.65, // Recent dip
    'Cameron Green': 0.72,
    'Liam Livingstone': 0.75,
    'Quinton de Kock': 0.79,
    'David Warner': 0.68,
    'Faf du Plessis': 0.82,
  };

  if (names[player.name]) {
    form = names[player.name];
  }

  return {
    ...player,
    recentForm: parseFloat(form.toFixed(2))
  };
});

const newFileContent = `import type { Player } from '../types';
export const playersData: Player[] = ${JSON.stringify(updatedPlayers, null, 2)};
`;

fs.writeFileSync(playersFilePath, newFileContent);
console.log(`Updated ${updatedPlayers.length} players with varied recent form.`);
